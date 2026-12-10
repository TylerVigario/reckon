import { db } from '#lib/server/db/index.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { prices } from '#lib/server/catalogue.ts';
import { operatorRow } from '#lib/server/operator.ts';
import type { PageServerLoad } from './$types';

/**
 * Where trips start and end, what a mile is charged at, and how a trip's legs
 * are put to the clients they were driven for. The vehicles are on Vehicles.
 *
 * What a mile is charged at is Mileage's price, and an hour of driving Drive
 * time's -- reckon's own services, each set here: dated, like every other
 * price. What each used to be is its history, and a client's own rate is on
 * its Prices with the rest of its prices. Mileage is what every vehicle bills
 * that names no service of its own. A vehicle that does, and a service the
 * business added that is charged by the mile, is priced on the service's own
 * screen, and its rate is shown here beneath Mileage's.
 *
 * The free radius is how near the base travel bills nothing
 * (#lib/server/valuation/radius): dated as a price is, the one in force, any
 * about to take over, and what it was before.
 */
export const load: PageServerLoad = async () => {
	const today = businessToday();
	const [operator, mileage, driveTime, priced, clients, radii, vehicles] = await Promise.all([
		operatorRow(),
		db
			.selectFrom('service')
			.select(['id', 'name', 'reckons_own'])
			.where('unit', '=', 'mile')
			.where('active', '=', true)
			.orderBy((eb) => eb('reckons_own', 'is', null))
			.orderBy('name')
			.execute(),
		db
			.selectFrom('service')
			.select(['id', 'name'])
			.where('reckons_own', '=', 'drive_time')
			.executeTakeFirstOrThrow(),
		prices(),
		db
			.selectFrom('entity')
			.select(['id', 'name'])
			.where('active', '=', true)
			.orderBy('name')
			.execute(),
		db
			.selectFrom('free_radius')
			.select(['id', 'effective_from', 'miles'])
			.orderBy('effective_from', 'desc')
			.execute(),
		// Those that name a service of their own: retired ones too, which keep it named.
		db
			.selectFrom('vehicle')
			.select(['id', 'name', 'mile_service_id', 'retired_on'])
			.where('mile_service_id', 'is not', null)
			.orderBy((eb) => eb('retired_on', 'is not', null))
			.orderBy('name')
			.execute()
	]);
	// The radius in force is the latest started by today; one later is scheduled.
	const current = radii.find((r) => r.effective_from <= today) ?? null;
	const own = mileage.find((m) => m.reckons_own === 'mileage')!;
	const everyClient = priced.filter(
		(p) => p.client === null && mileage.some((m) => m.id === p.service_id)
	);
	const rates = everyClient.filter((p) => p.service_id === own.id && p.state !== 'superseded');
	const earlier = everyClient.filter(
		(p) => p.service_id === own.id && p.state === 'superseded'
	).length;
	// Each other service charged by the mile, at its rate in force and the one
	// about to take over, and the vehicles that name it.
	const others = mileage
		.filter((m) => m.id !== own.id)
		.map((m) => {
			const its = everyClient.filter((p) => p.service_id === m.id);
			return {
				id: m.id,
				name: m.name,
				current: its.find((p) => p.state === 'current') ?? null,
				scheduled: its.find((p) => p.state === 'scheduled') ?? null,
				vehicles: vehicles.filter((v) => v.mile_service_id === m.id)
			};
		});
	// Drive time's every-client price, in force or about to be, and how many earlier.
	const driving = priced.filter((p) => p.client === null && p.service_id === driveTime.id);
	return {
		operator,
		mileage: { id: own.id, name: own.name },
		// What the rate is changed from: Mileage's every-client price in force.
		current: rates.find((r) => r.state === 'current') ?? null,
		rates,
		earlier,
		others,
		drive: {
			id: driveTime.id,
			name: driveTime.name,
			rates: driving.filter((p) => p.state !== 'superseded'),
			current: driving.find((p) => p.state === 'current') ?? null,
			earlier: driving.filter((p) => p.state === 'superseded').length
		},
		clients,
		radius: {
			current,
			scheduled: radii.filter((r) => r.effective_from > today).reverse(),
			earlier: radii.filter((r) => current && r.effective_from < current.effective_from)
		},
		today
	};
};
