/**
 * Loading what the valuation needs, so a page asks for entries and gets them
 * valued without knowing what that took.
 */
import { expressionBuilder, sql } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';
import type { DB } from '../db/database.ts';
import { type Reader } from '../db/index.ts';
import {
	agreementFor,
	carriedInto,
	worth,
	type Agreement,
	type Context,
	type Entry,
	type Worth
} from './entries.ts';
import type { ServiceTerms } from './pricing.ts';
import { Decimal, sum } from '#lib/decimal.ts';
import { periodOn, type AgreementPeriod } from '#lib/agreement-periods.ts';
import { hoursOf, legTimePay, legVehiclePay, legWorth, type LegQuantity } from './misc.ts';
import { moneyPlaces } from '../business.ts';
import { freeing, loadRadii, roundTrips } from './radius.ts';
import { TAX_ROUNDING } from '../tax-rules.ts';
import { invoiceTax, type InvoiceTax } from './tax.ts';

const te = expressionBuilder<DB, 'time_entry'>();

/**
 * The columns of a time entry the valuation reads, from the unaliased
 * time_entry: `.select(entryColumns)`, or `.select([...entryColumns, ...])`
 * beside others.
 */
export const entryColumns = [
	'time_entry.id',
	'time_entry.entity_id as entityId',
	'time_entry.site_id as siteId',
	'time_entry.service_id as serviceId',
	'time_entry.worked_on as workedOn',
	'time_entry.seconds',
	'time_entry.billable',
	'time_entry.crew',
	'time_entry.worked_by as workedBy',
	// Who a team entry names (0023).
	te
		.selectFrom('time_entry_crew as c')
		.whereRef('c.time_entry_id', '=', 'time_entry.id')
		.select((eb) =>
			eb.fn
				.coalesce(
					eb.fn
						.agg<string[] | null>('array_agg', [eb.cast<string>('c.user_id', 'text')])
						.orderBy('c.user_id'),
					sql<string[]>`'{}'`
				)
				.as('ids')
		)
		.$asScalar()
		// An aggregate: always one row, so never null.
		.$notNull()
		.as('crewIds'),
	'time_entry.created_at as createdAt'
] as const;

/** Services, prices, pay rules and people: small tables, read whole. */
export async function loadCatalogue(r: Reader): Promise<Omit<Context, 'agreements' | 'places'>> {
	const [services, prices, rules, people] = await Promise.all([
		r
			.selectFrom('service')
			.select([
				'id',
				'unit',
				'bill_to_nearest_seconds as billToNearestSeconds',
				'minimum_charge as minimumCharge'
			])
			.execute(),
		r
			.selectFrom('service_price')
			.select([
				'service_id as serviceId',
				'entity_id as entityId',
				'rate',
				'additional_rate as additionalRate',
				'effective_from as effectiveFrom'
			])
			.execute(),
		r
			.selectFrom('pay_rule')
			.select([
				'service_id as serviceId',
				'role_id as roleId',
				'user_id as userId',
				'entity_id as entityId',
				'pays_for as paysFor',
				'method',
				'amount',
				'effective_from as effectiveFrom'
			])
			.execute(),
		r.selectFrom('user').select(['id', 'role_id as roleId', 'active']).execute()
	]);
	return {
		services: new Map<string, ServiceTerms>(services.map((s) => [s.id, s])),
		prices,
		rules,
		people
	};
}

/** Every agreement these clients hold, with what each covers and each period charged. */
export async function loadAgreements(
	r: Reader,
	entityIds: readonly string[]
): Promise<Agreement[]> {
	if (!entityIds.length) return [];
	return r
		.selectFrom('agreement')
		.select((eb) => [
			'agreement.id',
			'agreement.entity_id as entityId',
			'agreement.site_id as siteId',
			'agreement.starts_on as startsOn',
			'agreement.ends_on as endsOn',
			'agreement.billing_interval as interval',
			'agreement.billing_anchor_day as anchorDay',
			// Figures as text: a NUMERIC inside JSON would arrive as a JS number.
			jsonArrayFrom(
				eb
					.selectFrom('agreement_service as s')
					.innerJoin('service as sv', 'sv.id', 's.service_id')
					.select((eb) => [
						's.service_id as serviceId',
						'sv.unit',
						's.allotment',
						eb.cast<string | null>('s.included', 'text').as('included'),
						's.overage',
						's.carries_for as carriesFor',
						's.carried_first as carriedFirst'
					])
					.whereRef('s.agreement_id', '=', 'agreement.id')
			).as('services'),
			jsonArrayFrom(
				eb
					.selectFrom('agreement_period as p')
					.select((eb) => [
						'p.id',
						'p.period_start as periodStart',
						'p.period_end as periodEnd',
						eb.cast<string>('p.amount', 'text').as('amount'),
						'p.given'
					])
					.whereRef('p.agreement_id', '=', 'agreement.id')
			).as('periods')
		])
		.where('agreement.entity_id', '=', (eb) => eb.fn.any(eb.val(entityIds)))
		.orderBy('agreement.starts_on')
		.orderBy('agreement.id')
		.execute();
}

