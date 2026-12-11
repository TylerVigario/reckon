/**
 * A CLIENT'S PAYMENT, as a person enters it by hand from the cheque, the cash
 * or the bank's statement (#lib/server/client-payments): the day it came in,
 * how much, how it was paid, its cheque number or the bank's reference, and a
 * note -- and where it is placed: a part on each of the client's sent invoices
 * that are owed, none for more than it owes, and together no more than came
 * in. What is not placed is the client's credit, placed on a later invoice the
 * same way.
 *
 * The page and its endpoint both import this, so the page answers as a person
 * types and the endpoint checks again.
 *
 * ONLY THESE KEYS CAN BE WRITTEN. A field named in a request is looked up here
 * and nowhere else.
 */
import { PAYS_BY } from './client-fields.ts';
import { Decimal, sum } from './decimal.ts';
import {
	cap,
	isoDate,
	money,
	no,
	oneOf,
	optional,
	parseAll,
	required,
	UUID
} from './field-rules.ts';
import type { Parse } from './field-rules.ts';
import type { PaymentMethod } from './server/db/database.ts';

/** How a payment came, each as a client's usual way is said (#lib/client-fields). */
export const PAID_BY = PAYS_BY.filter((p) => p.value !== '');

/** A payment called by how it came: "Cheque 1042", "Cash". */
const NOUN: Record<string, string> = {
	cheque: 'Cheque',
	card: 'Card',
	transfer: 'Transfer',
	cash: 'Cash',
	other: 'Payment'
};
export const paymentSaid = (method: string, reference: string | null) =>
	[NOUN[method] ?? 'Payment', reference].filter(Boolean).join(' ');

/** Money, and more than nothing. */
const someMoney: Parse = (v) => {
	const parsed = money(v);
	if (!parsed.ok) return parsed;
	return Decimal.from(v).gt('0') ? parsed : no('More than nothing.');
};

export const PAYMENT_FIELDS = {
	received_on: required('The day it came in.', isoDate),
	gross: required('How much came in.', someMoney),
	method: required('How it was paid.', oneOf(PAID_BY.map((p) => p.value))),
	reference: optional(cap(60)),
	note: optional(cap(500))
};

export type PaymentValues = {
	received_on: string;
	gross: string;
	method: PaymentMethod;
	reference: string | null;
	note: string | null;
};

/**
 * A payment as it was entered: every field, and a day that has come -- the
 * business's today, which the page is given and the endpoint works out.
 */
export function parsePayment(
	fields: Record<string, unknown>,
	today: string
): { value: PaymentValues | null; errors: Record<string, string> } {
	const { values, errors } = parseAll(PAYMENT_FIELDS, fields);
	if (!errors.received_on && String(values.received_on) > today)
		errors.received_on = 'It cannot have come in after today.';
	if (Object.keys(errors).length) return { value: null, errors };
	const said = (v: string | number | boolean | null | undefined) =>
		v === null || v === undefined ? null : String(v);
	return {
		value: {
			received_on: String(values.received_on),
			gross: String(values.gross),
			method: String(values.method) as PaymentMethod,
			reference: said(values.reference),
			note: said(values.note)
		},
		errors
	};
}

/** A part of a payment on one invoice. */
export type Placement = { invoice_id: string; amount: string };

/** Where an amount on one invoice's row is refused: beside that row. */
export const placedOn = (invoiceId: string) => `placed.${invoiceId}`;

/**
 * Where a payment is placed, as it was entered: on invoices that are owed --
 * `owed`, each invoice's id to what it owes -- each once, none for more than it
 * owes, and together for no more than `room`, what came in or what is left of
 * it. A row left empty places nothing on its invoice.
 */
export function parsePlacements(
	raw: unknown,
	room: string,
	owed: ReadonlyMap<string, string>
): { value: Placement[] | null; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	if (!Array.isArray(raw) || raw.length > 1000)
		return { value: null, errors: { placed: 'Expected the invoices it is placed on.' } };
	const value: Placement[] = [];
	for (const r of raw as unknown[]) {
		const row = r as Record<string, unknown> | null;
		const id = row && typeof row === 'object' ? row.invoice_id : undefined;
		const amount = row && typeof row === 'object' ? row.amount : undefined;
		if (typeof id !== 'string' || !UUID.test(id) || typeof amount !== 'string')
			return { value: null, errors: { placed: 'Expected an invoice and an amount for each.' } };
		const key = placedOn(id);
		const v = amount.trim();
		if (v === '') continue;
		if (!owed.has(id)) {
			errors.placed = 'An invoice it is placed on is no longer owed. Open the page again.';
			continue;
		}
		if (value.some((p) => p.invoice_id === id)) {
			errors[key] = 'Each invoice once.';
			continue;
		}
		const parsed = money(v);
		if (!parsed.ok) errors[key] = parsed.why;
		else if (Decimal.from(v).isZero()) continue;
		else if (Decimal.from(v).gt(owed.get(id)!)) errors[key] = 'More than it owes.';
		else value.push({ invoice_id: id, amount: v });
	}
	if (!Object.keys(errors).length && sum(value.map((p) => p.amount)).gt(room))
		errors.placed = 'Together, more than there is to place.';
	return Object.keys(errors).length ? { value: null, errors } : { value, errors };
}

/**
 * An amount spread over invoices that are owed, in the order given -- the
 * oldest first, and the one a payment was entered from before them -- each
 * paid off before the next is touched. What is not placed is left over.
 */
export function spread(
	amount: string,
	invoices: readonly { id: string; owed: string }[]
): { placed: Map<string, string>; left: string } {
	let left = Decimal.from(amount);
	const placed = new Map<string, string>();
	for (const i of invoices) {
		if (!left.gt('0')) break;
		const part = Decimal.min(left, Decimal.from(i.owed));
		if (!part.gt('0')) continue;
		placed.set(i.id, part.toString());
		left = left.sub(part);
	}
	return { placed, left: left.toString() };
}
