import { sql, type Expression, type NumericString } from 'kysely';
import { Decimal } from '#lib/decimal.ts';
import { UUID } from '#lib/field-rules.ts';
import { parsePlacements, type PaymentValues } from '#lib/payment-fields.ts';
import { asUser, type Reader, type Tx } from './db/index.ts';
import { balances } from './balances.ts';
import { TAX_ROUNDING } from './tax-rules.ts';

/**
 * A CLIENT'S PAYMENTS, entered by hand (#lib/payment-fields): recorded, each
 * placed on the client's sent invoices that are owed, what is left of one
 * placed later, and one recorded by mistake taken off with its placements.
 *
 * The database holds a payment to its own client's sent invoices and to no
 * more than came in, and keeps each as recorded (a client's payment is
 * recorded). Whether a part is more than its invoice owes is said here, since
 * what an invoice asks for is worked out here (#lib/server/balances): the
 * invoices a payment is placed on are taken FOR NO KEY UPDATE, in one order,
 * before what each owes is read, so two payments placed on one invoice at
 * once go one after the other, the second reading what the first left owed.
 */

/** A figure to the currency's places, as text: "137.23", "0.00". */
const at = (v: Expression<unknown>, places: number) =>
	sql<string>`round(coalesce(${v}, 0), ${places}::int)::text`;

/** A client's sent invoices that are owed, the oldest first: what a payment is placed on. */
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
 * The parts asked for, read against what each invoice owes once the invoices
 * named are held: `room` is what there is to place.
 */
async function placeable(tx: Tx, clientId: string, places: number, raw: unknown, room: string) {
	const ids = Array.isArray(raw)
		? (raw as unknown[])
				.map((r) => (r && typeof r === 'object' ? (r as Record<string, unknown>).invoice_id : null))
				.filter((id): id is string => typeof id === 'string' && UUID.test(id))
		: [];
	if (ids.length)
		await tx
			.selectFrom('invoice')
			.select('id')
			.where('id', 'in', ids)
			.where('entity_id', '=', clientId)
			.orderBy('id')
			.forNoKeyUpdate()
			.execute();
	const owed = new Map((await owedInvoices(tx, clientId, places)).map((i) => [i.id, i.owed]));
	return parsePlacements(raw, room, owed);
}

/**
 * Records a payment from a client, and places it as asked; what is not placed
 * is their credit. One saved twice with the id it was made with is the one
 * already there.
 */
export async function recordPayment(
	userId: string,
	clientId: string,
	clientUuid: string,
	x: PaymentValues,
	placements: unknown,
	places: number
): Promise<{ id: string; repeat: boolean } | { errors: Record<string, string> }> {
	return asUser(userId, async (tx) => {
		const was = await tx
			.selectFrom('payment')
			.select('id')
			.where('created_by', '=', userId)
			.where('client_uuid', '=', clientUuid)
			.executeTakeFirst();
		if (was) return { id: was.id, repeat: true };
		const { value: parts, errors } = await placeable(tx, clientId, places, placements, x.gross);
		if (!parts) return { errors };
		const row = await tx
			.insertInto('payment')
			.values({
				entity_id: clientId,
				received_on: x.received_on,
				gross: x.gross,
				method: x.method,
				reference: x.reference,
				note: x.note,
				client_uuid: clientUuid,
				created_by: userId
			})
			.onConflict((oc) => oc.constraint('payment_created_by_client_uuid_key').doNothing())
			.returning('id')
			.executeTakeFirst();
		// The same save arriving twice at once: the one that got there first.
		if (!row) {
			const first = await tx
				.selectFrom('payment')
				.select('id')
				.where('created_by', '=', userId)
				.where('client_uuid', '=', clientUuid)
				.executeTakeFirstOrThrow();
			return { id: first.id, repeat: true };
		}
		if (parts.length)
			await tx
				.insertInto('payment_allocation')
				.values(
					parts.map((p) => ({ payment_id: row.id, invoice_id: p.invoice_id, amount: p.amount }))
				)
				.execute();
		return { id: row.id, repeat: false };
	});
}

