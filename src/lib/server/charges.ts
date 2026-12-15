import { sql } from 'kysely';
import { Ratio } from '#lib/decimal.ts';
import { dated, todayIn } from '#lib/format.ts';
import { asItsKind } from '#lib/passed-on.ts';
import {
	chargeFor,
	nextCharge,
	planCharges,
	type ChargedRow,
	type ChargeTerms
} from '#lib/agreement-charges.ts';
import { db, type Reader, type Tx } from './db/index.ts';
import type { TaxSource } from './db/database.ts';
import { businessDefaults, moneyPlaces } from './business.ts';
import { holdClient } from './client-credit.ts';
import { creditableOf, issueIn } from './credit-notes.ts';
import { startIn } from './drafts.ts';
import { nextSeq, siteTaxOf, taxedWhere } from './lines.ts';
import { log } from './log.ts';
import { areaTaxesByState, taxesByState } from './sale-kinds.ts';

/**
 * AN AGREEMENT'S CHARGES, brought to what its terms say (#lib/agreement-charges):
 * as the server starts, as each business day begins, and in the transaction
 * that saves an agreement. Nothing on the host runs it.
 *
 * A period's charge goes on the client's oldest draft, or on one reckon
 * starts where they have none, as a line drawn from the period, of the kind of
 * sale the agreement names and taxed at its site: a site's own, or the one an
 * agreement for the whole client names. One that cannot be taxed yet -- a kind
 * taxed where the business collects and no site named, or a site in no tax area
 * -- is not charged, and the agreement says why, until what it needs is there.
 *
 * What reckon puts on a draft on its own names nobody: the draft it started,
 * the line, and their history. Saved with an agreement, the history names who
 * saved it.
 *
 * Taken off a draft, a charge waits on Unbilled, its period still charged, until
 * it is put on a draft by hand (putOn). Given, its period charges nothing and
 * is on no invoice (give); charged again, it goes back on the oldest draft.
 */

/** An agreement as its charges need it. */
async function agreementOf(q: Reader, id: string) {
	return q
		.selectFrom('agreement as a')
		.innerJoin('entity as e', 'e.id', 'a.entity_id')
		.innerJoin('sale_kind as k', 'k.id', 'a.sale_kind_id')
		.leftJoin('site as s', 's.id', 'a.site_id')
		.select((eb) => [
			'a.id',
			'a.entity_id',
			'e.name as client',
			'a.site_id',
			'a.taxed_at_site_id',
			'a.sale_kind_id',
			'k.name as kind',
			's.display as site',
			eb.cast<string>('a.price', 'text').as('price'),
			'a.starts_on',
			'a.ends_on',
			'a.billing_interval',
			'a.billing_anchor_day',
			'a.final_period_proration'
		])
		.where('a.id', '=', id)
		.executeTakeFirst();
}
type Agreement = NonNullable<Awaited<ReturnType<typeof agreementOf>>>;

const termsOf = (a: Agreement): ChargeTerms => ({
	startsOn: a.starts_on,
	endsOn: a.ends_on,
	interval: a.billing_interval,
	anchorDay: a.billing_anchor_day,
	price: a.price,
	proration: a.final_period_proration
});

/** A charged period, where its charge is, and the invoice it is on. */
export type Charge = ChargedRow & {
	invoice: { id: string; number: string; status: 'draft' | 'sent' | 'void' } | null;
};

/** Every period an agreement has charged, oldest first, and where each charge is. */
export async function chargesOf(q: Reader, agreementId: string): Promise<Charge[]> {
	const rows = await q
		.selectFrom('agreement_period as p')
		.leftJoin('invoice_line as il', 'il.agreement_period_id', 'p.id')
		.leftJoin('invoice as i', 'i.id', 'il.invoice_id')
		.select((eb) => [
			'p.id',
			'p.period_start',
			'p.period_end',
			eb.cast<string>('p.amount', 'text').as('amount'),
			'p.given',
			'il.id as line_id',
			'i.id as invoice_id',
			'i.number',
			'i.status'
		])
		.where('p.agreement_id', '=', agreementId)
		.orderBy('p.period_start')
		.execute();
	return rows.map((r) => ({
		id: r.id,
		periodStart: r.period_start,
		periodEnd: r.period_end,
		amount: r.amount,
		given: r.given,
		line: r.line_id ? { id: r.line_id, sent: r.status !== 'draft' } : null,
		invoice:
			r.invoice_id && r.number && r.status
				? { id: r.invoice_id, number: r.number, status: r.status }
				: null
	}));
}

