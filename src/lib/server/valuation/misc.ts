import { Decimal, Ratio } from '#lib/decimal.ts';
import { unitCost, type Costing, type Shelf } from '#lib/stock-draw.ts';
import { billedAmount, jobRate, priceOn, type Price, type ServiceTerms } from './pricing.ts';
import { ruleOn, timePay, vehiclePay, type Payee, type PayRule } from './pay.ts';

/** Seconds as hours to the hundredth: 4500 is "1.25". */
export const hoursOf = (seconds: number) => Ratio.of(seconds).div(3600).round(2).toFixed(2);

/** A trip leg bills one quantity: its share of a drive's miles, or of its time in seconds. */
export type LegQuantity = { miles: string | null; seconds?: number | null };

/**
 * What one trip leg bills: its rate for its service on the day, times its
 * miles, or its hours -- rounded to the service's increment, as time is -- to
 * the currency's `places` (#lib/currency). A leg of time bills at the head
 * count, everyone `aboard` the vehicle: the rate for the first person and the
 * additional rate for each after, as a team's hour does. A leg of miles is the
 * vehicle's, and bills at one person's rate however many were in it.
 */
export function legWorth(
	leg: { serviceId: string | null; entityId: string | null } & LegQuantity,
	travelledOn: string,
	services: ReadonlyMap<string, ServiceTerms>,
	prices: readonly Price[],
	places: number,
	aboard = 1
): { rate: Decimal | null; billed: Decimal | null } {
	const service = leg.serviceId ? services.get(leg.serviceId) : undefined;
	if (!service || !leg.serviceId) return { rate: null, billed: null };
	const heads = leg.miles !== null ? 1 : Math.max(aboard, 1);
	const rate = jobRate(priceOn(prices, leg.serviceId, leg.entityId, travelledOn), heads);
	const quantity = leg.miles !== null ? Ratio.of(leg.miles) : Ratio.of(leg.seconds ?? 0).div(3600);
	return { rate, billed: billedAmount(service, rate, quantity, places) };
}

/**
 * What one trip leg pays for the vehicle it was driven in (0024): its owner's
 * vehicle rule for the leg's service and client on the day, of what the leg
 * billed. A leg nobody caused bills nothing and so pays nothing, whatever it
 * was driven in, and nor does the business's own vehicle, whoever drove it.
 * Null where the trip does not say what it was driven in, or no rule reaches
 * the owner, or the leg's own worth is not known.
 */
export function legVehiclePay(
	leg: { serviceId: string | null; entityId: string | null } & LegQuantity,
	billed: Decimal | null,
	travelledOn: string,
	vehicle: { owner: Payee | null } | null,
	rules: readonly PayRule[],
	places: number
): Decimal | null {
	const nothing = Decimal.ZERO.round(places);
	// A leg of time pays everyone in the vehicle (legTimePay), not the vehicle.
	if (leg.miles === null || !leg.entityId) return nothing;
	if (!vehicle) return null;
	if (!vehicle.owner) return nothing;
	if (!leg.serviceId) return null;
	const rule = ruleOn(rules, leg.serviceId, vehicle.owner, leg.entityId, 'vehicle', travelledOn);
	return vehiclePay(rule, billed, places);
}

/**
 * What a material sells for and what one more of it costs, as the business
 * costs its stock (#lib/stock-draw): the average of what is on the shelf, so
 * two spools bought at different prices are one price to sell from; or the
 * oldest lot's. The price is the one listed on or before today where there is
 * one, and otherwise that cost before tax plus markup. Both are prices for one
 * of something, so to four places, finer than the currency where they need to
 * be: $0.31 a foot at 20% sells at $0.372. Null with nothing left.
 */
export function materialWorth(
	shelf: Shelf,
	costing: Costing,
	markupPct: string,
	listed: string | null
) {
	const onHand = shelf.lots.reduce((n, l) => n.add(l.qtyRemaining), Decimal.ZERO);
	const cost = unitCost(shelf, costing);
	return {
		onHand,
		exTax: cost?.exTax ?? null,
		taxPaid: cost?.taxPaid ?? null,
		price:
			listed !== null
				? Decimal.from(listed)
				: cost
					? Ratio.of(cost.exTax).mul(Ratio.of(markupPct).div(100).add(1)).round(4)
					: null
	};
}

/**
 * What one person in the vehicle -- whoever drove it, or someone riding beside
 * them -- is paid for one leg of a trip's time: their own time rule for Drive
 * time, for the leg's client, on the day -- by the hour, to the second, a share
 * of what the leg billed, a sum, or nothing -- to the currency's `places`, as
 * each of a team is paid for its hour. A leg of a drive nobody caused bills
 * nothing and still pays: time on the road is time worked. Null where no rule
 * reaches them, and for a leg of miles, which pays the vehicle instead.
 */
export function legTimePay(
	leg: { serviceId: string | null; entityId: string | null } & LegQuantity,
	billed: Decimal | null,
	travelledOn: string,
	person: Payee | null,
	rules: readonly PayRule[],
	places: number
): Decimal | null {
	if (leg.miles !== null || !leg.serviceId || !person) return null;
	const rule = ruleOn(rules, leg.serviceId, person, leg.entityId, 'time', travelledOn);
	return timePay(rule, leg.seconds ?? 0, billed, places);
}
