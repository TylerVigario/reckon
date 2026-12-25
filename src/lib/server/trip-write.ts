import { sql } from 'kysely';
import { asReckon, type Reader, type Tx } from './db/index.ts';
import { pgError, refuse, refuseIfTheDatabaseSaidSo } from './field-errors.ts';
import type { TripInput } from './trip-input.ts';
import { driveTimeId, mileServiceFor } from './trip-worth.ts';
import {
	driveSeconds,
	legsOf,
	timeLegsOf,
	withRoute,
	type Leg,
	type TimeLeg
} from '#lib/trip-legs.ts';
import { routeOf as routeFor } from './routes.ts';
import { waypointsOf } from './trips.ts';
import { knownZone } from './zones.ts';

const routeOf = async (trip: TripInput) => {
	const points = await waypointsOf(trip);
	return points ? ((await routeFor(points))?.miles ?? null) : null;
};

/**
 * Writing a trip, new or changed (#routes/api/trips): its legs worked out by
 * #lib/trip-legs from what was sent -- a leg of each drive's miles for each
 * client it went to, billed as the trip's service charged by the mile, and,
 * where the drive's time was recorded, a leg of its time beside it, billed as
 * Drive time -- and the stops, who each was for, when each was reached and
 * left, the legs, and who rode in it beside whoever drove, written under the
 * trip.
 */

/** Each foreign key a trip can break, and what it means to the person recording it. */
const GONE: Record<string, [field: string, why: string]> = {
	trip_driven_by_fkey: ['driven_by', 'That person no longer exists.'],
	trip_rider_user_id_fkey: ['riders', 'Somebody in it no longer exists.'],
	trip_vehicle_id_fkey: ['vehicle_id', 'That vehicle no longer exists.'],
	trip_stop_site_id_fkey: ['stops', 'A site on it no longer exists.'],
	trip_stop_client_entity_id_fkey: ['stops', 'A client on it no longer exists.'],
	trip_stop_client_site_is_the_clients: ['stops', "A site on it is no longer that client's."],
	trip_leg_service_id_fkey: ['service_id', 'That service no longer exists.']
};

const FIELDS = [
	'travelled_on',
	'driven_by',
	'riders',
	'vehicle_id',
	'service_id',
	'start_address',
	'end_address',
	'odometer_start',
	'odometer_end',
	'note',
	'stops',
	'drives',
	'departed_at',
	'arrived_at',
	'zone',
	'times'
];

/** What the database said, as a refusal a person can act on, or null to rethrow. */
export function refuseTrip(err: unknown): Response | null {
	const pg = pgError(err);
	const gone = pg.code === '23503' ? GONE[pg.constraint ?? ''] : undefined;
	if (gone) return refuse({ [gone[0]]: gone[1] });
	return refuseIfTheDatabaseSaidSo(err, FIELDS, 'trip');
}

/** A trip's legs as they are written: its miles, its time, and what each bills as. */
export type Worked = {
	legs: Leg[];
	timeLegs: TimeLeg[];
	/** What its billed miles bill as; null when no leg is anyone's. */
	serviceId: string | null;
	/** Drive time, which its time bills as and pays by; null when no drive's time was recorded. */
	driveTimeId: string | null;
};

/**
 * The trip's legs, and the services they bill as -- or why there are none. A
 * drive whose miles were an estimate -- the phone had no signal, or Google no
 * answer -- takes Google's route now, if Google answers. A drive takes the
 * time between leaving one place and reaching the next, where both were
 * recorded, read in the zone the trip says. A saved trip being changed keeps
 * the service its miles bill as (`kept`), though retired since
 * (#lib/server/trip-worth).
 */