/**
 * The entries that fell under each agreement within its window, keyed by the
 * agreement: an agreement given no window has none. Every hour falls under the
 * agreement it would be covered by -- its site's, or its client's where the
 * site has none of its own -- billable or not, so the meter can show work not
 * billable as well, apart from what counts against the cap. `agreements` must
 * hold all of their clients' agreements, so the site's can win over the
 * client's.
 */
export async function fellUnder(
	r: Reader,
	agreements: readonly Agreement[],
	windows: ReadonlyMap<string, { start: string; end: string }>
): Promise<Map<string, Entry[]>> {
	const fell = new Map<string, Entry[]>();
	const ranges = agreements.flatMap((a) => {
		const w = windows.get(a.id);
		return w ? [{ entityId: a.entityId, ...w }] : [];
	});
	if (!ranges.length) return fell;
	const entries = await r
		.selectFrom('time_entry')
		.select(entryColumns)
		.where((eb) =>
			eb.or(
				ranges.map((x) =>
					eb.and([
						eb('time_entry.entity_id', '=', x.entityId),
						eb.between('time_entry.worked_on', x.start, x.end)
					])
				)
			)
		)
		.execute();
	for (const e of entries) {
		const hit = agreementFor(e, agreements);
		const w = hit ? windows.get(hit.a.id) : undefined;
		if (!hit || !w || e.workedOn < w.start || e.workedOn > w.end) continue;
		fell.set(hit.a.id, [...(fell.get(hit.a.id) ?? []), e]);
	}
	return fell;
}

/**
 * Where a pool that carries over starts drawing from: the first day of the
 * agreement's first charged period, since a period not charged leaves nothing
 * to carry. Null for an agreement nothing of which carries over, or that has
 * charged nothing.
 */
function carriesFrom(a: Agreement): string | null {
	if (!a.services.some((s) => s.allotment === 'capped' && s.carriesFor !== null)) return null;
	return a.periods.reduce<string | null>(
		(d, p) => (d === null || p.periodStart < d ? p.periodStart : d),
		null
	);
}

/**
 * What fell under an agreement of one service: its seconds, and how many
 * entries -- what a cap of one charged each counts.
 */
export type Used = { seconds: number; entries: number };

/** One service of an agreement over a period, as its meter shows it. */
export type Metered = {
	/** Billable work: what counts against what the agreement covers. */
	used: Used;
	/** Work not billable: charged to nobody, so it draws on nothing, and is shown apart. */
	free: Used;
	/**
	 * What earlier periods left a capped pool that carries over, in its count:
	 * seconds, or how many of a service charged each. Null where nothing carries.
	 */
	carried: number | null;
};

/**
 * What each of these agreements' services came to in the agreement's window,
 * by agreement and then by service: an agreement given no window has none.
 * `agreements` must hold all of their clients' agreements (fellUnder).
 */
