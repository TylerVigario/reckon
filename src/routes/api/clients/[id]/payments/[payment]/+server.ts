import { UUID } from '#lib/field-rules.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { takeOff } from '#lib/server/client-payments.ts';
import { lookUpClient } from '#lib/server/find.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Takes off a payment recorded by mistake, with where it was placed
 * (#lib/server/client-payments): the invoices it was placed on are owed it
 * again, less what else the client has of credit, and its history keeps what
 * it was.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	const found = await lookUpClient(params.id);
	if (!found || !UUID.test(params.payment)) return problem('notFound', 'No such payment.');
	const gone = await takeOff(locals.user!.id, found.id, params.payment, await moneyPlaces());
	if (!gone) return problem('notFound', 'No such payment.');
	return new Response(null, { status: 204 });
};
