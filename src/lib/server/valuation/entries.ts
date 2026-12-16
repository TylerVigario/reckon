/**
 * What a time entry is worth: which retainer covers it and how much, what it
 * bills, what each person on it is paid, and what it earned.
 *
 * Pure functions over rows already loaded -- load.ts does the loading. Every
 * figure is rounded to its currency's places (#lib/currency) once, where it is
 * a figure, and not on the way.
 */
import { Decimal, Ratio } from '#lib/decimal.ts';
import { periodsThrough, type Terms } from '#lib/agreement-periods.ts';
import { billedAmount, jobRate, priceOn, type Price, type ServiceTerms } from './pricing.ts';
import { coveredPay, ruleOn, timePay, type Payee, type PayRule } from './pay.ts';

export type Entry = {
	id: string;
	entityId: string | null;
	siteId: string | null;
	serviceId: string;
	workedOn: string;
	/** How long it took, in seconds. */
	seconds: number;
	billable: boolean;
	crew: 'one' | 'team';
	workedBy: string | null;
	/** Who a team entry names as its crew (0023); empty on one person's. */
	crewIds: readonly string[];
	createdAt: Date;
};

export type Agreement = Terms & {
	id: string;
	entityId: string;
	siteId: string | null;
	services: {
		serviceId: string;
		/** What the service is charged by, which is what a cap of it counts. */
		unit: ServiceTerms['unit'];
		allotment: 'capped' | 'unlimited';
		/** Hours, or how many of a service charged each. */
		included: string | null;
		overage: 'bill' | 'no_charge' | 'deny' | null;
		/** How many periods after its own what a capped period leaves unused can be drawn in; null, it lapses. */
		carriesFor: number | null;
		/** Whether a period draws on what it carried in before its own; null where nothing carries. */
		carriedFirst: boolean | null;
	}[];
	periods: { id: string; periodStart: string; periodEnd: string; amount: string; given: boolean }[];
};

export type Person = Payee & { active: boolean };

export type Coverage = {
	agreementId: string | null;
	periodId: string | null;
	periodCharge: Decimal | null;
	overage: Agreement['services'][number]['overage'];
	/** Seconds a retainer covered. Null when the pool cannot be drawn yet: capped, and its period not charged. */
	coveredSeconds: number | null;
};

const NONE: Coverage = {
	agreementId: null,
	periodId: null,
	periodCharge: null,
	overage: null,
	coveredSeconds: 0
};

/**
 * The agreement an entry falls under, if any: one of its client's that names
 * its service and is running on the day -- a site's own before the client's,
 * then the latest to start. Billable or not: the retainer meter counts every
 * hour against its agreement, though only billable work is covered.
 */
export function agreementFor(
	e: Pick<Entry, 'entityId' | 'siteId' | 'serviceId' | 'workedOn'>,
	agreements: readonly Agreement[]
) {
	if (e.entityId === null) return null;
	let best: { a: Agreement; s: Agreement['services'][number] } | null = null;
	for (const a of agreements) {
		if (a.entityId !== e.entityId) continue;
		if (a.siteId !== null && a.siteId !== e.siteId) continue;
		if (a.startsOn > e.workedOn || (a.endsOn !== null && a.endsOn < e.workedOn)) continue;
		const s = a.services.find((x) => x.serviceId === e.serviceId);
		if (!s) continue;
		if (
			!best ||
			(a.siteId !== null && best.a.siteId === null) ||
			((a.siteId !== null) === (best.a.siteId !== null) && a.startsOn > best.a.startsOn)
		)
			best = { a, s };
	}
	return best;
}

