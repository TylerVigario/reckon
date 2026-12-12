import { money, UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { placeTheRest } from '#lib/server/client-payments.ts';
import { refuse } from '#lib/server/field-errors.ts';
import { lookUpClient } from '#lib/server/find.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Places what is left of a payment on the client's sent invoices that are
 * owed (#lib/server/client-payments): { left, placements: [{ invoice_id,
 * amount }] }, `left` what the page said was left of it. Placed meanwhile --
 * the same save sent twice, say -- and nothing is placed.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	const found = await lookUpClient(params.id);
	if (!found || !UUID.test(params.payment)) return problem('notFound', 'No such payment.');
	const body = await readBody(request);
	if (!body || typeof body.left !== 'string' || !money(body.left.trim()).ok)
		return problem('malformed', 'Expected { left, placements }.');

	const done = await placeTheRest(
		locals.user!.id,
		found.id,
		params.payment,
		body.left.trim(),
		body.placements,
		await moneyPlaces()
	);
	if (done === 'notFound') return problem('notFound', 'No such payment.');
	if (done === 'changed')
		return problem('changedMeanwhile', 'Some of it was placed meanwhile. Open the page again.');
	if ('errors' in done) return refuse(done.errors);
	return Response.json(done, { status: 201 });
};
