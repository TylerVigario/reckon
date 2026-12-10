import { db } from './db/index.ts';
import { personalToday } from './calendar.ts';
import { operatorRow } from './operator.ts';
import { knownDrives } from './trips.ts';
import { mileServices } from './trip-worth.ts';
import { theTeam } from './choices.ts';

/**
 * What a trip being driven needs (#routes/trips/driving): who drove, in what
 * -- and the service its miles bill as, where it names one -- who else was in
 * it, from the base, and every client's sites, to name each
 * stop as it comes. `me` is whoever is driving it; with Field, the only one
 * who can (#lib/access) -- and anyone on the team can ride with them, as anyone
 * can be on a team entry's crew. Nothing of what a trip bills or pays: that
 * waits for the trip form.
 */
export async function drivingChoices(me: string, field: boolean) {
	const [people, team, vehicles, lastDriven, entities, sites, operator] = await Promise.all([
		db
			.selectFrom('user')
			.select(['id', 'name'])
			.where('active', '=', true)
			.$if(field, (qb) => qb.where('id', '=', me))
			.orderBy('name')
			.execute(),
		theTeam(),
		db
			.selectFrom('vehicle')
			.leftJoin('user', 'user.id', 'vehicle.owner_id')
			.select([
				'vehicle.id',
				'vehicle.name',
				'vehicle.owner_id',
				'user.name as owner',
				'vehicle.mile_service_id'
			])
			.where('vehicle.retired_on', 'is', null)
			.orderBy('vehicle.name')
			.execute(),
		// What each driver last drove: a trip starts in it.
		db
			.selectFrom('trip')
			.distinctOn('driven_by')
			.select(['driven_by as driver', 'vehicle_id as vehicle'])
			.where('vehicle_id', 'is not', null)
			.orderBy('driven_by')
			.orderBy('travelled_on', 'desc')
			.orderBy('created_at', 'desc')
			.execute(),
		db
			.selectFrom('entity')
			.select(['id', 'name'])
			.where('active', '=', true)
			.orderBy('name')
			.execute(),
		db
			.selectFrom('site')
			.innerJoin('entity', 'entity.id', 'site.entity_id')
			.select([
				'site.id',
				'site.entity_id',
				'site.label',
				'site.street',
				'site.city',
				'site.postcode',
				'site.round_trip_miles'
			])
			.where('site.active', '=', true)
			.where('entity.active', '=', true)
			.orderBy('site.label')
			.execute(),
		operatorRow()
	]);
	return {
		me,
		field,
		people,
		team,
		vehicles,
		last: Object.fromEntries(lastDriven.map((l) => [l.driver, l.vehicle])),
		entities,
		sites,
		base: operator?.address ?? null,
		// When this copy was made: a phone with no signal says how old it is.
		as_of: new Date().toISOString()
	};
}

export type DrivingChoices = Awaited<ReturnType<typeof drivingChoices>>;

/**
 * What a trip needs to be written down or changed: what driving it does, and
 * each drive's miles as far as they are known -- the site's round trip from the
 * base, or the same drive as it was last driven -- before anyone types them,
 * and the services its miles can bill as.
 */
export async function tripChoices(me: string, field: boolean) {
	const [choices, known, services] = await Promise.all([
		drivingChoices(me, field),
		knownDrives(),
		mileServices()
	]);
	return { ...choices, today: personalToday(), known, services };
}

export type TripChoices = Awaited<ReturnType<typeof tripChoices>>;
