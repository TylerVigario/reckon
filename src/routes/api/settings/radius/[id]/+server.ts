import { placeAllWork } from '#lib/server/work.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { asUser } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Takes back a free radius that has not yet been in force for a whole day: one
 * scheduled for later, or one entered today by mistake, as a price is taken
 * back. A radius whose day has passed is history, and is changed by a radius
 * from another day instead.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No such free radius.');

	const gone = await asUser(locals.user!.id, async (tx) => {
		const out = await tx
			.deleteFrom('free_radius')
			.where('id', '=', params.id)
			.where('effective_from', '>=', businessToday())
			.returning('id')
			.execute();
		// Travel not gone out on a day it freed is billed again (#lib/server/work).
		if (out.length) await placeAllWork(tx, businessToday());
		return out;
	});
	if (gone.length === 0)
		return problem(
			'notAsThingsStand',
			'That free radius is not here, or its day has passed. One that has been in force stays; change it with a radius from another day.'
		);
	return Response.json({ removed: params.id });
};