export async function legsFor(
	trip: TripInput,
	kept: string | null = null
): Promise<Worked | { refused: Response }> {
	if (trip.zone !== null && (await knownZone(trip.zone)) === null)
		return { refused: refuse({ zone: 'Not a time zone.' }) };
	const drives = trip.drives.some((d) => d.estimated)
		? withRoute(trip.drives, await routeOf(trip))
		: trip.drives;
	const legs = legsOf(trip.stops, drives);
	const timeLegs = timeLegsOf(legs, driveSeconds(trip.times));
	const driveTime = timeLegs.length ? await driveTimeId() : null;
	if (!legs.some((l) => l.entityId))
		return { legs, timeLegs, serviceId: null, driveTimeId: driveTime };
	const s = await mileServiceFor(trip.serviceId, trip.vehicleId, kept);
	if ('why' in s) return { refused: refuse({ service_id: s.why }) };
	return { legs, timeLegs, serviceId: s.id, driveTimeId: driveTime };
}

/** The trip's own columns, from what was sent. */
export const tripColumns = (trip: TripInput) => ({
	travelled_on: trip.travelledOn,
	driven_by: trip.drivenBy,
	vehicle_id: trip.vehicleId,
	note: trip.note,
	odometer_start: trip.odometerStart,
	odometer_end: trip.odometerEnd,
	start_address: trip.startAddress,
	end_address: trip.endAddress,
	departed_at: trip.times.departed,
	arrived_at: trip.times.arrived,
	zone: trip.zone
});

/**
 * Writes a trip's stops, who each was for, and its legs of miles and of time,
 * under it: a new trip's, or a changed one's in place of what it had. A leg
 * still there -- the same client's miles, or time, to the same site -- keeps
 * its row, in the order they come, so the line drawn from it follows it
 * (#lib/server/work) and one kept off a draft stays off. A leg no longer there
 * goes, its line on a draft with it.
 */
export async function writeStops(tx: Tx, tripId: string, trip: TripInput, worked: Worked) {
	const { legs, timeLegs, serviceId, driveTimeId } = worked;
	const had = await tx
		.selectFrom('trip_leg')
		.select(['id', 'entity_id', 'site_id', 'miles'])
		.where('trip_id', '=', tripId)
		.orderBy('seq')
		.execute();
	const keyOf = (l: { time: boolean; entity_id: string | null; site_id: string | null }) =>
		`${l.time ? 'time' : 'miles'}:${l.entity_id}:${l.site_id}`;
	const kept = new Map<string, string[]>();
	for (const l of had) {
		const key = keyOf({ ...l, time: l.miles === null });
		kept.set(key, [...(kept.get(key) ?? []), l.id]);
	}
	// Let go of the stops they went to, and of their places in order, while the
	// trip's stops are written again.
	if (had.length)
		await tx
			.updateTable('trip_leg')
			.set({ to_stop_id: null, seq: sql<number>`-seq` })
			.where('trip_id', '=', tripId)
			.execute();
	await tx.deleteFrom('trip_stop').where('trip_id', '=', tripId).execute();
	const stops = await tx
		.insertInto('trip_stop')
		.values(
			trip.stops.map((s, i) => ({
				trip_id: tripId,
				seq: i + 1,
				site_id: s.siteId,
				address: s.address,
				arrived_at: trip.times.stops[i]?.arrived ?? null,
				departed_at: trip.times.stops[i]?.departed ?? null
			}))
		)
		.returning(['id', 'seq'])
		.execute();
	const ids = stops.sort((a, b) => a.seq - b.seq).map((s) => s.id);
	const clients = trip.stops.flatMap((s, i) =>
		s.visits.map((v) => ({
			trip_stop_id: ids[i],
			entity_id: v.entityId,
			site_id: v.siteId,
			asked_there: v.askedThere
		}))
	);
	if (clients.length) await tx.insertInto('trip_stop_client').values(clients).execute();
	const toStop = (drive: number) => (drive < ids.length ? ids[drive] : null);
	const rows = [
		...legs.map((l, k) => ({
			trip_id: tripId,
			seq: k + 1,
			miles: l.miles,
			entity_id: l.entityId,
			site_id: l.siteId,
			rule: l.rule,
			service_id: l.entityId ? serviceId : null,
			to_stop_id: toStop(l.drive)
		})),
		// Time pays everyone in the vehicle, a client's or nobody's, so every leg of it
		// names Drive time.
		...timeLegs.map((l, k) => ({
			trip_id: tripId,
			seq: legs.length + k + 1,
			seconds: l.seconds,
			entity_id: l.entityId,
			site_id: l.siteId,
			rule: l.rule,
			service_id: driveTimeId,
			to_stop_id: toStop(l.drive)
		}))
	];
	const fresh = [];
	for (const r of rows) {
		const id = kept
			.get(keyOf({ time: !('miles' in r), entity_id: r.entity_id, site_id: r.site_id }))
			?.shift();
		if (!id) fresh.push(r);
		else
			await tx
				.updateTable('trip_leg')
				.set({ miles: null, seconds: null, ...r })
				.where('id', '=', id)
				.execute();
	}
	const gone = [...kept.values()].flat();
	if (gone.length) {
		await asReckon(tx, () =>
			tx.deleteFrom('invoice_line').where('trip_leg_id', 'in', gone).execute()
		);
		await tx.deleteFrom('trip_leg').where('id', 'in', gone).execute();
	}
	if (fresh.length) await tx.insertInto('trip_leg').values(fresh).execute();
}

