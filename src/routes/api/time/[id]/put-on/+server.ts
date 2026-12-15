import { asUser } from '#lib/server/db/index.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { putWorkOn } from '#lib/server/work.ts';
import { UUID } from '#lib/field-rules.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Puts an hour taken off a draft back on one, by hand: it waited on Unbilled,
 * and goes on the client's oldest draft, or one reckon starts
 * (#lib/server/work). Where it cannot go on yet, the answer says why, and it
 * goes on once it can.
 */
export const POST: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No entry with that id.');
	const done = await asUser(locals.user!.id, (tx) =>
		putWorkOn(tx, { entry: params.id }, businessToday())
	);
	if (!done) return problem('notAsThingsStand', 'That hour is not waiting to be put on a draft.');
	return Response.json({ why: done.why });
};