export async function metered(
	r: Reader,
	agreements: readonly Agreement[],
	windows: ReadonlyMap<string, { start: string; end: string }>
): Promise<Map<string, Map<string, Metered>>> {
	// What a pool that carries over had carried in comes of every billable entry
	// before the window, from the first period it could have been left in.
	const carrying = agreements.flatMap((a) => {
		const w = windows.get(a.id);
		const from = carriesFrom(a);
		return w && from !== null && from < w.start ? [{ a, from, start: w.start }] : [];
	});
	const [fell, before] = await Promise.all([
		fellUnder(r, agreements, windows),
		carrying.length
			? r
					.selectFrom('time_entry')
					.select(entryColumns)
					.where('time_entry.billable', '=', true)
					.where((eb) =>
						eb.or(
							carrying.map((x) =>
								eb.and([
									eb('time_entry.entity_id', '=', x.a.entityId),
									eb('time_entry.worked_on', '>=', x.from),
									eb('time_entry.worked_on', '<', x.start)
								])
							)
						)
					)
					.execute()
			: Promise.resolve([])
	]);
	// Drawn once for each first day a window has.
	const carried = new Map<string, number>();
	for (const start of new Set(carrying.map((x) => x.start)))
		for (const [k, v] of carriedInto(before, agreements, start)) carried.set(`${start}:${k}`, v);

	const out = new Map<string, Map<string, Metered>>();
	for (const [id, w] of windows) {
		const a = agreements.find((x) => x.id === id);
		if (!a) continue;
		const by = new Map<string, Metered>();
		for (const s of a.services)
			by.set(s.serviceId, {
				used: { seconds: 0, entries: 0 },
				free: { seconds: 0, entries: 0 },
				carried:
					s.allotment === 'capped' && s.carriesFor !== null
						? (carried.get(`${w.start}:${id}:${s.serviceId}`) ?? 0)
						: null
			});
		for (const e of fell.get(id) ?? []) {
			const m = by.get(e.serviceId);
			if (!m) continue;
			const u = e.billable ? m.used : m.free;
			u.seconds += e.seconds;
			u.entries += 1;
		}
		out.set(id, by);
	}
	return out;
}

/**
 * What the period under way of each of these agreements has come to
 * (#lib/agreement-periods), by agreement and then by service. An agreement
 * with no period under way -- ended, or not started -- has none.
 */
export async function meteredThisPeriod(
	r: Reader,
	agreements: readonly Agreement[],
	today: string
): Promise<Map<string, Map<string, Metered>>> {
	const windows = new Map<string, AgreementPeriod>();
	for (const a of agreements) {
		const p = periodOn(a, a.periods, today);
		if (p) windows.set(a.id, p);
	}
	return metered(r, agreements, windows);
}

/** A count of a service as its cap counts it (#lib/format allotted): hours to the hundredth, or how many. */
const countOf = (n: number, unit: Agreement['services'][number]['unit']) =>
	unit === 'each' ? String(n) : hoursOf(n);

/**
 * A service's meter as its cap counts it -- hours to the hundredth, or how
 * many: what billable work used; what work not billable came to, null for
 * none; what it carried in, null where nothing carries; and what is left of a
 * capped pool -- what it includes and carried in, less what was used, never
 * below nothing -- null for one unlimited.
 */
export function meterOf(s: Agreement['services'][number], m: Metered | undefined) {
	const used = m?.used ?? { seconds: 0, entries: 0 };
	const count = (u: Used) => (s.unit === 'each' ? u.entries : u.seconds);
	const free = m && m.free.entries > 0 ? countOf(count(m.free), s.unit) : null;
	const carried = m?.carried ?? null;
	const included = Decimal.from(s.included ?? '0');
	const own = Number((s.unit === 'each' ? included : included.mul(3600)).toBigInt());
	return {
		used: countOf(count(used), s.unit),
		free,
		carried: carried === null ? null : countOf(carried, s.unit),
		left:
			s.allotment === 'capped'
				? countOf(Math.max(own + (carried ?? 0) - count(used), 0), s.unit)
				: null
	};
}

/**
 * The entries asked about, and every billable entry that shares a charged
 * period with one of them: a capped pool is drawn in the order the work was
 * done, so an entry's coverage depends on the others in its period -- and,
 * where the agreement carries what a period leaves unused over, on every
 * charged period before it as well (#lib/server/valuation/entries draw).
 */
async function withPeers(r: Reader, entries: readonly Entry[], agreements: readonly Agreement[]) {
	const ranges: { entityId: string; from: string; to: string }[] = [];
	for (const a of agreements) {
		const first = carriesFrom(a);
		for (const p of a.periods)
			if (
				entries.some(
					(e) =>
						e.entityId === a.entityId && p.periodStart <= e.workedOn && e.workedOn <= p.periodEnd
				)
			)
				ranges.push({ entityId: a.entityId, from: first ?? p.periodStart, to: p.periodEnd });
	}
	if (!ranges.length) return entries;

	const peers = await r
		.selectFrom('time_entry')
		.select(entryColumns)
		.where('time_entry.billable', '=', true)
		.where((eb) =>
			eb.or(
				ranges.map((x) =>
					eb.and([
						eb('time_entry.entity_id', '=', x.entityId),
						eb.between('time_entry.worked_on', x.from, x.to)
					])
				)
			)
		)
		.execute();
	const all = new Map(entries.map((e) => [e.id, e]));
	for (const p of peers) if (!all.has(p.id)) all.set(p.id, p);
	return [...all.values()];
}

