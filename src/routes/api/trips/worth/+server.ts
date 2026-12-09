import { refuse } from '#lib/server/field-errors.ts';
import { readTrip } from '#lib/server/trip-input.ts';
import { keptService, mileServiceFor, tripWorth } from '#lib/server/trip-worth.ts';
import { driveSeconds, legsOf, timeLegsOf } from '#lib/trip-legs.ts';
import { readBody } from '#lib/json.ts';
import { db } from '#lib/server/db/index.ts';
import { fieldOnly } from '#lib/server/mine.ts';
import { UUID } from '#lib/field-rules.ts';
import type { RequestHandler } from './$types';

/**
 * What a trip not yet saved comes to: what each leg bills, what its miles pay
 * the vehicle it was driven in and its time each person in it, and what is
 * kept -- for the trip form, from the same rule and the same valuation the
 * saved trip will have. A change of a saved trip names it (`trip_id`), and its
 * miles keep the service they bill as, though retired since, as they will
 * when it is saved.
 *
 * Someone with Field is not told what another person is paid -- for their
 * vehicle, or for riding in this one -- which is that person's to see, nor what
 * the business keeps (#lib/access). They record only trips they drove, so the
 * driving is theirs.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readBody(request);
	const read = readTrip(body);
	if (!read.ok) return refuse(read.errors);
	const trip = read.trip;
	const legs = legsOf(trip.stops, trip.drives);
	const changing =
		typeof body?.trip_id === 'string' && UUID.test(body.trip_id) ? body.trip_id : null;
	const service = legs.some((l) => l.entityId)
		? await mileServiceFor(
				trip.serviceId,
				trip.vehicleId,
				changing && (await keptService(changing, locals))
			)
		: null;
	const worth = await tripWorth({
		travelledOn: trip.travelledOn,
		vehicleId: trip.vehicleId,
		drivenBy: trip.drivenBy,
		riders: trip.riders,
		serviceId: service && 'id' in service ? service.id : null,
		legs,
		timeLegs: timeLegsOf(legs, driveSeconds(trip.times))
	});
	if (!fieldOnly(locals)) return Response.json({ ...worth, withheld: false });
	const vehicle = trip.vehicleId
		? await db
				.selectFrom('vehicle')
				.select('owner_id as ownerId')
				.where('id', '=', trip.vehicleId)
				.executeTakeFirst()
		: undefined;
	const me = locals.user!.id;
	const withheld = !!vehicle?.ownerId && vehicle.ownerId !== me;
	// What anyone else in it is paid for the drive is theirs.
	const riders = trip.riders.length > 0;
	return Response.json({
		...worth,
		legs: worth.legs.map((l) => ({ ...l, paid: withheld ? null : l.paid })),
		rule: withheld ? null : worth.rule,
		paid: withheld ? null : worth.paid,
		time: worth.time && {
			...worth.time,
			legs: worth.time.legs.map((l) => ({ ...l, paid: riders ? null : l.paid })),
			people: worth.time.people.map((p) => (p.id === me ? p : { ...p, paid: null, rule: null })),
			paid: riders ? null : worth.time.paid
		},
		kept: null,
		withheld
	});
};
