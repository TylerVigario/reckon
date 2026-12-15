import { asUser } from '#lib/server/db/index.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { putWorkOn } from '#lib/server/work.ts';
import { UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { problem } from '#lib/server/problem.ts';
import { refuse } from '#lib/server/field-errors.ts';
import type { RequestHandler } from './$types';

/**
 * Puts a client's travel on a trip, taken off a draft, back on one by hand,
 * `{ entity_id }`: it waited on Unbilled, and goes on the client's oldest
 * draft, or one reckon starts (#lib/server/work). Where it cannot go on yet,
 * the answer says why, and it goes on once it can.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No trip with that id.');
	const client = (await readBody(request))?.entity_id;
	if (typeof client !== 'string' || !UUID.test(client))
		return refuse({ entity_id: 'Whose travel on it to put on.' });
	const done = await asUser(locals.user!.id, (tx) =>
		putWorkOn(tx, { trip: params.id, client }, businessToday())
	);
	if (!done)
		return problem('notAsThingsStand', 'None of that travel is waiting to be put on a draft.');
	return Response.json({ why: done.why });
};