/** The order a pool is drawn in: the order the work was done, then entered. */
const inOrderWorked = (x: Entry, y: Entry) =>
	x.workedOn.localeCompare(y.workedOn) ||
	x.createdAt.getTime() - y.createdAt.getTime() ||
	(x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

/**
 * How much of each entry a retainer covers, and what each capped pool that
 * carries over had carried into the period `on` falls in, by
 * `${agreement}:${service}`, in the pool's own count.
 *
 * A capped pool is drawn in the order the work was done, within a charged
 * period, so `entries` must hold every entry of every period any of them falls
 * in -- and, for a pool that carries over, of every period before it --
 * load.ts makes sure of it.
 *
 * A pool is counted as its service is charged. Hours of one charged by time,
 * in seconds: an entry takes what is left, and what it could not is billed.
 * How many of one charged each, whose flat charge an hour of says nothing of:
 * an entry is one, covered whole while one is left and billed whole once none
 * is.
 *
 * What a charged period leaves unused lapses as it ends, or, where its service
 * carries over, can be drawn in the `carriesFor` periods after it -- counted
 * charged or not -- before or after the period's own as `carriedFirst` says,
 * the oldest first. A period not charged draws nothing and leaves nothing: its
 * pool cannot be drawn until it is. Nothing carried outlives the agreement,
 * since it has no periods after its end to be drawn in.
 */
function draw(entries: readonly Entry[], agreements: readonly Agreement[], on: string | null) {
	const covered = new Map<string, Coverage>();
	type Drawn = { e: Entry; c: Coverage };
	// Each capped pool's billable entries, by the charged period they fall in.
	const drawing = new Map<string, Map<string, Drawn[]>>();

	for (const e of entries) {
		const hit = e.billable ? agreementFor(e, agreements) : null;
		if (!hit) {
			covered.set(e.id, NONE);
			continue;
		}
		const period = hit.a.periods.find(
			(p) => p.periodStart <= e.workedOn && e.workedOn <= p.periodEnd
		);
		const c: Coverage = {
			agreementId: hit.a.id,
			periodId: period?.id ?? null,
			periodCharge: period ? Decimal.from(period.amount) : null,
			overage: hit.s.overage,
			coveredSeconds: null
		};
		covered.set(e.id, c);
		if (hit.s.allotment === 'unlimited') c.coveredSeconds = e.seconds;
		else if (period) {
			const pool = `${hit.a.id}:${e.serviceId}`;
			const byPeriod = drawing.get(pool) ?? new Map<string, Drawn[]>();
			byPeriod.set(period.id, [...(byPeriod.get(period.id) ?? []), { e, c }]);
			drawing.set(pool, byPeriod);
		}
	}

	const carried = new Map<string, number>();
	const latest = entries.reduce((d, e) => (e.workedOn > d ? e.workedOn : d), on ?? '');
	for (const a of agreements)
		for (const s of a.services) {
			if (s.allotment !== 'capped') continue;
			const pool = `${a.id}:${s.serviceId}`;
			const byPeriod = drawing.get(pool);
			const life = s.carriesFor ?? 0;
			if (!byPeriod && (life === 0 || on === null)) continue;
			const included = Decimal.from(s.included ?? '0');
			const own = Number((s.unit === 'each' ? included : included.mul(3600)).toBigInt());
			// Only a pool that carries over needs the periods not charged: they count
			// towards the life of what it carries.
			const periods =
				life > 0
					? periodsThrough(a, a.periods, latest)
					: a.periods.map((p) => ({ start: p.periodStart, end: p.periodEnd, charged: p }));
			let lots: { from: number; left: number }[] = [];
			periods.forEach((p, i) => {
				lots = lots.filter((l) => l.left > 0 && l.from + life >= i);
				if (life > 0 && on !== null && p.start <= on && on <= p.end)
					carried.set(
						pool,
						lots.reduce((n, l) => n + l.left, 0)
					);
				if (!p.charged) return;
				const mine = { from: i, left: own };
				const order = s.carriedFirst ? [...lots, mine] : [mine, ...lots];
				const drawn = [...(byPeriod?.get(p.charged.id) ?? [])].sort((x, y) =>
					inOrderWorked(x.e, y.e)
				);
				for (const { e, c } of drawn) {
					if (s.unit === 'each') {
						const from = order.find((x) => x.left >= 1);
						if (from) from.left -= 1;
						c.coveredSeconds = from ? e.seconds : 0;
					} else {
						let need = e.seconds;
						for (const x of order) {
							const took = Math.min(need, x.left);
							x.left -= took;
							need -= took;
						}
						c.coveredSeconds = e.seconds - need;
					}
				}
				if (life > 0) lots.push(mine);
			});
		}
	return { covered, carried };
}

/** How much of each entry a retainer covers (draw). */
export function coverage(
	entries: readonly Entry[],
	agreements: readonly Agreement[]
): Map<string, Coverage> {
	return draw(entries, agreements, null).covered;
}

/**
 * What each capped pool that carries over had carried into the period `on`
 * falls in, by `${agreement}:${service}`: seconds, or how many of a service
 * charged each. `entries` must hold every billable entry of every period
 * before it (draw).
 */
export function carriedInto(
	entries: readonly Entry[],
	agreements: readonly Agreement[],
	on: string
): Map<string, number> {
	return draw(entries, agreements, on).carried;
}

export type Context = {
	services: ReadonlyMap<string, ServiceTerms>;
	prices: readonly Price[];
	rules: readonly PayRule[];
	people: readonly Person[];
	agreements: readonly Agreement[];
	/** How many places the business's currency has: 2 for dollars, 0 for yen. */
	places: number;
};

/** What pay not known waits on: a rule that reaches them, or a retainer's period charged. */
export type PayWaitsOn = 'rule' | 'charge';

export type PersonPay = {
	userId: string;
	coveredSeconds: number | null;
	timePaid: Decimal | null;
	coveredPaid: Decimal | null;
	paid: Decimal | null;
	/**
	 * What `paid` waits on where it is not known: a rule that reaches them, or
	 * the charge of the retainer's period their rule takes a share of. A rule
	 * missing is said first, since charging the period would not make it known.
	 */
	waitsOn: PayWaitsOn | null;
	/** The rules that set it, where one reached them: what a payment says it was paid by. */
	timeRule: PayRule | null;
	coveredRule: PayRule | null;
};

export type Worth = {
	entryId: string;
	heads: number;
	/** The job's rate with this many people on it. */
	rate: Decimal | null;
	coveredSeconds: number | null;
	billedSeconds: number | null;
	/**
	 * What the uncovered seconds bill -- for work not billable, what they would
	 * have: what time given away is worth. Null when unknown: no price, or a pool
	 * not yet drawable.
	 */
	billed: Decimal | null;
	/** The covered seconds' part of the retainer's charge, for everyone on the entry. */
	coveredShare: Decimal | null;
	/**
	 * What the work brought in: billed plus the covered share, and nothing at all
	 * for work not billable, which is charged to nobody.
	 */
	earned: Decimal | null;
	/** Everyone's pay added up, leaving out anyone whose pay is not known. Null when nobody's is. */
	paid: Decimal | null;
	people: PersonPay[];
	coverage: Coverage;
};

/**
 * The team: everyone active who holds a role. What a team timer ticks unless it
 * is changed, and what a team entry is taken as where it names nobody -- one
 * a phone queued before entries named their crew.
 */
export const team = (people: readonly Person[]) =>
	people.filter((p) => p.active && p.roleId !== null);

/** What each entry is worth. `entries` must include every entry the coverage depends on. */
export function worth(entries: readonly Entry[], ctx: Context): Map<string, Worth> {
	const covered = coverage(entries, ctx.agreements);
	const everyone = team(ctx.people);
	// A team entry is priced at the crew it names and pays each of them.
	const crewOf = (e: Entry) =>
		e.crewIds.length ? ctx.people.filter((p) => e.crewIds.includes(p.id)) : everyone;
	const headsOf = (e: Entry) => (e.crew === 'team' ? crewOf(e).length : 1);

	// Each period's covered person-seconds, which its charge is divided by.
	const personSeconds = new Map<string, bigint>();
	for (const e of entries) {
		const c = covered.get(e.id)!;
		if (c.periodId === null || !c.coveredSeconds) continue;
		personSeconds.set(
			c.periodId,
			(personSeconds.get(c.periodId) ?? 0n) + BigInt(c.coveredSeconds * headsOf(e))
		);
	}

	const { places } = ctx;
	const zero = Decimal.ZERO.round(places);
	const out = new Map<string, Worth>();
	for (const e of entries) {
		const c = covered.get(e.id)!;
		const heads = headsOf(e);
		const service = ctx.services.get(e.serviceId);
		const rate = jobRate(priceOn(ctx.prices, e.serviceId, e.entityId, e.workedOn), heads);
		const billedSeconds = c.coveredSeconds === null ? null : e.seconds - c.coveredSeconds;

		let billed: Decimal | null;
		if (billedSeconds === null || !service) billed = null;
		else if (billedSeconds === 0) billed = zero;
		else if (c.agreementId !== null && c.overage === 'no_charge') billed = zero;
		else
			billed = billedAmount(
				service,
				rate,
				service.unit === 'each' ? Ratio.of(1) : Ratio.of(billedSeconds).div(3600),
				places
			);

		const pm = c.periodId !== null ? personSeconds.get(c.periodId) : undefined;
		const shareEach: Ratio | null =
			c.coveredSeconds && c.coveredSeconds > 0 && c.periodCharge && pm
				? Ratio.of(c.periodCharge).mul(c.coveredSeconds).div(pm)
				: null;

		const payees = e.crew === 'team' ? crewOf(e) : ctx.people.filter((p) => p.id === e.workedBy);
		// A capped pool whose period is not charged cannot be drawn: how much of
		// the entry it covers, and how much is billed, is not known, and nor is
		// what either pays -- not nothing.
		const undrawn = c.coveredSeconds === null;
		const people: PersonPay[] = payees.map((p) => {
			const billedTime = billedSeconds !== null && billedSeconds > 0;
			const covered = !!c.coveredSeconds && c.coveredSeconds > 0;
			const timeRule =
				billedTime || undrawn
					? ruleOn(ctx.rules, e.serviceId, p, e.entityId, 'time', e.workedOn)
					: null;
			const coveredRule =
				covered || undrawn
					? ruleOn(ctx.rules, e.serviceId, p, e.entityId, 'covered_time', e.workedOn)
					: null;
			const timePaid = undrawn
				? null
				: billedTime
					? timePay(timeRule, billedSeconds, billed, places)
					: zero;
			const coveredPaid = undrawn
				? null
				: covered
					? coveredPay(coveredRule, shareEach, places)
					: zero;
			return {
				userId: p.id,
				coveredSeconds: c.coveredSeconds,
				timePaid,
				coveredPaid,
				paid: timePaid && coveredPaid ? timePaid.add(coveredPaid) : null,
				// Undrawn, the charge decides which rule pays it -- unless none would.
				waitsOn: undrawn
					? timeRule || coveredRule
						? 'charge'
						: 'rule'
					: timePaid === null || (coveredPaid === null && coveredRule === null)
						? 'rule'
						: coveredPaid === null
							? 'charge'
							: null,
				// What set it, so what a payment says it was paid by: nothing, undrawn.
				timeRule: undrawn ? null : timeRule,
				coveredRule: undrawn ? null : coveredRule
			};
		});
		const known = people.filter((p) => p.paid !== null);
		const paid = known.length ? known.reduce((n, p) => n.add(p.paid!), zero) : null;

		const coveredShare = shareEach ? shareEach.mul(heads).round(places) : null;
		let earned: Decimal | null = null;
		if (!e.billable) earned = zero;
		else if (billed !== null) {
			if (!c.coveredSeconds || c.coveredSeconds <= 0) earned = billed;
			else if (shareEach) earned = shareEach.mul(heads).add(billed).round(places);
		}

		out.set(e.id, {
			entryId: e.id,
			heads,
			rate,
			coveredSeconds: c.coveredSeconds,
			billedSeconds,
			billed,
			coveredShare,
			earned,
			paid,
			people,
			coverage: c
		});
	}
	return out;
}