/**
 * Places what is left of a payment on the client's invoices that are owed.
 * `left` is what the page said was left: anything else, and it was placed
 * meanwhile -- by a save sent twice, say -- and nothing is placed.
 */
export async function placeTheRest(
	userId: string,
	clientId: string,
	paymentId: string,
	left: string,
	placements: unknown,
	places: number
): Promise<'notFound' | 'changed' | { errors: Record<string, string> } | { placed: number }> {
	return asUser(userId, async (tx) => {
		const p = await tx
			.selectFrom('payment as p')
			.select((eb) => [
				'p.id',
				'p.gross',
				eb
					.selectFrom('payment_allocation as pa')
					.select((eb) => eb.fn.sum<NumericString>('pa.amount').as('n'))
					.whereRef('pa.payment_id', '=', 'p.id')
					.as('placed')
			])
			.where('p.id', '=', paymentId)
			.where('p.entity_id', '=', clientId)
			.forUpdate()
			.executeTakeFirst();
		if (!p) return 'notFound';
		const rest = Decimal.from(p.gross).sub(p.placed ?? '0');
		if (!rest.eq(left)) return 'changed';
		const { value: parts, errors } = await placeable(
			tx,
			clientId,
			places,
			placements,
			rest.toString()
		);
		if (!parts) return { errors };
		if (!parts.length) return { errors: { placed: 'An amount on an invoice, to place it there.' } };
		await tx
			.insertInto('payment_allocation')
			.values(parts.map((x) => ({ payment_id: p.id, invoice_id: x.invoice_id, amount: x.amount })))
			.execute();
		return { placed: parts.length };
	});
}

/** Takes off a payment recorded by mistake, with its placements. False where the client has no such payment. */
export async function takeOff(userId: string, clientId: string, paymentId: string) {
	return asUser(userId, async (tx) => {
		const gone = await tx
			.deleteFrom('payment')
			.where('id', '=', paymentId)
			.where('entity_id', '=', clientId)
			.returning('id')
			.executeTakeFirst();
		return gone !== undefined;
	});
}

/**
 * A client's payments, the latest first, or one of them: each with what came
 * in, how, who entered it, and what is left of it to place.
 */
export function paymentsOf(q: Reader, clientId: string, places: number, paymentId?: string) {
	let query = q
		.selectFrom('payment as p')
		.innerJoin('user as u', 'u.id', 'p.created_by')
		.select((eb) => [
			'p.id',
			'p.received_on',
			'p.method',
			'p.reference',
			'p.note',
			'u.name as entered_by',
			'p.created_at as entered_at',
			at(eb.ref('p.gross'), places).as('gross'),
			at(
				sql`${eb.ref('p.gross')} - coalesce(${eb
					.selectFrom('payment_allocation as pa')
					.select((eb) => eb.fn.sum<NumericString>('pa.amount').as('n'))
					.whereRef('pa.payment_id', '=', 'p.id')}, 0)`,
				places
			).as('left')
		])
		.where('p.entity_id', '=', clientId);
	if (paymentId) query = query.where('p.id', '=', paymentId);
	return query.orderBy('p.received_on', 'desc').orderBy('p.created_at', 'desc').execute();
}

/**
 * Where each of a client's payments, or one, was placed: an invoice once for
 * each payment, with all it placed there, the oldest invoice first.
 */
export function placementsOf(q: Reader, clientId: string, places: number, paymentId?: string) {
	let query = q
		.selectFrom('payment_allocation as pa')
		.innerJoin('payment as p', 'p.id', 'pa.payment_id')
		.innerJoin('invoice as i', 'i.id', 'pa.invoice_id')
		.select((eb) => [
			'pa.payment_id',
			'i.id as invoice_id',
			'i.number',
			at(eb.fn.sum<NumericString>('pa.amount'), places).as('amount')
		])
		.where('p.entity_id', '=', clientId);
	if (paymentId) query = query.where('p.id', '=', paymentId);
	return query
		.groupBy(['pa.payment_id', 'i.id', 'i.number', 'i.issued_on'])
		.orderBy('i.issued_on')
		.orderBy('i.number')
		.execute();
}