/** What each of these entries is worth. */
export async function valueEntries(
	r: Reader,
	entries: readonly Entry[]
): Promise<Map<string, Worth>> {
	if (!entries.length) return new Map();
	const entityIds = [
		...new Set(entries.map((e) => e.entityId).filter((x): x is string => x !== null))
	];
	const [catalogue, agreements, places] = await Promise.all([
		loadCatalogue(r),
		loadAgreements(r, entityIds),
		moneyPlaces()
	]);
	const all = await withPeers(r, entries, agreements);
	const valued = worth(all, { ...catalogue, agreements, places });
	const wanted = new Set(entries.map((e) => e.id));
	for (const id of valued.keys()) if (!wanted.has(id)) valued.delete(id);
	return valued;
}

/** What one person in a vehicle is paid for a leg of its time, or null where no rule says. */
export type PaidEach = { userId: string; paid: Decimal | null };

/**
 * What each of these trip legs bills, at its service's price on the day it was
 * driven, and what it pays: a leg of miles, the owner of the vehicle it was
 * driven in (`vehicleId` and `vehicleOwnerId` are its trip's, and a leg given
 * neither pays nobody known); a leg of time, at the head count, everyone
 * `aboard` -- whoever drove, then each rider -- each by their own rule, in
 * `each`, and `paid` all of it once every one of them is known.
 *
 * A leg for a site inside the free radius on the day (./radius) bills
 * nothing, and `free` is that radius; what it pays follows its rule.
 */
export async function valueLegs(
	r: Reader,
	legs: readonly ({
		id: string;
		serviceId: string | null;
		entityId: string | null;
		/** The site of the client it was driven for, which the free radius is measured to. */
		siteId: string | null;
		travelledOn: string;
		vehicleId?: string | null;
		vehicleOwnerId?: string | null;
		aboard?: readonly string[];
	} & LegQuantity)[]
): Promise<
	Map<
		string,
		ReturnType<typeof legWorth> & { free: string | null; paid: Decimal | null; each: PaidEach[] }
	>
> {
	if (!legs.length) return new Map();
	const [{ services, prices, rules, people }, places, radii, trips] = await Promise.all([
		loadCatalogue(r),
		moneyPlaces(),
		loadRadii(r),
		roundTrips(
			r,
			legs.map((l) => l.siteId)
		)
	]);
	const freedBy = freeing(radii, trips);
	const payee = (id: string | null) =>
		id === null ? null : { id, roleId: people.find((p) => p.id === id)?.roleId ?? null };
	return new Map(
		legs.map((l) => {
			const aboard = l.aboard ?? [];
			const free = freedBy(l, l.travelledOn);
			const priced = legWorth(l, l.travelledOn, services, prices, places, aboard.length);
			const w = { ...priced, billed: free ? Decimal.ZERO.round(places) : priced.billed, free };
			if (l.miles !== null) {
				const paid = legVehiclePay(
					l,
					w.billed,
					l.travelledOn,
					l.vehicleId ? { owner: payee(l.vehicleOwnerId ?? null) } : null,
					rules,
					places
				);
				return [l.id, { ...w, paid, each: [] }];
			}
			const each = aboard.map((id) => ({
				userId: id,
				paid: legTimePay(l, w.billed, l.travelledOn, payee(id), rules, places)
			}));
			const paid =
				each.length && each.every((e) => e.paid !== null) ? sum(each.map((e) => e.paid)) : null;
			return [l.id, { ...w, paid, each }];
		})
	);
}

/**
 * The tax on each of these invoices, split by the pieces each line kept -- or,
 * given a `state`, on the lines taxed there alone, as its return counts them.
 */
export async function taxOfInvoices(
	r: Reader,
	invoiceIds: readonly string[],
	state?: string
): Promise<Map<string, InvoiceTax>> {
	if (!invoiceIds.length) return new Map();
	const lines = await r
		.selectFrom('invoice_line')
		.select([
			'invoice_id as invoiceId',
			'amount',
			'taxable',
			'tax_rate_pct as taxRatePct',
			'tax_jurisdiction as jurisdiction',
			'tax_pieces as pieces'
		])
		.where('invoice_id', '=', (eb) => eb.fn.any(eb.val([...invoiceIds])))
		.$if(state !== undefined, (qb) => qb.where('tax_state', '=', state!))
		.execute();
	return invoiceTax(lines, TAX_ROUNDING, await moneyPlaces());
}
