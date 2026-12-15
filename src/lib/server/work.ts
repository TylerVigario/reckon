import { sql } from 'kysely';
import { Ratio, type Decimal } from '#lib/decimal.ts';
import { dated } from '#lib/format.ts';
import { asReckon, db, type Reader, type Tx } from './db/index.ts';
import { moneyPlaces } from './business.ts';
import { holdClient } from './client-credit.ts';
import { draftFor, taxedAs, taxTerms, type DrawnTax } from './drawn.ts';
import { nextSeq } from './lines.ts';
import { log } from './log.ts';
import { ridersOf } from './trips.ts';
import { entryColumns, valueEntries, valueLegs } from './valuation/load.ts';
import { billedLine, type ServiceTerms } from './valuation/pricing.ts';

/**
 * WORK REACHES A DRAFT (#259). Billable time, and each leg of a trip driven
 * for a client, go on the client's oldest draft as they reach the server, as
 * parts do: a line drawn from each, priced as the valuation prices it
 * (#lib/server/valuation), of its service's kind of sale and taxed at the site
 * it was for. reckon starts a draft where the client has none.
 *
 * A LINE DRAWN FROM WORK FOLLOWS IT until its invoice goes out: the hour or
 * the trip changed, a price or an agreement's coverage changed, and the line
 * says what the work bills now. Work that bills nothing -- covered by an
 * agreement, inside the free radius, made not billable -- comes off; work moved
 * to another client goes onto theirs. Gone out, a line stays as it went.
 *
 * Work that cannot go on yet -- no price for its day, a period its agreement
 * has not charged, a kind taxed where the business collects and no site --
 * waits on Unbilled with why (planWork), and goes on once what it needs is
 * there. Taken off a draft by hand, it is kept off: it waits on Unbilled until
 * someone puts it on a draft, and reckon leaves it there.
 *
 * Run in the transaction that saves the work, or what prices it, for the
 * clients it touches (placeWork); and for every client as the server starts
 * and as each business day begins (placeEveryClientsWork). What it puts on,
 * changes or takes off a draft names reckon in the line's history: the save
 * that set it going is in the history of what was saved.
 */

/** Where a line is drawn from: an hour, or a leg of a trip. */
export type Source = { kind: 'time' | 'leg'; id: string };

/** A line drawn from work, as it should be on a draft. */
export type WorkLine = DrawnTax & {
	description: string;
	qty: string;
	unit: string;
	unit_price: string;
	amount: string;
};

/**
 * One piece of a client's work: the line it should be on a draft, or why it
 * cannot go on yet; neither, where it bills nothing.
 */
export type Planned = { source: Source; line: WorkLine | null; why: string | null };

const keyOf = (s: Source) => `${s.kind}:${s.id}`;

/** A client's services, as a line from work needs them. */
async function servicesOf(q: Reader) {
	const rows = await q
		.selectFrom('service as s')
		.innerJoin('sale_kind as k', 'k.id', 's.sale_kind_id')
		.select([
			's.id',
			's.name',
			's.unit',
			's.bill_to_nearest_seconds as step',
			(eb) => eb.cast<string | null>('s.minimum_charge', 'text').as('minimum'),
			's.sale_kind_id as kindId',
			'k.name as kind'
		])
		.execute();
	return new Map(
		rows.map((r) => [
			r.id,
			{
				...r,
				terms: {
					id: r.id,
					unit: r.unit,
					billToNearestSeconds: r.step,
					minimumCharge: r.minimum
				} satisfies ServiceTerms
			}
		])
	);
}

