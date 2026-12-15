import { placeAllWork } from '#lib/server/work.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { asUser } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';

/**
 * Takes back a price that has not yet been in force for a whole day: one
 * scheduled for later, or one entered today by mistake. A price whose day has
 * passed is history, and is changed by a price from another day instead.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id) || !UUID.test(params.price))
		return problem('notFound', 'No such price.');

	const gone = await asUser(locals.user!.id, async (tx) => {
		const out = await tx
			.deleteFrom('service_price')
			.where('id', '=', params.price)
			.where('service_id', '=', params.id)
			.where('effective_from', '>=', businessToday())
			.returning('id')
			.execute();
		// Work not gone out on a day it priced is priced again (#lib/server/work).
		if (out.length) await placeAllWork(tx, businessToday());
		return out;
	});
	if (gone.length === 0)
		return problem(
			'notAsThingsStand',
			'That price is not here, or its day has passed. A price that has been in force stays on the history; change it with a price from another day.'
		);
	return Response.json({ removed: params.price });
};
