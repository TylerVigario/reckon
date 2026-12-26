import { error } from '@sveltejs/kit';
import { jsonArrayFrom } from 'kysely/helpers/postgres';
import { Decimal, Ratio, sum } from '#lib/decimal.ts';
import { db } from '#lib/server/db/index.ts';
import { riderNames, ridersOf, townsOf } from '#lib/server/trips.ts';
import { loadCatalogue, valueLegs } from '#lib/server/valuation/load.ts';
import { billedAmount, jobRate, priceOn } from '#lib/server/valuation/pricing.ts';
import { ruleOn } from '#lib/server/valuation/pay.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { everyVehicle } from '#lib/server/vehicles.ts';
import { UUID } from '#lib/field-rules.ts';
import { fieldOnly } from '#lib/server/mine.ts';
import { refusedForAccess } from '#lib/server/refused.ts';
import { isOfflineCopy } from '#lib/offline-copy.ts';
import type { PageServerLoad } from './$types';

/**
 * One drive, and how its miles and its time were handed to clients.
 *
 * The second tile is the point of the screen: what these legs bill, against
 * what a full round trip each would have billed. On the seeded trip that is
 * the difference between 57 miles and 70.
 *
 * Each leg of miles shows beside it the leg of the same drive's time for the
 * same client, where its times were recorded: its time bills as Drive time at
 * the head count, and all of it pays everyone in the vehicle, a client's drive
 * or nobody's.
 *
 * Someone with Field sees a trip they drove or rode in (#lib/access), and what
 * it paid only themselves: what its vehicle paid where the vehicle is theirs,
 * and what they were paid for the drive. Another's pay is theirs to see. What
 * the business kept is not shown them.
 *
 * KEPT FOR NO SIGNAL (#lib/offline-copy), it is the drive -- its stops, its
 * times, its legs and their miles -- to be put right on the road: what it
 * bills, what it pays, and what was kept need a connection.
 */
