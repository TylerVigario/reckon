/**
 * WHAT AN AGREEMENT CHARGES, period by period, as its terms say today
 * (#lib/agreement-periods), against what it has charged already: the plan
 * #lib/server/charges carries out, whenever an agreement is saved and as each
 * business day begins.
 *
 * A PERIOD IS CHARGED ON THE DAY IT BEGINS, in advance: the day its terms'
 * period begins, or the agreement does where it starts inside one. Every
 * period begun and not charged is charged, so an agreement entered with a past
 * start charges each period since, as a line of its own.
 *
 * A charge gone out is as it went (a_charge_gone_out_stays). Every other one --
 * on a draft, waiting on Unbilled, or given -- follows the agreement: its days
 * and what it charges are the terms' now, and one the terms no longer give is
 * taken away.
 *
 * WHAT A PERIOD CHARGES is the agreement's price, for a whole one. A part of
 * one charges the days it covers: one the agreement starts inside, one after
 * the billing day was moved, and the days an end moved later adds back after a
 * shortened charge went out. The period the agreement ends inside charges its
 * days too, or whole where the agreement says to charge the whole period
 * (final_period_proration). A charge gone out that ran past an end set since
 * gives the days after it back, by a credit note, where the agreement charges
 * the days it ran; one that charged the whole period gives nothing back.
 */
import { Decimal, Ratio } from './decimal.ts';
import { periodOn, ruled, type Terms } from './agreement-periods.ts';
import type { FinalPeriodProration } from './server/db/database.ts';

export type ChargeTerms = Terms & { price: string; proration: FinalPeriodProration };

/** A period charged, and where its charge is. */
export type ChargedRow = {
	id: string;
	periodStart: string;
	periodEnd: string;
	amount: string;
	given: boolean;
	/** Its charge's line, on a draft or gone out; null while it waits on Unbilled, or given. */
	line: { id: string; sent: boolean } | null;
};

/** Days, first and last, and what they charge. */
export type Span = { start: string; end: string; amount: string };

export type Plan = {
	/** Periods begun and not charged. */
	charge: Span[];
	/** Charges not gone out, brought to what the terms give them now. */
	change: (Span & { id: string })[];
	/** Charges not gone out that the terms no longer give. */
	drop: string[];
	/** A charge gone out past the agreement's end, and the days after it it gives back. */
	giveBack: { id: string; end: string; days: number; of: number } | null;
};

const day = (iso: string) => Temporal.PlainDate.from(iso);
const after = (iso: string) => day(iso).add({ days: 1 }).toString();
/** How many days from `from` through `to`, both counted. */
export const daysIn = (from: string, to: string) => day(from).until(day(to)).days + 1;

/** The day a period's charge is due: the day its terms' period begins, or the agreement does. */
export function dueOn(t: Terms, p: { start: string }): string {
	const begins = ruled(t, p.start).start;
	return begins < t.startsOn ? t.startsOn : begins;
}

/** What a period of the agreement's charges, as its terms say. */
export function chargeFor(t: ChargeTerms, p: { start: string; end: string }, places: number) {
	const whole = ruled(t, p.start);
	const final = t.endsOn !== null && p.end === t.endsOn && p.end < whole.end;
	const to = final && t.proration === 'none' ? whole.end : p.end;
	const of = daysIn(whole.start, whole.end);
	const had = daysIn(p.start, to);
	return had >= of
		? Decimal.from(t.price).toFixed(places)
		: Ratio.of(t.price).mul(had).div(of).round(places).toFixed(places);
}

/** The charges gone out, each as far as the agreement now runs where the days after are given back. */
function goneOut(t: ChargeTerms, rows: readonly ChargedRow[]) {
	let giveBack: Plan['giveBack'] = null;
	const fixed = rows
		.filter((r) => r.line?.sent)
		.map((r) => {
			const past =
				t.endsOn !== null && r.periodStart <= t.endsOn && t.endsOn < r.periodEnd && !r.given;
			if (!past || t.proration !== 'daily') return r;
			giveBack = {
				id: r.id,
				end: t.endsOn!,
				days: daysIn(after(t.endsOn!), r.periodEnd),
				of: daysIn(r.periodStart, r.periodEnd)
			};
			return { ...r, periodEnd: t.endsOn! };
		});
	return { fixed, giveBack: giveBack as Plan['giveBack'] };
}

/** Every period not gone out from the agreement's start through the last begun by `today`. */
function begun(t: ChargeTerms, fixed: readonly ChargedRow[], today: string, places: number) {
	const out: Span[] = [];
	for (
		let p = periodOn(t, fixed, t.startsOn);
		p !== null && dueOn(t, p) <= today;
		p = periodOn(t, fixed, after(p.end))
	)
		if (!p.charged) out.push({ start: p.start, end: p.end, amount: chargeFor(t, p, places) });
	return out;
}

/** How many days two runs of days share. */
const shared = (a: { periodStart: string; periodEnd: string }, b: Span) => {
	const from = a.periodStart > b.start ? a.periodStart : b.start;
	const to = a.periodEnd < b.end ? a.periodEnd : b.end;
	return from > to ? 0 : daysIn(from, to);
};

/**
 * What to do to an agreement's charges so they are what its terms say on
 * `today`: each charge not gone out is matched to the period starting when it
 * does, or failing that the one it shares the most days with.
 */
export function planCharges(
	t: ChargeTerms,
	rows: readonly ChargedRow[],
	today: string,
	places: number
): Plan {
	const { fixed, giveBack } = goneOut(t, rows);
	const spans = begun(t, fixed, today, places);
	const open = rows.filter((r) => !r.line?.sent);
	const free = new Set(open.map((r) => r.id));
	const matched = new Map<string, ChargedRow>();
	for (const s of spans) {
		const r = open.find((r) => free.has(r.id) && r.periodStart === s.start);
		if (r) {
			matched.set(s.start, r);
			free.delete(r.id);
		}
	}
	for (const s of spans) {
		if (matched.has(s.start)) continue;
		let best: ChargedRow | null = null;
		let most = 0;
		for (const r of open) {
			const n = free.has(r.id) ? shared(r, s) : 0;
			if (n > most) [best, most] = [r, n];
		}
		if (best) {
			matched.set(s.start, best);
			free.delete(best.id);
		}
	}
	const plan: Plan = { charge: [], change: [], drop: [], giveBack };
	for (const s of spans) {
		const r = matched.get(s.start);
		if (!r) {
			plan.charge.push(s);
			continue;
		}
		const amount = r.given ? Decimal.ZERO.toFixed(places) : s.amount;
		if (r.periodStart !== s.start || r.periodEnd !== s.end || !Decimal.from(r.amount).eq(amount))
			plan.change.push({ id: r.id, start: s.start, end: s.end, amount });
	}
	plan.drop = open.filter((r) => free.has(r.id)).map((r) => r.id);
	return plan;
}

/** The next period to be charged after `today`, and the day it is: null where the agreement has ended. */
export function nextCharge(
	t: ChargeTerms,
	rows: readonly ChargedRow[],
	today: string,
	places: number
): (Span & { on: string }) | null {
	const { fixed } = goneOut(t, rows);
	const charged = [...fixed, ...rows.filter((r) => !r.line?.sent)];
	for (
		let p = periodOn(t, charged, t.startsOn);
		p !== null;
		p = periodOn(t, charged, after(p.end))
	) {
		const on = dueOn(t, p);
		if (!p.charged && on > today)
			return { start: p.start, end: p.end, amount: chargeFor(t, p, places), on };
	}
	return null;
}