/** What a client's work not gone out bills, each piece as a line, or why it waits. Read only. */
export async function planWork(q: Reader, entityId: string, today: string): Promise<Planned[]> {
	// Work on an invoice gone out stays as it went, and is not this plan's.
	const notGoneOut = (column: 'il.time_entry_id' | 'il.trip_leg_id', id: string) =>
		sql<boolean>`not exists (select 1 from invoice_line il join invoice i on i.id = il.invoice_id
			where ${sql.ref(column)} = ${sql.ref(id)} and i.status <> 'draft')`;
	const [entries, legs, services, places, terms] = await Promise.all([
		q
			.selectFrom('time_entry')
			.select(entryColumns)
			.where('time_entry.entity_id', '=', entityId)
			.where('time_entry.billable', '=', true)
			.where('time_entry.kept_off', '=', false)
			.where(notGoneOut('il.time_entry_id', 'time_entry.id'))
			.execute(),
		q
			.selectFrom('trip_leg')
			.innerJoin('trip', 'trip.id', 'trip_leg.trip_id')
			.select((eb) => [
				'trip_leg.id',
				'trip_leg.service_id as serviceId',
				'trip_leg.entity_id as entityId',
				'trip_leg.site_id as siteId',
				'trip_leg.miles',
				'trip_leg.seconds',
				'trip.travelled_on as travelledOn',
				'trip.driven_by as driverId',
				ridersOf(eb.ref('trip.id')).as('riders')
			])
			.where('trip_leg.entity_id', '=', entityId)
			.where('trip_leg.service_id', 'is not', null)
			.where('trip_leg.kept_off', '=', false)
			.where(notGoneOut('il.trip_leg_id', 'trip_leg.id'))
			.execute(),
		servicesOf(q),
		moneyPlaces(),
		taxTerms(q, today)
	]);
	const [worth, legWorth] = await Promise.all([
		valueEntries(q, entries),
		valueLegs(
			q,
			legs.map((l) => ({ ...l, aboard: [l.driverId, ...l.riders] }))
		)
	]);

	const out: Planned[] = [];
	const plan = async (
		source: Source,
		at: { siteId: string | null; day: string },
		service: NonNullable<ReturnType<typeof services.get>>,
		priced:
			{ rate: Decimal | null; billed: Decimal | null; quantity: Ratio; noted: string[] } | string
	) => {
		if (typeof priced === 'string') return out.push({ source, line: null, why: priced });
		if (priced.billed === null || priced.rate === null)
			return out.push({
				source,
				line: null,
				why: `${service.name} has no price on ${dated(at.day)}.`
			});
		if (!priced.billed.gt(0)) return out.push({ source, line: null, why: null });
		const taxed = await taxedAs(q, { entityId, siteId: at.siteId, kindId: service.kindId }, terms);
		if ('needsASite' in taxed)
			return out.push({
				source,
				line: null,
				why: `${service.kind} is taxed where the business collects, so it needs the site it was for.`
			});
		if ('needsPlacing' in taxed)
			return out.push({
				source,
				line: null,
				why: `${taxed.needsPlacing} is in no tax area yet, so its rate is not known.`
			});
		const b = billedLine(service.terms, priced.rate, priced.quantity, priced.billed, places);
		const noted = [...priced.noted, ...(b.minimum ? ['minimum charge'] : [])];
		out.push({
			source,
			why: null,
			line: {
				description: [service.name, ...noted].join(' · '),
				qty: b.qty,
				unit: service.unit,
				unit_price: b.unitPrice,
				amount: b.amount,
				...taxed.tax
			}
		});
	};

	for (const e of entries) {
		const w = worth.get(e.id)!;
		const service = services.get(e.serviceId)!;
		const covered = w.coveredSeconds ?? 0;
		await plan(
			{ kind: 'time', id: e.id },
			{ siteId: e.siteId, day: e.workedOn },
			service,
			w.coveredSeconds === null
				? 'Its agreement has not charged the period it falls in yet, so what it covers is not known.'
				: {
						rate: w.rate,
						billed: w.billed,
						quantity:
							service.unit === 'each' ? Ratio.of(1) : Ratio.of(e.seconds - covered).div(3600),
						noted: [
							...(w.heads > 1 ? [`${w.heads} people`] : []),
							...(covered > 0 ? ['past the agreement'] : [])
						]
					}
		);
	}
	for (const l of legs) {
		const w = legWorth.get(l.id)!;
		const service = services.get(l.serviceId!)!;
		const aboard = 1 + l.riders.length;
		await plan({ kind: 'leg', id: l.id }, { siteId: l.siteId, day: l.travelledOn }, service, {
			rate: w.rate,
			billed: w.billed,
			quantity: l.miles !== null ? Ratio.of(l.miles) : Ratio.of(l.seconds ?? 0).div(3600),
			noted: l.miles === null && aboard > 1 ? [`${aboard} people`] : []
		});
	}
	return out;
}

