import { randomBytes } from 'node:crypto';
import { sql, type NumericString } from 'kysely';
import { Decimal, Ratio, sum } from '#lib/decimal.ts';
import { numberFrom } from '#lib/numbering.ts';
import { taxShares } from '#lib/tax-rounding.ts';
import {
	creditTotals,
	parseCreditNote,
	type Creditable,
	type Room
} from '#lib/credit-note-fields.ts';
import { asUser, type Reader, type Tx } from './db/index.ts';
import { balances } from './balances.ts';
import { businessToday } from './calendar.ts';
import { holdClient, placeCredit } from './client-credit.ts';
import { TAX_ROUNDING } from './tax-rules.ts';

/**
 * CREDIT NOTES (20261215T1707Z): written against a sent invoice, issued as
 * they are saved, and voided when issued by mistake (#lib/credit-note-fields).
 *
 * What is left of each line to give back is worked out here: of its price,
 * what credit notes that stand have not given back; of its tax, its share of
 * the invoice's tax (#lib/tax-rounding, taxShares) less what they gave back of
 * it. The database holds a line to its price; its tax is held here, the
 * client held first (#lib/server/client-credit), so two credit notes written
 * at once go one after the other, the second reading what the first gave.
 *
 * What one gives back goes first on what the invoice it corrects owes, and
 * the rest is the client's credit, on what else they owe and then on each
 * invoice as it is sent. Voiding one takes back where it was placed, so what
 * it credited is owed again, less what else the client has of credit.
 */

/** A figure to the currency's places, as text. */
const at = (v: unknown, places: number) =>
	sql<string>`round(coalesce(${v}, 0), ${places}::int)::text`;

/** A sent invoice a credit note can correct, and what is left of it to give back. */
export type CreditableInvoice = {
	id: string;
	number: string;
	client: string;
	issued_on: string;
	/** What it asks for, and what is still owed on it. */
	gross: string;
	owed: string;
	lines: (Creditable & { description: string; amount: string })[];
	room: Room;
};

/**
 * A sent invoice and what is left of each of its lines to give back; null
 * where there is no such invoice, or it is not sent. A line given back whole
 * already, or that never asked for anything, is not among its lines.
 */
export async function creditableOf(
	q: Reader,
	invoiceId: string,
	places: number
): Promise<CreditableInvoice | null> {
	const inv = await q
		.selectFrom('invoice as i')
		.innerJoin(balances(TAX_ROUNDING, places).as('b'), 'b.invoice_id', 'i.id')
		.select((eb) => [
			'i.id',
			'i.number',
			'i.status',
			'i.entity_id as client',
			eb.ref('i.issued_on').$notNull().as('issued_on'),
			at(eb.ref('b.net'), places).as('net'),
			at(eb.ref('b.tax'), places).as('tax'),
			at(eb.ref('b.gross'), places).as('gross'),
			at(eb.ref('b.owed'), places).as('owed')
		])
		.where('i.id', '=', invoiceId)
		.executeTakeFirst();
	if (!inv || inv.status !== 'sent') return null;
	const rows = await q
		.selectFrom('invoice_line as il')
		.select((eb) => [
			'il.id',
			'il.description',
			eb.cast<string>('il.amount', 'text').as('amount'),
			eb.cast<string>(eb.fn.coalesce('il.tax_rate_pct', eb.lit(0)), 'text').as('rate'),
			// What credit notes that stand gave back of it.
			eb
				.selectFrom('credit_note_line as l')
				.innerJoin('credit_note as n', 'n.id', 'l.credit_note_id')
				.select((eb) => eb.fn.sum<NumericString>('l.amount').as('n'))
				.whereRef('l.invoice_line_id', '=', 'il.id')
				.where('n.voided_on', 'is', null)
				.as('price_back'),
			eb
				.selectFrom('credit_note_line as l')
				.innerJoin('credit_note as n', 'n.id', 'l.credit_note_id')
				.select((eb) => eb.fn.sum<NumericString>('l.tax').as('n'))
				.whereRef('l.invoice_line_id', '=', 'il.id')
				.where('n.voided_on', 'is', null)
				.as('tax_back')
		])
		.where('il.invoice_id', '=', invoiceId)
		.orderBy('il.seq')
		.execute();
	// Each line's share of the invoice's tax, in the invoice's order.
	const shares = taxShares(
		rows.map((r) => ({
			key: r.id,
			rate: r.rate,
			tax: Ratio.of(r.amount).mul(r.rate).div(100)
		})),
		TAX_ROUNDING,
		places
	);
	const lines = rows
		.map((r) => ({
			id: r.id,
			description: r.description,
			amount: Decimal.from(r.amount).toFixed(places),
			rate: r.rate,
			price_left: Decimal.from(r.amount)
				.sub(r.price_back ?? '0')
				.toFixed(places),
			tax_left: shares
				.get(r.id)!
				.sub(r.tax_back ?? '0')
				.toFixed(places)
		}))
		.filter((l) => Decimal.from(l.price_left).gt('0') || Decimal.from(l.tax_left).gt('0'));
	const priceBack = sum(rows.map((r) => r.price_back));
	const taxBack = sum(rows.map((r) => r.tax_back));
	return {
		id: inv.id,
		number: inv.number,
		client: inv.client,
		issued_on: inv.issued_on,
		gross: inv.gross,
		owed: inv.owed,
		lines,
		room: {
			price: Decimal.max(Decimal.ZERO, Decimal.from(inv.net).sub(priceBack)).toFixed(places),
			tax: Decimal.max(Decimal.ZERO, Decimal.from(inv.tax).sub(taxBack)).toFixed(places)
		}
	};
}

