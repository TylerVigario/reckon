import { describe, expect, it } from 'vitest';
import {
	creditOn,
	creditTotals,
	parseCreditNote,
	taxBack,
	type Creditable
} from './credit-note-fields.ts';
import type { TaxRounding } from './tax-rounding.ts';

const rounding: TaxRounding = { scope: 'invoice', method: 'half_up' };
const A = '019b0000-0000-7000-8000-0000000000a1';
const B = '019b0000-0000-7000-8000-0000000000b2';
const C = '019b0000-0000-7000-8000-0000000000c3';
// $120 of labour at 8.25%, $45 of parts at 8.25%, and a $30 trip not taxed.
const lines: Creditable[] = [
	{ id: A, rate: '8.25', price_left: '120.00', tax_left: '9.90' },
	{ id: B, rate: '8.25', price_left: '45.00', tax_left: '3.71' },
	{ id: C, rate: '0', price_left: '30.00', tax_left: '0.00' }
];
const room = { price: '195.00', tax: '13.61' };
const parse = (
	rows: { invoice_line_id: string; amount: string }[],
	reason = 'Two hours too many'
) => parseCreditNote({ reason, lines: rows }, lines, room, rounding, 2);

describe('a credit note as it is written', () => {
	it('gives back a line whole, with what is left of its share of tax', () => {
		const { value, errors } = parse([{ invoice_line_id: B, amount: '45' }]);
		expect(errors).toEqual({});
		expect(value).toEqual({
			reason: 'Two hours too many',
			credits: [{ invoice_line_id: B, amount: '45.00', tax: '3.71' }]
		});
	});

	it('gives back part of a line, with that part of its tax', () => {
		const { value } = parse([{ invoice_line_id: A, amount: '30' }]);
		expect(value?.credits).toEqual([{ invoice_line_id: A, amount: '30.00', tax: '2.48' }]);
	});

	it('gives back no tax on a line that was not taxed', () => {
		const { value } = parse([{ invoice_line_id: C, amount: '30.00' }]);
		expect(value?.credits).toEqual([{ invoice_line_id: C, amount: '30.00', tax: '0.00' }]);
	});

	it('passes over a row left empty or at nothing', () => {
		const { value } = parse([
			{ invoice_line_id: A, amount: '' },
			{ invoice_line_id: B, amount: '0' },
			{ invoice_line_id: C, amount: '10' }
		]);
		expect(value?.credits.map((c) => c.invoice_line_id)).toEqual([C]);
	});

	it('gives back every line whole for no more tax than was charged', () => {
		const { value } = parse([
			{ invoice_line_id: A, amount: '120' },
			{ invoice_line_id: B, amount: '45' },
			{ invoice_line_id: C, amount: '30' }
		]);
		expect(creditTotals(value!.credits, 2)).toEqual({
			price: '195.00',
			tax: '13.61',
			total: '208.61'
		});
	});

	it('wants a reason, and something to give back', () => {
		expect(parse([{ invoice_line_id: A, amount: '10' }], '  ').errors.reason).toBe(
			'Why it is given.'
		);
		expect(parse([{ invoice_line_id: A, amount: '' }]).errors.credited).toBe(
			'Something to give back, on a line.'
		);
	});

	it('gives back no more of a line than is left of it', () => {
		const { value, errors } = parse([{ invoice_line_id: A, amount: '120.01' }]);
		expect(value).toBeNull();
		expect(errors[creditOn(A)]).toBe('More than is left of it.');
	});

	it('refuses an amount that is not money, or a line twice', () => {
		expect(parse([{ invoice_line_id: A, amount: 'ten' }]).errors[creditOn(A)]).toBeDefined();
		expect(parse([{ invoice_line_id: A, amount: '-5' }]).errors[creditOn(A)]).toBeDefined();
		expect(
			parse([
				{ invoice_line_id: A, amount: '5' },
				{ invoice_line_id: A, amount: '5' }
			]).errors[creditOn(A)]
		).toBe('Each line once.');
	});

	it('refuses a line the invoice no longer has to give back', () => {
		const gone = '019b0000-0000-7000-8000-0000000000d4';
		expect(parse([{ invoice_line_id: gone, amount: '5' }]).errors.credited).toMatch(
			/no longer there/
		);
	});

	it('gives back, together, no more than the invoice has left', () => {
		const { errors } = parseCreditNote(
			{ reason: 'Overbilled', lines: [{ invoice_line_id: A, amount: '120' }] },
			lines,
			{ price: '100.00', tax: '13.61' },
			rounding,
			2
		);
		expect(errors.credited).toBe('Together, more than the invoice has left.');
	});

	it('expects its lines as a list of a line and an amount each', () => {
		expect(
			parseCreditNote({ reason: 'x', lines: 'all' }, lines, room, rounding, 2).errors.credited
		).toBe('Expected the lines it gives back.');
		expect(
			parseCreditNote({ reason: 'x', lines: [{ invoice_line_id: A }] }, lines, room, rounding, 2)
				.errors.credited
		).toBe('Expected a line and an amount for each.');
	});
});

describe('the tax given back with part of a line', () => {
	it('is never more than is left of its share', () => {
		// A share of 0.01 on a line of 0.10: half the price gives back half a
		// cent, which rounds up, and the rest gives back what is left.
		const tiny: Creditable = { id: A, rate: '7.25', price_left: '0.10', tax_left: '0.01' };
		expect(
			taxBack([{ line: tiny, amount: '0.05' }], rounding, 2)
				.get(A)
				?.toString()
		).toBe('0.01');
		const rest: Creditable = { id: A, rate: '7.25', price_left: '0.05', tax_left: '0.00' };
		expect(
			taxBack([{ line: rest, amount: '0.05' }], rounding, 2)
				.get(A)
				?.toString()
		).toBe('0.00');
	});
});