/** What a line of an agreement's charge says, and how it is taxed. */
type LineOf = {
	description: string;
	site_id: string | null;
	sale_kind_id: string;
	taxable: boolean;
	tax_rate_pct: string;
	tax_source: TaxSource;
	tax_exemption_id: string | null;
	tax_jurisdiction: string | null;
	tax_state: string | null;
	tax_pieces: string | null;
};

/** What a line of the agreement's charge says, and how it is taxed: or why it cannot be yet. */
async function lineOf(
	tx: Reader,
	a: Agreement,
	today: string
): Promise<{ line: LineOf } | { why: string }> {
	const siteId = a.site_id ?? a.taxed_at_site_id;
	const [taxes, areaTaxes, site] = await Promise.all([
		taxesByState(tx),
		areaTaxesByState(tx, today),
		siteId ? siteTaxOf(tx, a.entity_id, siteId, today) : Promise.resolve(undefined)
	]);
	const here = site ?? null;
	const now = asItsKind(a.sale_kind_id, { taxes, areaTaxes, site: here?.tax ?? null });
	if (now.needsASite)
		return {
			why: `${a.kind} is taxed where the business collects: name the site its charge is taxed at, on Terms.`
		};
	if (now.needsPlacing)
		return { why: `${here?.label ?? 'Its site'} is in no tax area yet, so its rate is not known.` };
	return {
		line: {
			description: `${a.kind} agreement${a.site ? ` · ${a.site}` : ''}`,
			site_id: siteId,
			sale_kind_id: a.sale_kind_id,
			taxable: now.taxable,
			tax_rate_pct: now.taxRatePct,
			tax_source: now.taxSource,
			tax_exemption_id: now.taxExemption,
			...taxedWhere(now, here, taxes)
		}
	};
}

/** The client's oldest draft, held so it cannot go out while a charge goes on; or one reckon starts. */
async function draftFor(tx: Tx, entityId: string): Promise<{ id: string } | { why: string }> {
	const had = await tx
		.selectFrom('invoice')
		.select('id')
		.where('entity_id', '=', entityId)
		.where('status', '=', 'draft')
		.orderBy('created_at')
		.orderBy('id')
		.limit(1)
		.forNoKeyUpdate()
		.executeTakeFirst();
	if (had) return had;
	const op = await tx.selectFrom('operator').select('id').executeTakeFirst();
	if (!op) return { why: 'Name the business in Settings first, so a draft can be numbered.' };
	return startIn(tx, { entityId, userId: null });
}

/** A period's charge put on a draft: a line of its own, drawn from it. */
async function putLine(tx: Tx, invoiceId: string, periodId: string, amount: string, line: LineOf) {
	await tx
		.insertInto('invoice_line')
		.values({
			invoice_id: invoiceId,
			seq: await nextSeq(tx, invoiceId),
			kind: 'recurring',
			qty: '1',
			unit: null,
			unit_price: amount,
			amount,
			agreement_period_id: periodId,
			created_by: null,
			...line
		})
		.execute();
}

/** The fields of a charge's line that follow the agreement, where they no longer do. */
async function followed(tx: Tx, lineIds: string[], line: LineOf) {
	if (!lineIds.length) return;
	await tx
		.updateTable('invoice_line')
		.set(line)
		.where('id', 'in', lineIds)
		// Compared by the database, so a line already as the agreement says is
		// left alone and its history says nothing of it.
		.where(
			sql<boolean>`(description, site_id, sale_kind_id, taxable, tax_rate_pct, tax_source,
				tax_exemption_id, tax_jurisdiction, tax_state, tax_pieces)
			is distinct from (${line.description}::text, ${line.site_id}::uuid, ${line.sale_kind_id}::uuid,
				${line.taxable}::boolean, ${line.tax_rate_pct}::numeric, ${line.tax_source}::tax_source,
				${line.tax_exemption_id}::uuid, ${line.tax_jurisdiction}::text, ${line.tax_state}::text,
				${line.tax_pieces}::jsonb)`
		)
		.execute();
}

export type Reckoned = { charged: number; waiting: string | null };

/**
 * Brings one agreement's charges to what its terms say on `today`, in a
 * transaction already open. `by` saved the agreement, where someone did: an
 * end set inside a period whose charge went out is given back by a credit note
 * in their name. `again` takes the kind and site its charges' lines name, and
 * their tax, from the agreement as it is now, as a save does.
 */
