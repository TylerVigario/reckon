import { error } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { paymentsOf, placementsOf } from '#lib/server/client-payments.ts';
import { findClient } from '#lib/server/find.ts';
import type { PageServerLoad } from './$types';

/**
 * One payment from a client, as recorded: what came in, how, who entered it,
 * the invoices it was placed on, and what is left of it: their credit, which
 * goes on their next invoice as it is sent (#lib/server/client-credit).
 */
export const load: PageServerLoad = async ({ params }) => {
	const { id } = await findClient(params.id);
	if (!UUID.test(params.payment)) error(404, 'no such payment');
	const places = await moneyPlaces();
	const [[payment], placed] = await Promise.all([
		paymentsOf(db, id, places, params.payment),
		placementsOf(db, id, places, params.payment)
	]);
	if (!payment) error(404, 'no such payment');
	return {
		payment,
		placed: placed.map(({ invoice_id, number, amount }) => ({ invoice_id, number, amount }))
	};
};
