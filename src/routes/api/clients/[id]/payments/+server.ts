import { UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { parsePayment } from '#lib/payment-fields.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { recordPayment } from '#lib/server/client-payments.ts';
import { refuse } from '#lib/server/field-errors.ts';
import { lookUpClient } from '#lib/server/find.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Records a payment from a client (#lib/server/client-payments): { client_uuid,
 * received_on, gross, method, reference, note, placements: [{ invoice_id,
 * amount }] }, each part on one of their sent invoices that is owed, what is
 * not placed their credit. One sent twice with the id it was made with is the
 * one already there, answered 200 rather than 201.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	const found = await lookUpClient(params.id);
	if (!found) return problem('notFound', 'No client by that name or id.');
	const body = await readBody(request);
	if (!body)
		return problem(
			'malformed',
			'Expected { client_uuid, received_on, gross, method, reference, note, placements }.'
		);
	const { value, errors } = parsePayment(body, businessToday());
	const clientUuid =
		typeof body.client_uuid === 'string' && UUID.test(body.client_uuid) ? body.client_uuid : null;
	if (!clientUuid) errors.client_uuid = 'Expected the id it was made with.';
	if (!value || !clientUuid) return refuse(errors);

	const made = await recordPayment(
		locals.user!.id,
		found.id,
		clientUuid,
		value,
		body.placements ?? [],
		await moneyPlaces()
	);
	if ('errors' in made) return refuse(made.errors);
	return Response.json({ id: made.id }, { status: made.repeat ? 200 : 201 });
};
