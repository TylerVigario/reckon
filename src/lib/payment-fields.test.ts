import { describe, expect, it } from 'vitest';
import {
	PAID_BY,
	parsePayment,
	parsePlacements,
	paymentSaid,
	placedOn,
	spread
} from './payment-fields.ts';

const today = '2026-12-11';
const A = '019b0000-0000-7000-8000-0000000000a1';
const B = '019b0000-0000-7000-8000-0000000000b2';
const C = '019b0000-0000-7000-8000-0000000000c3';
const owed = new Map([
	[A, '247.24'],
	[B, '100.00']
]);

describe('a client’s payment as it is entered', () => {
	it('takes the day, the amount, how, its reference and a note', () => {
		const { value, errors } = parsePayment(
			{
				received_on: '2026-12-06',
				gross: '500.00',
				method: 'cheque',
				reference: ' 1042 ',
				note: 'For November'
			},
			today
		);
		expect(errors).toEqual({});
		expect(value).toEqual({
			received_on: '2026-12-06',
			gross: '500.00',
			method: 'cheque',
			reference: '1042',
			note: 'For November'
		});
	});

	it('leaves the reference and note out where neither is said', () => {
		const { value } = parsePayment(
			{ received_on: today, gross: '20', method: 'cash', reference: '', note: '  ' },
			today
		);
		expect(value).toMatchObject({ reference: null, note: null });
	});

	it('needs the day, an amount of something, and how', () => {
		const { value, errors } = parsePayment({ gross: '0' }, today);
		expect(value).toBeNull();
		expect(Object.keys(errors).sort()).toEqual(['gross', 'method', 'received_on']);
		expect(errors.gross).toBe('More than nothing.');
	});

	it('refuses a day after today, and a way nobody pays', () => {
		const { errors } = parsePayment(
			{ received_on: '2026-12-12', gross: '5', method: 'barter' },
			today
		);
		expect(errors.received_on).toBe('It cannot have come in after today.');
		expect(errors.method).toMatch(/^Must be one of/);
	});

	it('offers every way of paying but not recording none', () => {
		expect(PAID_BY.map((p) => p.value)).toEqual(['cheque', 'card', 'transfer', 'cash', 'other']);
	});

	it('is called by how it came, and its reference', () => {
		expect(paymentSaid('cheque', '1042')).toBe('Cheque 1042');
		expect(paymentSaid('cash', null)).toBe('Cash');
		expect(paymentSaid('other', 'Venmo 88')).toBe('Payment Venmo 88');
	});
});

describe('where a payment is placed', () => {
	it('takes a part on each invoice owed, and leaves an empty row out', () => {
		const { value, errors } = parsePlacements(
			[
				{ invoice_id: A, amount: '247.24' },
				{ invoice_id: B, amount: '' }
			],
			'500.00',
			owed
		);
		expect(errors).toEqual({});
		expect(value).toEqual([{ invoice_id: A, amount: '247.24' }]);
	});

	it('places nothing at all, leaving all of it as credit', () => {
		expect(parsePlacements([], '500', owed)).toEqual({ value: [], errors: {} });
	});

	it('refuses more on an invoice than it owes, beside that invoice', () => {
		const { value, errors } = parsePlacements([{ invoice_id: B, amount: '100.01' }], '500', owed);
		expect(value).toBeNull();
		expect(errors).toEqual({ [placedOn(B)]: 'More than it owes.' });
	});

	it('refuses more in all than there is to place', () => {
		const { errors } = parsePlacements(
			[
				{ invoice_id: A, amount: '247.24' },
				{ invoice_id: B, amount: '100' }
			],
			'300',
			owed
		);
		expect(errors).toEqual({ placed: 'Together, more than there is to place.' });
	});

	it('refuses an invoice no longer owed, and one named twice', () => {
		expect(parsePlacements([{ invoice_id: C, amount: '5' }], '500', owed).errors.placed).toMatch(
			/no longer owed/
		);
		expect(
			parsePlacements(
				[
					{ invoice_id: A, amount: '5' },
					{ invoice_id: A, amount: '6' }
				],
				'500',
				owed
			).errors
		).toEqual({ [placedOn(A)]: 'Each invoice once.' });
	});

	it('refuses a part that is not money, and anything not shaped as parts', () => {
		expect(parsePlacements([{ invoice_id: A, amount: '-5' }], '500', owed).errors).toEqual({
			[placedOn(A)]: 'Must be a number, and not negative.'
		});
		expect(parsePlacements({ [A]: '5' }, '500', owed).errors).toEqual({
			placed: 'Expected the invoices it is placed on.'
		});
		expect(parsePlacements([{ invoice_id: 'x', amount: '5' }], '500', owed).errors).toEqual({
			placed: 'Expected an invoice and an amount for each.'
		});
	});
});

describe('an amount spread over invoices', () => {
	const invoices = [
		{ id: A, owed: '247.24' },
		{ id: B, owed: '100.00' }
	];

	it('pays off each in turn, the first first', () => {
		const { placed, left } = spread('300', invoices);
		expect([...placed]).toEqual([
			[A, '247.24'],
			[B, '52.76']
		]);
		expect(left).toBe('0.00');
	});

	it('leaves what is more than they owe', () => {
		const { placed, left } = spread('500', invoices);
		expect([...placed.values()]).toEqual(['247.24', '100.00']);
		expect(left).toBe('152.76');
	});

	it('places nothing of nothing', () => {
		expect(spread('0', invoices).placed.size).toBe(0);
	});
});
