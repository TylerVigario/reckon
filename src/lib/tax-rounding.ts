import { Decimal, Ratio } from './decimal.ts';

/**
 * How a tax is rounded, and the rounding itself, where the browser can reach
 * them: a draft opened on a phone works out its tax with lines the server has
 * not seen yet, by the same rule the server does. What each rule rounds by is
 * the server's (#lib/server/tax-rules).
 */
export type TaxRounding = {
	scope: 'invoice' | 'line';
	method: 'half_up' | 'down' | 'up';
};

/**
 * The tax on a set of one invoice's lines, rounded by `rounding` to `places`:
 * each line's exact tax, with its rate. The TypeScript twin of taxes (#lib/server/tax-rules).
 */
export function roundTax(
	lines: readonly { rate: string; tax: Ratio }[],
	rounding: TaxRounding,
	places: number
): Decimal | null {
	if (lines.length === 0) return null;
	if (rounding.scope === 'line')
		return lines
			.map((l) => l.tax.round(places, rounding.method))
			.reduce((a, b) => a.add(b).round(places));
	// By the rate itself, as the column holds it, so "7.25" and "7.2500" are one.
	const byRate = new Map<string, Ratio>();
	for (const l of lines) {
		const rate = Decimal.from(l.rate).round(4).toString();
		const had = byRate.get(rate);
		byRate.set(rate, had ? had.add(l.tax) : l.tax);
	}
	return [...byRate.values()]
		.map((t) => t.round(places, rounding.method))
		.reduce((a, b) => a.add(b).round(places));
}

/**
 * Each line's share of its invoice's tax, by `rounding`, to `places`: what
 * giving the whole of a line back gives back of the tax. With the scope 'line',
 * the line's own tax, rounded. With 'invoice', each rate's tax is shared among
 * its lines in the order given -- the invoice's order -- each taking what the
 * running total rounds to, less what the lines before it took: so a rate's
 * shares come to exactly the tax roundTax gives it, and each is within the last
 * place of the line's exact tax.
 */
export function taxShares<K>(
	lines: readonly { key: K; rate: string; tax: Ratio }[],
	rounding: TaxRounding,
	places: number
): Map<K, Decimal> {
	const shares = new Map<K, Decimal>();
	if (rounding.scope === 'line') {
		for (const l of lines) shares.set(l.key, l.tax.round(places, rounding.method));
		return shares;
	}
	const running = new Map<string, { exact: Ratio; taken: Decimal }>();
	for (const l of lines) {
		const rate = Decimal.from(l.rate).round(4).toString();
		const was = running.get(rate) ?? { exact: Ratio.of(0), taken: Decimal.ZERO };
		const exact = was.exact.add(l.tax);
		const taken = exact.round(places, rounding.method);
		shares.set(l.key, taken.sub(was.taken));
		running.set(rate, { exact, taken });
	}
	return shares;
}