export async function reckonCharges(
	tx: Tx,
	agreementId: string,
	opts: { by: string | null; today: string; places: number; again?: boolean }
): Promise<Reckoned | null> {
	await tx
		.selectFrom('agreement')
		.select('id')
		.where('id', '=', agreementId)
		.forNoKeyUpdate()
		.execute();
	const a = await agreementOf(tx, agreementId);
	if (!a) return null;
	await holdClient(tx, a.entity_id);
	const rows = await chargesOf(tx, agreementId);
	const plan = planCharges(termsOf(a), rows, opts.today, opts.places);
	const byId = new Map(rows.map((r) => [r.id, r]));
	const onDraft = (r: Charge | undefined) => (r?.line && !r.line.sent ? r.line.id : null);

	if (plan.giveBack && opts.by) {
		const r = byId.get(plan.giveBack.id)!;
		const inv = await creditableOf(tx, r.invoice!.id, opts.places);
		const left = inv?.lines.find((l) => l.id === r.line!.id)?.price_left ?? '0';
		const back = Ratio.of(left).mul(plan.giveBack.days).div(plan.giveBack.of).round(opts.places);
		if (back.gt('0')) {
			const issued = await issueIn(
				tx,
				opts.by,
				r.invoice!.id,
				crypto.randomUUID(),
				{
					reason: `The agreement ended on ${dated(plan.giveBack.end)}: the ${plan.giveBack.days} days after it are given back.`,
					lines: [{ invoice_line_id: r.line!.id, amount: back.toFixed(opts.places) }]
				},
				opts.places
			);
			if (typeof issued !== 'object' || 'errors' in issued)
				throw new Error(`The days after the end were not given back: ${JSON.stringify(issued)}`);
		}
		await tx
			.updateTable('agreement_period')
			.set({ period_end: plan.giveBack.end })
			.where('id', '=', r.id)
			.execute();
	}

	for (const id of plan.drop) {
		const line = onDraft(byId.get(id));
		if (line) await tx.deleteFrom('invoice_line').where('id', '=', line).execute();
		await tx.deleteFrom('agreement_period').where('id', '=', id).execute();
	}
	for (const c of plan.change) {
		await tx
			.updateTable('agreement_period')
			.set({ period_start: c.start, period_end: c.end, amount: c.amount })
			.where('id', '=', c.id)
			.execute();
		const line = onDraft(byId.get(c.id));
		if (line)
			await tx
				.updateTable('invoice_line')
				.set({ unit_price: c.amount, amount: c.amount })
				.where('id', '=', line)
				.execute();
	}

	const made = await lineOf(tx, a, opts.today);
	if (opts.again && 'line' in made) {
		const dropped = new Set(plan.drop);
		const lines = rows.filter((r) => !dropped.has(r.id)).map(onDraft);
		await followed(
			tx,
			lines.filter((l) => l !== null),
			made.line
		);
	}
	if (!plan.charge.length) return { charged: 0, waiting: null };
	if ('why' in made) return { charged: 0, waiting: made.why };
	const draft = await draftFor(tx, a.entity_id);
	if ('why' in draft) return { charged: 0, waiting: draft.why };
	for (const s of plan.charge) {
		const period = await tx
			.insertInto('agreement_period')
			.values({
				agreement_id: a.id,
				period_start: s.start,
				period_end: s.end,
				amount: s.amount
			})
			.returning('id')
			.executeTakeFirstOrThrow();
		await putLine(tx, draft.id, period.id, s.amount, made.line);
	}
	return { charged: plan.charge.length, waiting: null };
}

/**
 * Why an agreement has a period begun and not charged, and the next it will
 * charge: what its page says. Read only.
 */
export async function chargingOf(q: Reader, agreementId: string, today: string, places: number) {
	const a = await agreementOf(q, agreementId);
	if (!a) return null;
	const rows = await chargesOf(q, agreementId);
	const t = termsOf(a);
	const plan = planCharges(t, rows, today, places);
	const made = await lineOf(q, a, today);
	return {
		rows,
		due: plan.charge,
		why: plan.charge.length && 'why' in made ? made.why : null,
		next: nextCharge(t, rows, today, places)
	};
}

/**
 * Gives a period: covered, and charging nothing, on purpose. Its charge is
 * taken off the draft it is on. Not one gone out, which a credit note corrects.
 */
export async function give(tx: Tx, periodId: string): Promise<'gone out' | 'given' | null> {
	const r = await heldPeriod(tx, periodId);
	if (!r) return null;
	if (r.status !== null && r.status !== 'draft') return 'gone out';
	if (r.line) await tx.deleteFrom('invoice_line').where('id', '=', r.line).execute();
	await tx
		.updateTable('agreement_period')
		.set({ given: true, amount: '0' })
		.where('id', '=', periodId)
		.execute();
	return 'given';
}

/**
 * Charges a period given, as its terms say, its charge going on the client's
 * oldest draft; or puts a charge waiting on Unbilled on the draft named, or
 * the oldest. What stops it is said.
 */
