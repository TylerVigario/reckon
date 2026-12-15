import { businessToday } from '#lib/server/calendar.ts';
import { placeWork } from '#lib/server/work.ts';
import { asUser } from '#lib/server/db/index.ts';
import { refuse } from '#lib/server/field-errors.ts';
import { readTrip } from '#lib/server/trip-input.ts';
import {
	clientsOf,
	legsFor,
	refuseTrip,
	tripColumns,
	writeRiders,
	writeStops
} from '#lib/server/trip-write.ts';
import { readBody } from '#lib/json.ts';
import { UUID } from '#lib/field-rules.ts';
import { db } from '#lib/server/db/index.ts';
import { problem } from '#lib/server/problem.ts';
import { fieldOnly } from '#lib/server/mine.ts';
import type { RequestHandler } from './$types';

/**
 * The trip recorded with this id, once it has arrived: how a phone that queued
 * one finds where it went (#lib/queue).
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const uuid = url.searchParams.get('client_uuid') ?? '';
	if (!UUID.test(uuid)) return problem('malformed', 'Expected ?client_uuid=.');
	const found = await db
		.selectFrom('trip')
		.select('id')
		.where('client_uuid', '=', uuid.toLowerCase())
		// The phone's uuid is its maker's own (#lib/queue).
		.where('created_by', '=', locals.user!.id)
		.executeTakeFirst();
	return found
		? Response.json({ id: found.id })
		: problem('notFound', 'No trip has arrived with that id.');
};

/**
 * Records a trip: its stops, who each was for, its legs, each given to
 * whoever caused it by #lib/trip-legs -- worked out here from what was sent,
 * not taken from the page -- and who rode in it beside whoever drove; each leg
 * for a client goes on their oldest draft (#lib/server/work). A trip
 * sent twice with one id is one trip. Someone with Field records only a trip
 * they drove, and names whoever rode with them (#lib/access).
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const read = readTrip(await readBody(request));
	if (!read.ok) return refuse(read.errors);
	const trip = read.trip;
	if (fieldOnly(locals) && trip.drivenBy !== locals.user!.id)
		return refuse({ driven_by: "A trip you drove. Someone with Full records anyone else's." });
	const worked = await legsFor(trip);
	if ('refused' in worked) return worked.refused;

	try {
		const made = await asUser(locals.user!.id, async (tx) => {
			const row = await tx
				.insertInto('trip')
				.values({
					...tripColumns(trip),
					client_uuid: trip.clientUuid,
					created_by: locals.user!.id
				})
				.onConflict((oc) => oc.columns(['created_by', 'client_uuid']).doNothing())
				.returning('id')
				.executeTakeFirst();
			// A repeat is the trip already there, answered as if just written.
			if (!row) {
				const was = await tx
					.selectFrom('trip')
					.select('id')
					.where('client_uuid', '=', trip.clientUuid)
					.where('created_by', '=', locals.user!.id)
					.executeTakeFirstOrThrow();
				return { id: was.id, repeat: true };
			}
			await writeStops(tx, row.id, trip, worked);
			await writeRiders(tx, row.id, trip.riders);
			// Its legs go on their clients' drafts (#lib/server/work).
			await placeWork(tx, await clientsOf(tx, row.id), businessToday());
			return { id: row.id, repeat: false };
		});
		return Response.json({ id: made.id }, { status: made.repeat ? 200 : 201 });
	} catch (err) {
		const refused = refuseTrip(err);
		if (refused) return refused;
		throw err;
	}
};