/** The clients a trip's legs are for, as they are now: whose work it is. */
export async function clientsOf(tx: Reader, tripId: string): Promise<string[]> {
	const rows = await tx
		.selectFrom('trip_leg')
		.select('entity_id')
		.distinct()
		.where('trip_id', '=', tripId)
		.where('entity_id', 'is not', null)
		.execute();
	return rows.map((r) => r.entity_id!);
}

/**
 * Who rode in a trip beside whoever drove it, as a team entry's crew is
 * written. A change takes them all off before the trip changes, since its new
 * driver may have been riding (a_driver_is_not_a_rider), and puts them back
 * after.
 */
export async function writeRiders(tx: Reader, tripId: string, riders: readonly string[]) {
	if (riders.length)
		await tx
			.insertInto('trip_rider')
			.values(riders.map((r) => ({ trip_id: tripId, user_id: r })))
			.execute();
}

/**
 * Whether a trip is settled, and how: any of its legs on an invoice gone out,
 * which leaves it as billed -- on a draft, its lines follow it -- or in a payment -- its miles to its vehicle's owner
 * (0026), or its time to anyone in it -- which leaves it as paid. Null
 * while it is neither, and may change.
 */
export async function settled(tx: Reader, tripId: string): Promise<'billed' | 'paid' | null> {
	const row = await tx
		.selectNoFrom((eb) => [
			eb
				.exists(
					eb
						.selectFrom('invoice_line as il')
						.innerJoin('trip_leg as l', 'l.id', 'il.trip_leg_id')
						.innerJoin('invoice as i', 'i.id', 'il.invoice_id')
						.select(eb.lit(1).as('one'))
						.where('l.trip_id', '=', tripId)
						.where('i.status', '<>', 'draft')
				)
				.as('billed'),
			eb
				.exists(
					eb
						.selectFrom('person_payment_item as i')
						.select(eb.lit(1).as('one'))
						.where((eb) =>
							eb.or([eb('i.trip_id', '=', tripId), eb('i.drive_trip_id', '=', tripId)])
						)
				)
				.as('paid')
		])
		.executeTakeFirstOrThrow();
	return row.billed ? 'billed' : row.paid ? 'paid' : null;
}

/**
 * Whether a trip's miles are in a payment, to whoever owns what it was driven
 * in: then its vehicle stands with them. Until then it can be named or put
 * right, though the trip is otherwise settled, since it says whom its miles
 * pay back and nothing of what they billed.
 */
export const milesPaid = async (tx: Reader, tripId: string): Promise<boolean> =>
	!!(await tx
		.selectFrom('person_payment_item')
		.select('id')
		.where('trip_id', '=', tripId)
		.limit(1)
		.executeTakeFirst());

/** What a trip whose miles are paid says when somebody tries to change its vehicle. */
export const MILES_PAID = 'Its miles are in a payment, so its vehicle stays as it was paid.';

/** What a settled trip says when somebody tries to change or remove it. */
export const SETTLED = {
	billed: 'It is on an invoice, so it stays as it was billed.',
	paid: 'It is in a payment, so it stays as it was paid.'
} as const;
