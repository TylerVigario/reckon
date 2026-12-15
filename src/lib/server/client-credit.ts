import { sql, type NumericString } from 'kysely';
import { Decimal } from '#lib/decimal.ts';
import type { Reader, Tx } from './db/index.ts';
import { balances } from './balances.ts';
import { TAX_ROUNDING } from './tax-rules.ts';

/**
 * A CLIENT'S CREDIT: what their payments left once placed, and what their
 * credit notes give, not yet placed on an invoice (#lib/server/client-payments,
 * #lib/server/credit-notes). It goes on their invoices of itself: on those
 * they owe, the oldest first, as soon as there is any, and on each invoice as
 * it is sent. Placing a part of a payment by hand, as it is entered, stays.
 *
 * Whatever places a client's payments or credit holds their row first
 * (holdClient), so two at once go one after the other, the second reading what
 * the first placed: what an invoice owes is worked out here
 * (#lib/server/balances), and the database holds each placement only to its
 * own client's sent invoices and to no more than the payment or the credit
 * note gave.
 */

/** A figure to the currency's places, as text: "137.23", "0.00". */
const at = (v: unknown, places: number) =>
	sql<string>`round(coalesce(${v}, 0), ${places}::int)::text`;

/** Holds a client while their payments or credit are placed. */
export async function holdClient(tx: Tx, clientId: string): Promise<void> {
	await tx.selectFrom('entity').select('id').where('id', '=', clientId).forNoKeyUpdate().execute();
}

/** A client's sent invoices that are owed, the oldest first: what credit is placed on. */
export function owedInvoices(q: Reader, clientId: string, places: number) {
	return q
		.selectFrom('invoice as i')
		.innerJoin(balances(TAX_ROUNDING, places).as('b'), 'b.invoice_id', 'i.id')
		.select((eb) => [
			'i.id',
			'i.number',
			'i.issued_on',
			'i.due_on',
			at(eb.ref('b.gross'), places).as('gross'),
			at(eb.ref('b.owed'), places).as('owed')
		])
		.where('i.entity_id', '=', clientId)
		.where('i.status', '=', 'sent')
		.where('b.owed', '>', '0' as NumericString)
		.orderBy('i.issued_on')
		.orderBy('i.sent_at')
		.orderBy('i.number')
		.execute();
}

/**
 * What a client has of each credit note that stands, given and not yet placed,
 * the oldest first.
 */
export function creditNotesLeft(q: Reader, clientId: string, places: number) {
	return q
		.selectFrom('credit_note as cn')
		.innerJoin('invoice as i', 'i.id', 'cn.invoice_id')
		.select((eb) => [
			'cn.id',
			'cn.number',
			'cn.issued_on',
			'cn.created_at',
			at(
				sql`${eb
					.selectFrom('credit_note_line as l')
					.select(sql<NumericString>`sum(l.amount + l.tax)`.as('n'))
					.whereRef('l.credit_note_id', '=', 'cn.id')} - coalesce(${eb
					.selectFrom('credit_application as ca')
					.select((eb) => eb.fn.sum<NumericString>('ca.amount').as('n'))
					.whereRef('ca.credit_note_id', '=', 'cn.id')}, 0)`,
				places
			).as('left')
		])
		.where('i.entity_id', '=', clientId)
		.where('cn.voided_on', 'is', null)
		.orderBy('cn.issued_on')
		.orderBy('cn.created_at')
		.execute()
		.then((rows) => rows.filter((r) => Decimal.from(r.left).gt('0')));
}

/** What a client has of each payment, not yet placed, the oldest first. */
function paymentsLeft(q: Reader, clientId: string, places: number) {
	return q
		.selectFrom('payment as p')
		.select((eb) => [
			'p.id',
			'p.received_on',
			'p.created_at',
			at(
				sql`${eb.ref('p.gross')} - coalesce(${eb
					.selectFrom('payment_allocation as pa')
					.select((eb) => eb.fn.sum<NumericString>('pa.amount').as('n'))
					.whereRef('pa.payment_id', '=', 'p.id')}, 0)`,
				places
			).as('left')
		])
		.where('p.entity_id', '=', clientId)
		.orderBy('p.received_on')
		.orderBy('p.created_at')
		.execute()
		.then((rows) => rows.filter((r) => Decimal.from(r.left).gt('0')));
}

/**
 * Places a client's credit on the invoices they owe: the oldest credit first,
 * on the oldest invoice first, each invoice paid off before the next is
 * touched. The client is held (holdClient) by whoever calls it, before what
 * it placed was read.
 */
export async function placeCredit(tx: Tx, clientId: string, places: number): Promise<void> {
	const [owed, payments, notes] = await Promise.all([
		owedInvoices(tx, clientId, places),
		paymentsLeft(tx, clientId, places),
		creditNotesLeft(tx, clientId, places)
	]);
	if (!owed.length) return;
	const credit = [
		...payments.map((p) => ({
			kind: 'payment' as const,
			id: p.id,
			on: p.received_on,
			at: p.created_at,
			left: Decimal.from(p.left)
		})),
		...notes.map((n) => ({
			kind: 'note' as const,
			id: n.id,
			on: n.issued_on,
			at: n.created_at,
			left: Decimal.from(n.left)
		}))
	].sort((a, b) => a.on.localeCompare(b.on) || a.at.getTime() - b.at.getTime());
	const invoices = owed.map((i) => ({ id: i.id, owed: Decimal.from(i.owed) }));
	const fromPayments: { payment_id: string; invoice_id: string; amount: string }[] = [];
	const fromNotes: { credit_note_id: string; invoice_id: string; amount: string }[] = [];
	let i = 0;
	for (const c of credit) {
		while (c.left.gt('0') && i < invoices.length) {
			const inv = invoices[i];
			const part = Decimal.min(c.left, inv.owed);
			if (c.kind === 'payment')
				fromPayments.push({ payment_id: c.id, invoice_id: inv.id, amount: part.toString() });
			else fromNotes.push({ credit_note_id: c.id, invoice_id: inv.id, amount: part.toString() });
			c.left = c.left.sub(part);
			inv.owed = inv.owed.sub(part);
			if (!inv.owed.gt('0')) i++;
		}
		if (i >= invoices.length) break;
	}
	if (fromPayments.length) await tx.insertInto('payment_allocation').values(fromPayments).execute();
	if (fromNotes.length) await tx.insertInto('credit_application').values(fromNotes).execute();
}
