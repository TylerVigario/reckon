import { db } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { owedInvoices } from '#lib/server/client-payments.ts';
import { findClient } from '#lib/server/find.ts';
import type { PageServerLoad } from './$types';

/**
 * Recording a payment from a client: their sent invoices that are owed, the
 * oldest first -- the one it was entered from, ?invoice=, before them -- how
 * they usually pay, and the business's today, after which nothing came in.
 */
export const load: PageServerLoad = async ({ params, url }) => {
	const { id } = await findClient(params.id);
	const places = await moneyPlaces();
	const asked = url.searchParams.get('invoice');
	const [owed, usual, from] = await Promise.all([
		owedInvoices(db, id, places),
		db.selectFrom('entity').select('payment_method').where('id', '=', id).executeTakeFirstOrThrow(),
		asked && UUID.test(asked)
			? db
					.selectFrom('invoice')
					.select(['id', 'number'])
					.where('id', '=', asked)
					.where('entity_id', '=', id)
					.where('status', '=', 'sent')
					.executeTakeFirst()
			: undefined
	]);
	const first = owed.find((i) => i.id === from?.id);
	return {
		owed: (first ? [first, ...owed.filter((i) => i !== first)] : owed).map((i) => ({
			id: i.id,
			number: i.number,
			issued_on: i.issued_on,
			owed: i.owed
		})),
		// Where it was entered from, which it goes back to.
		from: from ?? null,
		usual: usual.payment_method,
		today: businessToday()
	};
};