export async function putOn(
	tx: Tx,
	periodId: string,
	opts: { today: string; places: number; invoiceId?: string | null }
): Promise<{ ok: true; invoice: string } | { ok: false; why: string } | null> {
	const r = await heldPeriod(tx, periodId);
	if (!r) return null;
	if (r.line) return { ok: false, why: `It is on ${r.number} already.` };
	const a = (await agreementOf(tx, r.agreement_id))!;
	const made = await lineOf(tx, a, opts.today);
	if ('why' in made) return { ok: false, why: made.why };
	let amount = r.amount;
	if (r.given) {
		amount = chargeFor(termsOf(a), { start: r.start, end: r.end }, opts.places);
		await tx
			.updateTable('agreement_period')
			.set({ given: false, amount })
			.where('id', '=', r.id)
			.execute();
	}
	let to: { id: string; number?: string } | { why: string };
	if (opts.invoiceId) {
		const named = await tx
			.selectFrom('invoice')
			.select(['id', 'number', 'status', 'entity_id'])
			.where('id', '=', opts.invoiceId)
			.forNoKeyUpdate()
			.executeTakeFirst();
		if (!named || named.entity_id !== a.entity_id)
			return { ok: false, why: `Not one of ${a.client}’s drafts.` };
		if (named.status !== 'draft') return { ok: false, why: `${named.number} has gone out.` };
		to = named;
	} else to = await draftFor(tx, a.entity_id);
	if ('why' in to) return { ok: false, why: to.why };
	await putLine(tx, to.id, r.id, amount, made.line);
	return { ok: true, invoice: to.id };
}

/** A period, its agreement's row and client held, and where its charge is. */
async function heldPeriod(tx: Tx, periodId: string) {
	const p = await tx
		.selectFrom('agreement_period')
		.select('agreement_id')
		.where('id', '=', periodId)
		.executeTakeFirst();
	if (!p) return null;
	const a = await tx
		.selectFrom('agreement')
		.select('entity_id')
		.where('id', '=', p.agreement_id)
		.forNoKeyUpdate()
		.executeTakeFirstOrThrow();
	await holdClient(tx, a.entity_id);
	return tx
		.selectFrom('agreement_period as p')
		.leftJoin('invoice_line as il', 'il.agreement_period_id', 'p.id')
		.leftJoin('invoice as i', 'i.id', 'il.invoice_id')
		.select((eb) => [
			'p.id',
			'p.agreement_id',
			'p.period_start as start',
			'p.period_end as end',
			eb.cast<string>('p.amount', 'text').as('amount'),
			'p.given',
			'il.id as line',
			'i.number',
			'i.status'
		])
		.where('p.id', '=', periodId)
		.executeTakeFirst();
}

/** Every agreement started by `today` brought to what its terms say, each in its own transaction. */
export async function chargeEveryAgreement(today: string) {
	const places = await moneyPlaces();
	const ids = await db
		.selectFrom('agreement')
		.select('id')
		.where('starts_on', '<=', today)
		.orderBy('id')
		.execute();
	let charged = 0;
	for (const { id } of ids) {
		try {
			const done = await db
				.transaction()
				.execute((tx) => reckonCharges(tx, id, { by: null, today, places }));
			charged += done?.charged ?? 0;
			if (done?.waiting)
				log.warn({ agreement: id }, `An agreement's charge waits: ${done.waiting}`);
		} catch (e) {
			log.error({ err: e, agreement: id }, 'Charging an agreement failed');
		}
	}
	if (charged) log.info({ charged }, `Agreements charged ${charged} periods`);
	return charged;
}

/**
 * Charges as the server starts and as each business day begins after, until
 * it stops: the timer keeps nothing running, so adapter-node's shutdown waits
 * for nothing of it.
 */
export function startCharging() {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const zone = async () => (await businessDefaults()).zone;
	const run = async () => {
		try {
			await chargeEveryAgreement(todayIn(await zone()));
		} catch (e) {
			log.error({ err: e }, 'Charging agreements failed');
		}
	};
	// Just past the business's next midnight, worked out again each day, so a
	// change of zone or of the clocks is followed.
	const arm = async () => {
		if (stopped) return;
		const now = Temporal.Now.zonedDateTimeISO(await zone());
		const next = now.toPlainDate().add({ days: 1 }).toZonedDateTime(now.timeZoneId);
		timer = setTimeout(() => void run().then(arm), now.until(next).total('milliseconds') + 1000);
		timer.unref();
	};
	void run().then(arm);
	process.once('sveltekit:shutdown', () => {
		stopped = true;
		clearTimeout(timer);
	});
}