export const load: PageServerLoad = async ({ params, locals, route, request, url }) => {
	if (!UUID.test(params.id)) error(404, 'no such trip');

	const found = await db
		.selectFrom('trip')
		.leftJoin('user', 'user.id', 'trip.driven_by')
		.leftJoin('vehicle', 'vehicle.id', 'trip.vehicle_id')
		.leftJoin('user as owner', 'owner.id', 'vehicle.owner_id')
		.select((eb) => [
			'trip.id',
			'trip.travelled_on',
			'user.name as driver',
			townsOf(eb.ref('trip.id')).as('stops'),
			'trip.start_address',
			'trip.end_address',
			'trip.note',
			'trip.odometer_start',
			'trip.odometer_end',
			'trip.departed_at',
			'trip.arrived_at',
			'trip.zone',
			// On an invoice gone out, it stays as billed; on a draft, its lines
			// follow it (#lib/server/work).
			eb
				.exists(
					eb
						.selectFrom('invoice_line as il')
						.innerJoin('trip_leg as l', 'l.id', 'il.trip_leg_id')
						.innerJoin('invoice as i', 'i.id', 'il.invoice_id')
						.select(eb.lit(1).as('one'))
						.whereRef('l.trip_id', '=', 'trip.id')
						.where('i.status', '<>', 'draft')
				)
				.$castTo<boolean>()
				.as('invoiced'),
			eb
				.exists(
					eb
						.selectFrom('invoice_line as il')
						.innerJoin('trip_leg as l', 'l.id', 'il.trip_leg_id')
						.innerJoin('invoice as i', 'i.id', 'il.invoice_id')
						.select(eb.lit(1).as('one'))
						.whereRef('l.trip_id', '=', 'trip.id')
						.where('i.status', '=', 'draft')
				)
				.$castTo<boolean>()
				.as('on_draft'),
			eb
				.exists(
					eb
						.selectFrom('person_payment_item as i')
						.select(eb.lit(1).as('one'))
						.where((eb) =>
							eb.or([
								eb('i.trip_id', '=', eb.ref('trip.id')),
								eb('i.drive_trip_id', '=', eb.ref('trip.id'))
							])
						)
				)
				.$castTo<boolean>()
				.as('paid_for'),
			// Its miles paid to whoever owns the vehicle, which then stands with them.
			eb
				.exists(
					eb
						.selectFrom('person_payment_item as i')
						.select(eb.lit(1).as('one'))
						.whereRef('i.trip_id', '=', 'trip.id')
				)
				.$castTo<boolean>()
				.as('miles_paid'),
			'trip.vehicle_id',
			'vehicle.name as vehicle',
			'vehicle.retired_on as vehicle_retired_on',
			'vehicle.owner_id',
			'owner.name as owner',
			'trip.driven_by',
			ridersOf(eb.ref('trip.id')).as('riders'),
			riderNames(eb.ref('trip.id')).as('rider_names'),
			'trip.created_by'
		])
		.where('trip.id', '=', params.id)
		.executeTakeFirst();
	const field = fieldOnly(locals);
	const me = locals.user!.id;
	if (!found) error(404, 'no such trip');
	if (field && found.driven_by !== me && !found.riders.includes(me)) {
		await refusedForAccess({ locals, route, request });
		error(404, 'no such trip');
	}

	const [stops, rows] = await Promise.all([
		// Each stop, and who it was for there (0025): two clients at one address
		// are one stop, named by the address.
		db
			.selectFrom('trip_stop as ts')
			.leftJoin('site as si', 'si.id', 'ts.site_id')
			.select((eb) => [
				'ts.seq',
				'ts.arrived_at',
				'ts.departed_at',
				'si.display as site',
				eb(eb('si.street', '||', ', '), '||', eb.ref('si.city'))
					.$castTo<string | null>()
					.as('street'),
				'ts.address',
				jsonArrayFrom(
					eb
						.selectFrom('trip_stop_client as c')
						.innerJoin('entity as ce', 'ce.id', 'c.entity_id')
						.leftJoin('site as cs', 'cs.id', 'c.site_id')
						.select(['ce.name', 'cs.label as site', 'c.asked_there'])
						.whereRef('c.trip_stop_id', '=', 'ts.id')
						.orderBy('c.asked_there')
						.orderBy('ce.name')
						.orderBy('ce.id')
				).as('clients')
			])
			.where('ts.trip_id', '=', params.id)
			.orderBy('ts.seq')
			.execute(),
		db
			.selectFrom('trip_leg as tl')
			.leftJoin('entity as e', 'e.id', 'tl.entity_id')
			.leftJoin('site as si', 'si.id', 'tl.site_id')
			.select([
				'tl.id',
				'tl.seq',
				'e.name as who',
				'tl.rule',
				'tl.miles',
				'tl.seconds',
				'tl.to_stop_id as toStop',
				'tl.service_id as serviceId',
				'tl.entity_id as entityId',
				'tl.site_id as siteId',
				'si.round_trip_miles as roundTripMiles'
			])
			.where('tl.trip_id', '=', params.id)
			.orderBy('tl.seq')
			.execute()
	]);

	const travelledOn = found.travelled_on;
	// Everyone in the vehicle: whoever drove, then each rider.
	const aboard = [found.driven_by, ...found.riders];
	const [worth, { services, prices, rules, people }, places] = await Promise.all([
		valueLegs(
			db,
			rows.map((l) => ({
				...l,
				travelledOn,
				vehicleId: found.vehicle_id,
				vehicleOwnerId: found.owner_id,
				aboard
			}))
		),
		loadCatalogue(db),
		moneyPlaces()
	]);

	// What each client would have been charged driving out and back alone,
	// which is what most systems would have billed -- at the same service and
	// price its leg bills at, and nothing inside the free radius, where its
	// leg is free alone too.
	const mileRows = rows.filter((l) => l.miles !== null);
	const timeRows = rows.filter((l) => l.seconds !== null);
	const alone = new Map<string, Decimal | null>();
	for (const l of mileRows) {
		if (l.entityId === null || l.siteId === null || l.serviceId === null) continue;
		const key = `${l.siteId}:${l.entityId}:${l.serviceId}`;
		if (alone.has(key)) continue;
		const service = services.get(l.serviceId);
		const rate = jobRate(priceOn(prices, l.serviceId, l.entityId, travelledOn), 1);
		alone.set(
			key,
			worth.get(l.id)?.free
				? Decimal.ZERO.round(places)
				: service && l.roundTripMiles !== null
					? billedAmount(service, rate, Ratio.of(l.roundTripMiles), places)
					: null
		);
	}
	const roundTrips = [...alone.values()].filter((x): x is Decimal => x !== null);

	// What the vehicle was paid: known only when every leg's pay is. The rule is
	// said when one rule paid every leg the owner was paid for.
	const billed = sum(mileRows.map((l) => worth.get(l.id)?.billed ?? null));
	const pays = mileRows.map((l) => worth.get(l.id)?.paid ?? null);
	const paid = pays.every((x) => x !== null) ? sum(pays) : null;
	const payee = found.owner_id && {
		id: found.owner_id,
		roleId: people.find((p) => p.id === found.owner_id)?.roleId ?? null
	};
	const used = payee
		? [
				...new Set(
					mileRows
						.filter((l) => l.serviceId && l.entityId)
						.map((l) => ruleOn(rules, l.serviceId!, payee, l.entityId, 'vehicle', travelledOn))
				)
			]
		: [];
	const rule =
		used.length === 1 && used[0]
			? { pays_for: used[0].paysFor, method: used[0].method, amount: used[0].amount }
			: null;

	// Its time: what it bills as Drive time, at the head count, and what it
	// pays each person in the vehicle, known only when every leg's pay is.
	// The riders' ids and names come in the same order, by name.
	const nameOf = (id: string) =>
		id === found.driven_by
			? (found.driver ?? '')
			: (found.rider_names[found.riders.indexOf(id)] ?? '');
	const timeBilled = sum(timeRows.map((l) => worth.get(l.id)?.billed ?? null));
	const each = aboard.map((u) => {
		const pays = timeRows.map(
			(l) => worth.get(l.id)?.each.find((e) => e.userId === u)?.paid ?? null
		);
		const person = { id: u, roleId: people.find((p) => p.id === u)?.roleId ?? null };
		const used = [
			...new Set(
				timeRows.map((l) => ruleOn(rules, l.serviceId!, person, l.entityId, 'time', travelledOn))
			)
		];
		return {
			id: u,
			name: nameOf(u),
			drove: u === found.driven_by,
			paid: pays.every((x) => x !== null) ? sum(pays) : null,
			rule:
				used.length === 1 && used[0]
					? { pays_for: used[0].paysFor, method: used[0].method, amount: used[0].amount }
					: null
		};
	});
	const timePaid = each.every((e) => e.paid !== null) ? sum(each.map((e) => e.paid)) : null;
	const drive = timeRows.length
		? {
				seconds: timeRows.reduce((n, l) => n + (l.seconds ?? 0), 0),
				heads: aboard.length,
				billed: timeBilled.toFixed(places),
				// All of it, but not to someone with Field when anyone else was in it:
				// it would tell them what the others were paid.
				paid: field && aboard.length > 1 ? null : (timePaid?.toFixed(places) ?? null),
				// What each was paid is theirs: someone with Field sees only their own.
				people: each.map((e) => {
					const withheld = field && e.id !== me;
					return {
						id: e.id,
						name: e.name,
						drove: e.drove,
						paid: withheld ? null : (e.paid?.toFixed(places) ?? null),
						rule: withheld ? null : e.rule,
						withheld
					};
				})
			}
		: null;
	// What it pays out: the vehicle, not known until it is named, and everyone in it.
	const paidOut = paid && timePaid ? paid.add(timePaid) : null;

	// Another person's vehicle pay is theirs, not Field's to see.
	const withheld = field && found.owner_id !== null && found.owner_id !== me;
	const {
		driven_by: _driver,
		created_by,
		riders: _riders,
		rider_names: riderNamed,
		...shown
	} = found;
	// How much of it is free, inside the free radius on the day: the radius,
	// and the miles it frees, every leg's or some.
	const freeRows = rows.filter((l) => worth.get(l.id)?.free);
	const freeMiles = sum(freeRows.map((l) => l.miles));
	const free = freeRows.length
		? {
				radius: worth.get(freeRows[0].id)!.free!,
				miles: freeMiles.toFixed(2),
				all: freeRows.length === rows.filter((l) => l.entityId).length
			}
		: null;
	const trip = {
		...shown,
		/** Who rode in it beside whoever drove, A to Z. */
		riders: riderNamed,
		miles: sum(mileRows.map((l) => l.miles)).toFixed(2),
		billed: billed.toFixed(places),
		round_trips: roundTrips.length ? sum(roundTrips).toFixed(places) : null,
		free,
		paid: withheld ? null : (paid?.toFixed(places) ?? null),
		drive,
		kept: field ? null : paidOut ? billed.add(timeBilled).sub(paidOut).toFixed(places) : null,
		rule: withheld ? null : rule,
		withheld,
		// Whether this person can change it: Field, only one they recorded.
		changeable: !field || created_by === me
	};
	// Each leg of miles, with the leg of its drive's time for the same client.
	const sameDrive = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
		a.toStop === b.toStop && a.entityId === b.entityId;
	const legs = mileRows.map((l) => {
		const time = timeRows.find((t) => sameDrive(t, l)) ?? null;
		return {
			id: l.id,
			seq: l.seq,
			who: l.who,
			rule: l.rule,
			miles: l.miles!,
			value: worth.get(l.id)?.billed?.toString() ?? null,
			// The free radius its client's site is inside, which bills it nothing.
			free: worth.get(l.id)?.free ?? null,
			seconds: time?.seconds ?? null,
			timeValue: time ? (worth.get(time.id)?.billed?.toString() ?? null) : null
		};
	});

	if (isOfflineCopy(url))
		return {
			trip: {
				...trip,
				billed: null,
				round_trips: null,
				free: null,
				paid: null,
				kept: null,
				rule: null,
				drive: drive && {
					...drive,
					billed: null,
					paid: null,
					people: drive.people.map((p) => ({ ...p, paid: null, rule: null }))
				}
			},
			stops,
			legs: legs.map((l) => ({ ...l, value: null, timeValue: null, free: null })),
			vehicles: null,
			offline: true,
			as_of: new Date().toISOString()
		};
	// Billed or paid, the trip stays as it was, but for what it was driven in:
	// that can be named, or put right, until its miles are paid.
	const settled = found.invoiced || found.paid_for;
	const vehicles = settled && trip.changeable && !found.miles_paid ? await everyVehicle() : null;
	return { trip, stops, legs, vehicles, offline: false, as_of: new Date().toISOString() };
};