/** The lines on drafts drawn from a client's work, or on their drafts from anyone's. */
function linesOnDrafts(tx: Tx, entityId: string) {
	return tx
		.selectFrom('invoice_line as il')
		.innerJoin('invoice as i', 'i.id', 'il.invoice_id')
		.leftJoin('time_entry as te', 'te.id', 'il.time_entry_id')
		.leftJoin('trip_leg as tl', 'tl.id', 'il.trip_leg_id')
		.select(['il.id', 'i.entity_id as client', 'il.time_entry_id', 'il.trip_leg_id'])
		.where('i.status', '=', 'draft')
		.where((eb) =>
			eb.or([eb('il.time_entry_id', 'is not', null), eb('il.trip_leg_id', 'is not', null)])
		)
		.where((eb) =>
			eb.or([
				eb('i.entity_id', '=', entityId),
				eb('te.entity_id', '=', entityId),
				eb('tl.entity_id', '=', entityId)
			])
		)
		.orderBy('il.id')
		.execute();
}

/** A line drawn from work brought to what it bills now, where it no longer says that. */
async function follow(tx: Tx, lineId: string, line: WorkLine) {
	await tx
		.updateTable('invoice_line')
		.set(line)
		.where('id', '=', lineId)
		// Compared by the database, so a line already as its work says is left
		// alone and its history says nothing of it.
		.where(
			sql<boolean>`(description, qty, unit, unit_price, amount, site_id, sale_kind_id, taxable,
				tax_rate_pct, tax_source, tax_exemption_id, tax_jurisdiction, tax_state, tax_pieces)
			is distinct from (${line.description}::text, ${line.qty}::numeric, ${line.unit}::text,
				${line.unit_price}::numeric, ${line.amount}::numeric, ${line.site_id}::uuid,
				${line.sale_kind_id}::uuid, ${line.taxable}::boolean, ${line.tax_rate_pct}::numeric,
				${line.tax_source}::tax_source, ${line.tax_exemption_id}::uuid,
				${line.tax_jurisdiction}::text, ${line.tax_state}::text, ${line.tax_pieces}::jsonb)`
		)
		.execute();
}

export type Placed = { placed: number; waiting: { source: Source; why: string }[] };

/**
 * Brings the lines drawn from these clients' work to what it bills on
 * `today`, in a transaction already open: each client held first, in one
 * order, so two saves for one client place its work one after the other.
 */
export async function reckonWork(
	tx: Tx,
	clients: readonly (string | null | undefined)[],
	today: string
): Promise<Placed> {
	const done: Placed = { placed: 0, waiting: [] };
	const ids = [...new Set(clients.filter((c): c is string => !!c))].sort();
	for (const client of ids) {
		await holdClient(tx, client);
		const plan = await planWork(tx, client, today);
		const lines = await linesOnDrafts(tx, client);
		for (const p of plan) if (p.why) done.waiting.push({ source: p.source, why: p.why });
		await asReckon(tx, async () => {
			const want = new Map(plan.filter((p) => p.line).map((p) => [keyOf(p.source), p.line!]));
			for (const l of lines) {
				const key = keyOf(
					l.time_entry_id
						? { kind: 'time', id: l.time_entry_id }
						: { kind: 'leg', id: l.trip_leg_id! }
				);
				const line = want.get(key);
				if (line && l.client === client) {
					await follow(tx, l.id, line);
					want.delete(key);
					// Bills nothing now, waits, or is on another client's draft: it comes off.
				} else await tx.deleteFrom('invoice_line').where('id', '=', l.id).execute();
			}
			if (!want.size) return;
			const draft = await draftFor(tx, client);
			if ('why' in draft) {
				for (const p of plan)
					if (p.line && want.has(keyOf(p.source)))
						done.waiting.push({ source: p.source, why: draft.why });
				return;
			}
			for (const p of plan) {
				const line = p.line && want.get(keyOf(p.source));
				if (!line) continue;
				await tx
					.insertInto('invoice_line')
					.values({
						invoice_id: draft.id,
						seq: await nextSeq(tx, draft.id),
						kind: 'service',
						time_entry_id: p.source.kind === 'time' ? p.source.id : null,
						trip_leg_id: p.source.kind === 'leg' ? p.source.id : null,
						created_by: null,
						...line
					})
					.execute();
				done.placed += 1;
			}
		});
	}
	return done;
}

