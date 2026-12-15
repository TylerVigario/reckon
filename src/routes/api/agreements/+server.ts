import { placeWorkOfAgreement } from '#lib/server/work.ts';
import { asUser, db } from '#lib/server/db/index.ts';
import { refusedSale } from '#lib/server/agreements.ts';
import { reckonCharges } from '#lib/server/charges.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import type { BillingInterval } from '#lib/server/db/database.ts';
import { pgError, refuse, refuseIfTheDatabaseSaidSo } from '#lib/server/field-errors.ts';
import { NEW_AGREEMENT_FIELDS, readNewAgreement } from '#lib/agreement-fields.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';

/**
 * Makes an agreement: whose -- a client as a whole, or one of its sites -- what
 * it charges, how often, and from which day. What it covers is added on its own
 * screen, which is where the page goes next: there is no default allotment.
 *
 * The billing day is taken from the start day here, and left alone after: an
 * agreement from the 1st bills on the 1st, whatever its start is moved to.
 *
 * Every period begun by today is charged as it is made, each on the client's
 * oldest draft (#lib/server/charges): one entered with a past start charges
 * each period since.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');

	const { values, errors } = readNewAgreement(fields);
	if (Object.keys(errors).length > 0) return refuse(errors);

	const client = await db
		.selectFrom('entity')
		.select('id')
		.where('id', '=', String(values.entity_id))
		.where('active', '=', true)
		.executeTakeFirst();
	if (!client) return refuse({ entity_id: 'No such client.' });

	const today = businessToday();
	const sale = {
		site_id: values.site_id === null ? null : String(values.site_id),
		sale_kind_id: String(values.sale_kind_id),
		taxed_at_site_id: values.taxed_at_site_id === null ? null : String(values.taxed_at_site_id)
	};
	const refusedHow = await refusedSale(db, sale, today, true);
	if (Object.keys(refusedHow).length > 0) return refuse(refusedHow);

	try {
		const startsOn = String(values.starts_on);
		const places = await moneyPlaces();
		const by = locals.user!.id;
		const made = await asUser(by, async (tx) => {
			const made = await tx
				.insertInto('agreement')
				.values({
					entity_id: client.id,
					...sale,
					price: String(values.price),
					billing_interval: String(values.billing_interval) as BillingInterval,
					starts_on: startsOn,
					billing_anchor_day: Number(startsOn.slice(8, 10))
				})
				.returning('id')
				.executeTakeFirstOrThrow();
			await reckonCharges(tx, made.id, { by, today, places });
			// What it covers from its start bills under it (#lib/server/work).
			await placeWorkOfAgreement(tx, made.id, today);
			return made;
		});
		return Response.json({ id: made.id }, { status: 201 });
	} catch (e) {
		// A site of another client is refused by agreement_site_is_the_clients.
		if (pgError(e).constraint === 'agreement_site_is_the_clients')
			return refuse({ site_id: 'A site that is not this client’s.' });
		if (pgError(e).constraint === 'agreement_taxed_at_site_is_the_clients')
			return refuse({ taxed_at_site_id: 'A site that is not this client’s.' });
		const refused = refuseIfTheDatabaseSaidSo(e, Object.keys(NEW_AGREEMENT_FIELDS), 'agreement');
		if (refused) return refused;
		throw e;
	}
};
