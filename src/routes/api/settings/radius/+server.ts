import { placeAllWork } from '#lib/server/work.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { asUser, db } from '#lib/server/db/index.ts';
import { refuse, refuseIfTheDatabaseSaidSo } from '#lib/server/field-errors.ts';
import { RADIUS_FIELDS, readRadius } from '#lib/radius-fields.ts';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';
import type { RequestHandler } from './$types';

/**
 * The free radius, from a day: miles one way from the base, or none from then
 * (#lib/server/valuation/radius). Kept as a price is (api/services/[id]/prices).
 *
 * A CHANGE IS A NEW ROW. The radius in force stays as it was, because a trip
 * driven in June bills as June's radius had it. A day already past can be
 * given, so a radius agreed last week can be entered today.
 *
 * ONE ROW A DAY. A second radius from the same day replaces the first while
 * that day has not passed: a mistake caught the day it is made is corrected,
 * not superseded. Once the day is past, the row is history, and the change is
 * a radius from another day.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');
	const { values, errors } = readRadius(fields);
	if (Object.keys(errors).length > 0) return refuse(errors);
	const effectiveFrom = String(values.effective_from);
	const miles = values.miles === null ? null : String(values.miles);
	const same = await db
		.selectFrom('free_radius')
		.select((eb) => ['id', eb('effective_from', '<', businessToday()).as('started')])
		.where('effective_from', '=', effectiveFrom)
		.executeTakeFirst();
	if (same?.started)
		return refuse({
			effective_from:
				'A free radius already starts that day, and the day has passed. Start the change on another day.'
		});
	try {
		const row = await asUser(locals.user!.id, async (tx) => {
			const saved = await (same
				? tx
						.updateTable('free_radius')
						.set({ miles })
						.where('id', '=', same.id)
						.returning('id')
						.executeTakeFirstOrThrow()
				: tx
						.insertInto('free_radius')
						.values({ effective_from: effectiveFrom, miles })
						.returning('id')
						.executeTakeFirstOrThrow());
			// Travel not gone out on a day it frees is billed again, or not (#lib/server/work).
			await placeAllWork(tx, businessToday());
			return saved;
		});
		return Response.json({ id: row.id, replaced: Boolean(same) }, { status: same ? 200 : 201 });
	} catch (e) {
		const refused = refuseIfTheDatabaseSaidSo(e, Object.keys(RADIUS_FIELDS), 'free_radius');
		if (refused) return refused;
		throw e;
	}
};