/** Takes the next credit note number, in a transaction already open. */
async function nextNumber(tx: Tx): Promise<string> {
	const op = await tx
		.selectFrom('operator')
		.select(['id', 'credit_note_number_format as format', 'next_credit_note_number as next'])
		.forUpdate()
		.executeTakeFirstOrThrow();
	await tx
		.updateTable('operator')
		.set((eb) => ({ next_credit_note_number: eb('next_credit_note_number', '+', 1) }))
		.where('id', '=', op.id)
		.execute();
	return numberFrom(op.format, op.next);
}

export type Issued = { id: string; token: string; repeat: boolean };

/**
 * Issues a credit note against a sent invoice, as it was written, and places
 * what it gives back. One saved twice with the id it was made with is the one
 * already there.
 */
export async function issueCreditNote(
	userId: string,
	invoiceId: string,
	clientUuid: string,
	fields: Record<string, unknown>,
	places: number
): Promise<Issued | 'notFound' | { errors: Record<string, string> }> {
	return asUser(userId, (tx) => issueIn(tx, userId, invoiceId, clientUuid, fields, places));
}

/**
 * The same, in a transaction already open: as an agreement ended inside a
 * period whose charge went out gives the days after back (#lib/server/charges).
 */
export async function issueIn(
	tx: Tx,
	userId: string,
	invoiceId: string,
	clientUuid: string,
	fields: Record<string, unknown>,
	places: number
): Promise<Issued | 'notFound' | { errors: Record<string, string> }> {
	const was = await tx
		.selectFrom('credit_note')
		.select(['id', 'public_token as token'])
		.where('created_by', '=', userId)
		.where('client_uuid', '=', clientUuid)
		.executeTakeFirst();
	if (was) return { ...was, repeat: true };

	const of = await tx
		.selectFrom('invoice')
		.select('entity_id')
		.where('id', '=', invoiceId)
		.executeTakeFirst();
	if (!of) return 'notFound';
	await holdClient(tx, of.entity_id);
	const inv = await creditableOf(tx, invoiceId, places);
	if (!inv) return 'notFound';
	const { value, errors } = parseCreditNote(fields, inv.lines, inv.room, TAX_ROUNDING, places);
	if (!value) return { errors };

	const token = randomBytes(32).toString('base64url');
	const note = await tx
		.insertInto('credit_note')
		.values({
			number: await nextNumber(tx),
			invoice_id: inv.id,
			issued_on: businessToday(),
			reason: value.reason,
			public_token: token,
			client_uuid: clientUuid,
			created_by: userId
		})
		.returning('id')
		.executeTakeFirstOrThrow();
	await tx
		.insertInto('credit_note_line')
		.values(
			value.credits.map((c) => ({
				credit_note_id: note.id,
				invoice_line_id: c.invoice_line_id,
				amount: c.amount,
				tax: c.tax
			}))
		)
		.execute();
	// First on what the invoice it corrects owes; the rest is the client's credit.
	const { total } = creditTotals(value.credits, places);
	const here = Decimal.min(Decimal.from(total), Decimal.from(inv.owed));
	if (here.gt('0'))
		await tx
			.insertInto('credit_application')
			.values({ credit_note_id: note.id, invoice_id: inv.id, amount: here.toString() })
			.execute();
	await placeCredit(tx, inv.client, places);
	return { id: note.id, token, repeat: false };
}

/**
 * Voids a credit note issued by mistake, saying why: where its credit was
 * placed is owed again, less what else the client has of credit. 'void' where
 * it already was.
 */
