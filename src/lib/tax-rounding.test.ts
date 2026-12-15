import { describe, expect, it } from 'vitest';
import { Ratio } from './decimal.ts';
import { roundTax, taxShares, type TaxRounding } from './tax-rounding.ts';

const invoice: TaxRounding = { scope: 'invoice', method: 'half_up' };
const line: TaxRounding = { scope: 'line', method: 'half_up' };
const taxOn = (amount: string, rate: string) => Ratio.of(amount).mul(rate).div(100);
const lines = (...xs: [string, string, string][]) =>
	xs.map(([key, amount, rate]) => ({ key, rate, amount, tax: taxOn(amount, rate) }));

describe('each line’s share of its invoice’s tax', () => {
	it('comes, rate by rate, to exactly the tax the invoice rounds to', () => {
		// Three lines of $0.10 at 7.25%: each is 0.725¢, together 2.175¢, which
		// the invoice rounds to 2¢ -- not the 3¢ three rounded lines would make.
		const ls = lines(['a', '0.10', '7.25'], ['b', '0.10', '7.25'], ['c', '0.10', '7.25']);
		const shares = taxShares(ls, invoice, 2);
		expect([...shares.values()].map(String)).toEqual(['0.01', '0.00', '0.01']);
		expect(roundTax(ls, invoice, 2)?.toString()).toBe('0.02');
	});

	it('is the line’s own tax, near enough, on every line', () => {
		const ls = lines(['a', '137.23', '8.25'], ['b', '19.99', '8.25'], ['c', '45.00', '8.25']);
		const shares = taxShares(ls, invoice, 2);
		expect(shares.get('a')?.toString()).toBe('11.32');
		expect(shares.get('b')?.toString()).toBe('1.65');
		expect(shares.get('c')?.toString()).toBe('3.71');
		expect(roundTax(ls, invoice, 2)?.toString()).toBe('16.68');
	});

	it('shares each rate apart, and a line at none has none', () => {
		const ls = lines(['a', '100.00', '7.25'], ['b', '100.00', '0'], ['c', '100.00', '9.5']);
		const shares = taxShares(ls, invoice, 2);
		expect(shares.get('a')?.toString()).toBe('7.25');
		expect(shares.get('b')?.toString()).toBe('0.00');
		expect(shares.get('c')?.toString()).toBe('9.50');
	});

	it('takes a discount’s share off, as the invoice’s tax does', () => {
		const ls = lines(['a', '100.00', '7.25'], ['d', '-10.00', '7.25']);
		const shares = taxShares(ls, invoice, 2);
		expect(shares.get('a')?.toString()).toBe('7.25');
		// 7.25 less 0.725 is 6.525, which rounds half up to 6.53.
		expect(shares.get('d')?.toString()).toBe('-0.72');
		expect(roundTax(ls, invoice, 2)?.toString()).toBe('6.53');
	});

	it('is each line’s own rounded tax where a rule rounds by line', () => {
		const ls = lines(['a', '0.10', '7.25'], ['b', '0.10', '7.25']);
		expect([...taxShares(ls, line, 2).values()].map(String)).toEqual(['0.01', '0.01']);
	});
});