/**
 * Work kept off, put back on by hand: an hour, or a client's legs of one trip.
 * Placed at once on the oldest draft where it can be; where it cannot yet, it
 * waits with why, and goes on once it can. Null where none of it was kept off.
 */
export async function putWorkOn(
	tx: Tx,
	what: { entry: string } | { trip: string; client: string },
	today: string
): Promise<{ client: string; why: string | null } | null> {
	let client: string;
	let ids: string[];
	if ('entry' in what) {
		const e = await tx
			.updateTable('time_entry')
			.set({ kept_off: false })
			.where('id', '=', what.entry)
			.where('kept_off', '=', true)
			.returning(['id', 'entity_id'])
			.executeTakeFirst();
		if (!e?.entity_id) return null;
		[client, ids] = [e.entity_id, [keyOf({ kind: 'time', id: e.id })]];
	} else {
		const legs = await tx
			.updateTable('trip_leg')
			.set({ kept_off: false })
			.where('trip_id', '=', what.trip)
			.where('entity_id', '=', what.client)
			.where('kept_off', '=', true)
			.returning('id')
			.execute();
		if (!legs.length) return null;
		[client, ids] = [what.client, legs.map((l) => keyOf({ kind: 'leg', id: l.id }))];
	}
	const done = await reckonWork(tx, [client], today);
	return { client, why: done.waiting.find((w) => ids.includes(keyOf(w.source)))?.why ?? null };
}

/**
 * reckonWork inside the transaction that saves what set it going, without
 * that save failing on it: what it could not place, the next save or the next
 * day places. Logged as an error, since it should not happen.
 */
export async function placeWork(
	tx: Tx,
	clients: readonly (string | null | undefined)[],
	today: string
): Promise<Placed | null> {
	await sql`savepoint placing_work`.execute(tx);
	try {
		const done = await reckonWork(tx, clients, today);
		await sql`release savepoint placing_work`.execute(tx);
		return done;
	} catch (e) {
		await sql`rollback to savepoint placing_work`.execute(tx);
		log.error({ err: e, clients }, 'Placing work on a draft failed');
		return null;
	}
}

/** The client's work placed again, after their agreement, or what it covers, changed. */
export async function placeWorkOfAgreement(tx: Tx, agreementId: string, today: string) {
	const a = await tx
		.selectFrom('agreement')
		.select('entity_id')
		.where('id', '=', agreementId)
		.executeTakeFirst();
	return a ? placeWork(tx, [a.entity_id], today) : null;
}

/** Every client with work not gone out, its work placed, each in its own transaction. */
export async function placeEveryClientsWork(today: string) {
	const clients = await db
		.selectFrom('entity')
		.select('id')
		.where((eb) =>
			eb.or([
				eb.exists(
					eb
						.selectFrom('time_entry')
						.select(eb.lit(1).as('x'))
						.whereRef('time_entry.entity_id', '=', 'entity.id')
						.where('time_entry.billable', '=', true)
				),
				eb.exists(
					eb
						.selectFrom('trip_leg')
						.select(eb.lit(1).as('x'))
						.whereRef('trip_leg.entity_id', '=', 'entity.id')
				)
			])
		)
		.orderBy('id')
		.execute();
	let placed = 0;
	for (const { id } of clients) {
		try {
			const done = await db.transaction().execute((tx) => reckonWork(tx, [id], today));
			placed += done.placed;
		} catch (e) {
			log.error({ err: e, client: id }, 'Placing a client’s work failed');
		}
	}
	if (placed) log.info({ placed }, `Work placed on drafts: ${placed} lines`);
	return placed;
}

/** Every client's work placed, after something that prices all of it was saved. */
export const placeAllWork = async (tx: Tx, today: string) => {
	const clients = await tx
		.selectFrom('entity')
		.select('id')
		.where((eb) =>
			eb.or([
				eb.exists(
					eb
						.selectFrom('time_entry')
						.select(eb.lit(1).as('x'))
						.whereRef('time_entry.entity_id', '=', 'entity.id')
						.where('time_entry.billable', '=', true)
				),
				eb.exists(
					eb
						.selectFrom('trip_leg')
						.select(eb.lit(1).as('x'))
						.whereRef('trip_leg.entity_id', '=', 'entity.id')
				)
			])
		)
		.execute();
	return placeWork(
		tx,
		clients.map((c) => c.id),
		today
	);
};
