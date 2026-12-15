import { Decimal, Ratio } from '#lib/decimal.ts';

/** A dated price: every client's when entityId is null, or one client's. */
export type Price = {
	serviceId: string;
	entityId: string | null;
	rate: string;
	additionalRate: string;
	effectiveFrom: string;
};

/** How a service charges: what a quantity of it is, how finely, and at least what. */
export type ServiceTerms = {
	id: string;
	unit: 'hour' | 'mile' | 'each';
	billToNearestSeconds: number | null;
	minimumCharge: string | null;
};

/**
 * The price in force for a service, a client and a day: the client's own over
 * every client's, then the newest that has started. Null when none has.
 */
export function priceOn(
	prices: readonly Price[],
	serviceId: string,
	entityId: string | null,
	day: string
): Price | null {
	let best: Price | null = null;
	for (const p of prices) {
		if (p.serviceId !== serviceId || p.effectiveFrom > day) continue;
		if (p.entityId !== null && p.entityId !== entityId) continue;
		if (!best) best = p;
		else {
			const own = (p.entityId !== null ? 1 : 0) - (best.entityId !== null ? 1 : 0);
			if (own > 0 || (own === 0 && p.effectiveFrom > best.effectiveFrom)) best = p;
		}
	}
	return best;
}

/**
 * What the job costs an hour (or a mile, or each) with this many people on it:
 * the first person's rate and the additional rate for each one after, exactly.
 * A price, so it may be finer than the currency -- 0.725 a mile -- and is never
 * rounded: what it bills is (billedAmount). Null when there is no price.
 */
export function jobRate(price: Price | null, heads: number): Decimal | null {
	if (!price) return null;
	const extra = BigInt(Math.max(heads - 1, 0));
	return Decimal.from(price.rate).add(Decimal.from(price.additionalRate).mul(extra));
}

/**
 * What a quantity of a service bills at a rate: time rounded to the service's
 * increment, the total to the currency's `places`, and never below its minimum
 * charge. The quantity is in the service's own unit -- hours, miles or a count
 * -- and exact, so 25 minutes is 25/60 of an hour with nothing lost. Null when
 * there is no rate.
 */
export function billedAmount(
	service: ServiceTerms,
	rate: Decimal | null,
	quantity: Ratio,
	places: number
): Decimal | null {
	if (rate === null) return null;
	const amount = billedQuantity(service, quantity).mul(rate).round(places);
	const floor = Decimal.from(service.minimumCharge ?? '0');
	return Decimal.max(amount, floor).round(places);
}

/**
 * The quantity billed: time rounded to the service's increment, and then to
 * the ten-thousandth of an hour an invoice line keeps, so the line's quantity
 * times its rate is what it bills; anything else as it is.
 */
export function billedQuantity(service: ServiceTerms, quantity: Ratio): Ratio {
	if (service.unit !== 'hour') return quantity;
	const step = service.billToNearestSeconds === null ? null : BigInt(service.billToNearestSeconds);
	const stepped =
		step === null ? quantity : Ratio.of(quantity.mul(3600n).div(step).toBigInt() * step).div(3600n);
	return Ratio.of(stepped.round(4));
}

/**
 * What a line drawn from work says it bills: the quantity billed, which is a
 * mile's hundredths or an hour's ten-thousandths; the rate; and the amount,
 * which is what the work bills (billedAmount): the quantity times the rate, or
 * its minimum charge where that is more, which the line says.
 */
export function billedLine(
	service: ServiceTerms,
	rate: Decimal,
	quantity: Ratio,
	amount: Decimal,
	places: number
): { qty: string; unitPrice: string; amount: string; minimum: boolean } {
	const q = billedQuantity(service, quantity);
	return {
		qty: q.round(service.unit === 'mile' ? 2 : 4).toFixed(service.unit === 'mile' ? 2 : 4),
		unitPrice: rate.toString(),
		amount: amount.toFixed(places),
		minimum: amount.gt(q.mul(rate).round(places))
	};
}
