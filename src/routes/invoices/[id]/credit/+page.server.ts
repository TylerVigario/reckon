import { error, redirect } from '@sveltejs/kit';
import { sql, type NumericString } from 'kysely';
import { db } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import { balances } from '#lib/server/balances.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { creditableOf } from '#lib/server/credit-notes.ts';
import { TAX_ROUNDING } from '#lib/server/tax-rules.ts';
import type { PageServerLoad } from './$types';

/**
 * Writing a credit note against a sent invoice (#lib/server/credit-notes):
 * what is left of each of its lines to give back, of the price and of the
 * tax, and what it and the client's other invoices owe, so the page says as it
 * is written where what it gives back goes. Issuing is POST
 * /api/invoices/[id]/credit-notes. A draft, or one voided, opens as itself.
 */
export const load: PageServerLoad = async ({ params }) => {
	if (!UUID.test(params.id)) error(404, 'no such invoice');
	const places = await moneyPlaces();
	const inv = await creditableOf(db, params.id, places);
	if (!inv) {
		const there = await db
			.selectFrom('invoice')
			.select('id')
			.where('id', '=', params.id)
			.executeTakeFirst();
		if (!there) error(404, 'no such invoice');
		redirect(303, `/invoices/${params.id}`);
	}
	const who = await db
		.selectFrom('invoice')
		.select((eb) => eb.ref('sent_to_name').$notNull().as('name'))
		.where('id', '=', params.id)
		.executeTakeFirstOrThrow();
	// What the client owes on their other sent invoices: where the rest goes first.
	const others = await db
		.selectFrom(balances(TAX_ROUNDING, places).as('b'))
		.select((eb) =>
			sql<string>`round(coalesce(${eb.fn.sum<NumericString>('b.owed')}, 0), ${places}::int)::text`.as(
				'owed'
			)
		)
		.where('b.entity_id', '=', inv.client)
		.where('b.status', '=', 'sent')
		.where('b.invoice_id', '<>', inv.id)
		.executeTakeFirstOrThrow();
	return {
		invoice: {
			id: inv.id,
			number: inv.number,
			who: who.name,
			issued_on: inv.issued_on,
			gross: inv.gross,
			owed: inv.owed
		},
		lines: inv.lines,
		room: inv.room,
		othersOwe: others.owed,
		rounding: TAX_ROUNDING,
		places
	};
};