export async function voidCreditNote(
	userId: string,
	noteId: string,
	reason: string,
	places: number
): Promise<'notFound' | 'void' | 'voided'> {
	return asUser(userId, async (tx) => {
		const of = await tx
			.selectFrom('credit_note as cn')
			.innerJoin('invoice as i', 'i.id', 'cn.invoice_id')
			.select('i.entity_id')
			.where('cn.id', '=', noteId)
			.executeTakeFirst();
		if (!of) return 'notFound';
		await holdClient(tx, of.entity_id);
		const done = await tx
			.updateTable('credit_note')
			.set({ voided_on: businessToday(), voided_by: userId, void_reason: reason })
			.where('id', '=', noteId)
			.where('voided_on', 'is', null)
			.returning('id')
			.executeTakeFirst();
		if (!done) return 'void';
		await tx.deleteFrom('credit_application').where('credit_note_id', '=', noteId).execute();
		await placeCredit(tx, of.entity_id, places);
		return 'voided';
	});
}

/**
 * The credit notes against an invoice, the earliest first: each with what it
 * gave back, the tax of that, and whether it was voided.
 */
export function creditNotesOn(q: Reader, invoiceId: string, places: number) {
	return q
		.selectFrom('credit_note as cn')
		.select((eb) => [
			'cn.id',
			'cn.number',
			'cn.issued_on',
			'cn.voided_on',
			at(
				eb
					.selectFrom('credit_note_line as l')
					.select(sql<NumericString>`sum(l.amount + l.tax)`.as('n'))
					.whereRef('l.credit_note_id', '=', 'cn.id'),
				places
			).as('total'),
			at(
				eb
					.selectFrom('credit_note_line as l')
					.select((eb) => eb.fn.sum<NumericString>('l.tax').as('n'))
					.whereRef('l.credit_note_id', '=', 'cn.id'),
				places
			).as('tax')
		])
		.where('cn.invoice_id', '=', invoiceId)
		.orderBy('cn.issued_on')
		.orderBy('cn.created_at')
		.execute();
}

/**
 * One credit note, as it was issued: what it corrects, who it went to and
 * from, why, each line it gave back of, what it came to, and, while it stands,
 * where its credit went. By its id, or by its link.
 */
export async function creditNote(
	q: Reader,
	by: { id: string } | { token: string },
	places: number
) {
	let query = q
		.selectFrom('credit_note as cn')
		.innerJoin('invoice as i', 'i.id', 'cn.invoice_id')
		.innerJoin('entity as e', 'e.id', 'i.entity_id')
		.innerJoin('user as u', 'u.id', 'cn.created_by')
		.leftJoin('user as v', 'v.id', 'cn.voided_by')
		.select((eb) => [
			'cn.id',
			'cn.number',
			'cn.issued_on',
			'cn.reason',
			'cn.public_token as token',
			eb.ref('cn.issued_to_name').$notNull().as('to'),
			eb.ref('cn.issued_from_name').$notNull().as('from_name'),
			'cn.issued_from_address as from_address',
			'cn.issued_from_phone as from_phone',
			'cn.issued_from_email as from_email',
			'cn.voided_on',
			'cn.void_reason',
			'v.name as voided_by',
			'u.name as issued_by',
			'i.id as invoice_id',
			'i.number as invoice_number',
			'i.issued_on as invoice_issued_on',
			'i.public_token as invoice_token',
			'e.slug as client',
			'e.name as client_now'
		]);
	query =
		'id' in by ? query.where('cn.id', '=', by.id) : query.where('cn.public_token', '=', by.token);
	const note = await query.executeTakeFirst();
	if (!note) return null;
	const [lines, placed] = await Promise.all([
		q
			.selectFrom('credit_note_line as l')
			.innerJoin('invoice_line as il', 'il.id', 'l.invoice_line_id')
			.select((eb) => [
				'il.description',
				at(eb.ref('il.amount'), places).as('billed'),
				at(eb.ref('l.amount'), places).as('amount'),
				at(eb.ref('l.tax'), places).as('tax')
			])
			.where('l.credit_note_id', '=', note.id)
			.orderBy('il.seq')
			.execute(),
		q
			.selectFrom('credit_application as ca')
			.innerJoin('invoice as i', 'i.id', 'ca.invoice_id')
			.select((eb) => [
				'i.id as invoice_id',
				'i.number',
				at(eb.fn.sum<NumericString>('ca.amount'), places).as('amount')
			])
			.where('ca.credit_note_id', '=', note.id)
			.groupBy(['i.id', 'i.number', 'i.issued_on'])
			.orderBy('i.issued_on')
			.orderBy('i.number')
			.execute()
	]);
	const totals = {
		price: sum(lines.map((l) => l.amount)).toFixed(places),
		tax: sum(lines.map((l) => l.tax)).toFixed(places),
		total: sum(lines.flatMap((l) => [l.amount, l.tax])).toFixed(places)
	};
	const left = Decimal.from(totals.total)
		.sub(sum(placed.map((p) => p.amount)))
		.toFixed(places);
	return { note, lines, totals, placed, left: note.voided_on ? null : left };
}
