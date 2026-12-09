import { serviceNamed } from '#lib/server/named.ts';
import { Decimal, sum } from '#lib/decimal.ts';
import type { Leg, TimeLeg } from '#lib/trip-legs.ts';
import { db } from './db/index.ts';
import { fieldOnly } from './mine.ts';
import { moneyPlaces } from './business.ts';
import { loadCatalogue } from './valuation/load.ts';
import { freeing, loadRadii, roundTrips } from './valuation/radius.ts';
import { legTimePay, legVehiclePay, legWorth } from './valuation/misc.ts';
import { ruleOn } from './valuation/pay.ts';

/**
 * The services charged by the mile, which a trip's legs bill as: Mileage,
 * reckon's own and always offered, first, then any the business added.
 */
export const mileServices = () =>
	db
		.selectFrom('service')
		.select(['id', 'name', 'reckons_own', 'active'])
		.where('unit', '=', 'mile')
		.where('active', '=', true)
		.orderBy((eb) => eb('reckons_own', 'is', null))
		.orderBy('name')
		.execute();

/**
 * The service a trip's billed legs bill as: the one asked for, else the one
 * its vehicle names, else Mileage. A refusal, in words, when the one asked for
 * is not charged by the mile, or is retired -- unless it is the one a saved
 * trip being changed bills already (`kept`): what it billed keeps its service,
 * as a vehicle retired since is still the one it was driven in.
 */
export async function mileServiceFor(
	asked: string | null,
	vehicleId: string | null,
	kept: string | null = null
): Promise<{ id: string } | { why: string }> {
	// By its id, or by the uuid a phone made for one added there (#lib/server/named).
	if (asked) {
		asked = await serviceNamed(asked);
		if (asked === kept) return { id: asked };
		const s = await db
			.selectFrom('service')
			.select(['name', 'unit', 'active'])
			.where('id', '=', asked)
			.executeTakeFirst();
		if (!s) return { why: 'That service no longer exists.' };
		if (s.unit !== 'mile') return { why: `${s.name} is not charged by the mile.` };
		if (!s.active) return { why: `${s.name} is retired, and no longer chosen for new work.` };
		return { id: asked };
	}
	// One charged by the mile and offered, the database says (a_vehicle_bills_by_the_mile).
	const own = vehicleId
		? await db
				.selectFrom('vehicle')
				.select('mile_service_id')
				.where('id', '=', vehicleId)
				.executeTakeFirst()
		: undefined;
	if (own?.mile_service_id) return { id: own.mile_service_id };
	const mileage = await db
		.selectFrom('service')
		.select('id')
		.where('reckons_own', '=', 'mileage')
		.executeTakeFirstOrThrow();
	return { id: mileage.id };
}

/**
 * The service a saved trip's miles bill as now, which a change of it keeps
 * though it is retired since -- for whoever may change the trip: someone with
 * Field only one they drove and recorded (#lib/access). Every leg of its miles
 * bills as the one service.
 */
export async function keptService(tripId: string, locals: App.Locals): Promise<string | null> {
	const me = locals.user!.id;
	const leg = await db
		.selectFrom('trip_leg')
		.innerJoin('trip', 'trip.id', 'trip_leg.trip_id')
		.select('trip_leg.service_id')
		.where('trip_leg.trip_id', '=', tripId)
		.where('trip_leg.miles', 'is not', null)
		.where('trip_leg.service_id', 'is not', null)
		.$if(fieldOnly(locals), (q) =>
			q.where('trip.driven_by', '=', me).where('trip.created_by', '=', me)
		)
		.executeTakeFirst();
	return leg?.service_id ?? null;
}

/** Drive time, reckon's own, which a trip's time bills as and pays by. */
export const driveTimeId = async () =>
	(
		await db
			.selectFrom('service')
			.select('id')
			.where('reckons_own', '=', 'drive_time')
			.executeTakeFirstOrThrow()
	).id;

/**
 * What a trip's legs bill, and what each pays -- its miles the vehicle it was
 * driven in, its time everyone in the vehicle, at the head count -- before the
 * trip is saved: the valuation's own functions, so the figures the form shows
 * are the ones the saved trip will have.
 */
export async function tripWorth(input: {
	travelledOn: string;
	vehicleId: string | null;
	drivenBy: string;
	/** Everyone else in the vehicle. */
	riders: readonly string[];
	serviceId: string | null;
	legs: readonly Leg[];
	timeLegs: readonly TimeLeg[];
}) {
	const [{ services, prices, rules, people }, places, vehicle, drive, radii, trips] =
		await Promise.all([
			loadCatalogue(db),
			moneyPlaces(),
			input.vehicleId
				? db
						.selectFrom('vehicle')
						.select('owner_id as ownerId')
						.where('id', '=', input.vehicleId)
						.executeTakeFirst()
						.then((r) => r ?? null)
				: Promise.resolve(null),
			input.timeLegs.length ? driveTimeId() : Promise.resolve(null),
			loadRadii(db),
			roundTrips(
				db,
				input.legs.map((l) => l.siteId)
			)
		]);
	// A client's site inside the free radius on the day bills nothing for the
	// drives it caused, its miles or its time (#lib/server/valuation/radius).
	const freedBy = freeing(radii, trips);
	const zero = Decimal.ZERO.round(places);
	const owner = vehicle?.ownerId
		? { id: vehicle.ownerId, roleId: people.find((p) => p.id === vehicle.ownerId)?.roleId ?? null }
		: null;
	const legs = input.legs.map((l) => {
		const leg = {
			serviceId: l.entityId ? input.serviceId : null,
			entityId: l.entityId,
			miles: l.miles
		};
		const w = legWorth(leg, input.travelledOn, services, prices, places);
		const free = freedBy(l, input.travelledOn);
		const billed = l.entityId && !free ? w.billed : zero;
		const paid = legVehiclePay(
			leg,
			billed,
			input.travelledOn,
			vehicle ? { owner } : null,
			rules,
			places
		);
		const rule =
			owner && l.entityId && input.serviceId
				? ruleOn(rules, input.serviceId, owner, l.entityId, 'vehicle', input.travelledOn)
				: null;
		return {
			billed: billed?.toFixed(places) ?? null,
			paid: paid?.toFixed(places) ?? null,
			rate: l.entityId ? (w.rate?.toString() ?? null) : null,
			rule,
			free
		};
	});
	// The rate and the rule, said once where every billed leg shares them.
	const billedLegs = legs.filter((l, k) => input.legs[k].entityId);
	const rates = [...new Set(billedLegs.map((l) => l.rate))];
	const used = [...new Set(billedLegs.map((l) => l.rule))];
	const billed = legs.every((l) => l.billed !== null) ? sum(legs.map((l) => l.billed)) : null;
	const paid = vehicle && legs.every((l) => l.paid !== null) ? sum(legs.map((l) => l.paid)) : null;

	// Its time: billed as Drive time to whoever caused each drive, at the head
	// count, and paid to everyone in the vehicle -- whoever drove, then each
	// rider -- by their own rule, a client's drive or nobody's.
	const aboard = [input.drivenBy, ...input.riders].map((id) => ({
		id,
		roleId: people.find((p) => p.id === id)?.roleId ?? null
	}));
	const time = drive
		? input.timeLegs.map((l) => {
				const leg = { serviceId: drive, entityId: l.entityId, miles: null, seconds: l.seconds };
				const w = legWorth(leg, input.travelledOn, services, prices, places, aboard.length);
				const free = freedBy(l, input.travelledOn);
				const billed = l.entityId && !free ? w.billed : zero;
				const each = aboard.map((p) => ({
					paid: legTimePay(leg, billed, input.travelledOn, p, rules, places),
					rule: ruleOn(rules, drive, p, l.entityId, 'time', input.travelledOn)
				}));
				return {
					billed: billed?.toFixed(places) ?? null,
					paid: each.every((e) => e.paid !== null) ? sum(each.map((e) => e.paid)) : null,
					each,
					rate: l.entityId ? (w.rate?.toString() ?? null) : null,
					free
				};
			})
		: [];
	const timeRates = [
		...new Set(time.filter((_, k) => input.timeLegs[k].entityId).map((l) => l.rate))
	];
	const timeBilled = time.every((l) => l.billed !== null) ? sum(time.map((l) => l.billed)) : null;
	const timePaid = time.every((l) => l.paid !== null) ? sum(time.map((l) => l.paid)) : null;
	// What each of them is paid for it, and the rule, said where one set all of it.
	const paidEach = aboard.map((p, k) => {
		const pays = time.map((l) => l.each[k].paid);
		const used = [...new Set(time.map((l) => l.each[k].rule))];
		return {
			id: p.id,
			paid: pays.every((x) => x !== null) ? sum(pays).toFixed(places) : null,
			rule:
				used.length === 1 && used[0]
					? { pays_for: used[0].paysFor, method: used[0].method, amount: used[0].amount }
					: null
		};
	});
	// What is kept: all it bills, less what it pays the vehicle -- nothing where
	// none is recorded -- and everyone in it. Not known while any of it is not.
	const allBilled = billed && timeBilled ? billed.add(timeBilled) : null;
	const vehiclePaid = vehicle ? paid : Decimal.ZERO;
	const allPaid = vehiclePaid && timePaid ? vehiclePaid.add(timePaid) : null;
	return {
		legs: legs.map((l) => ({ billed: l.billed, paid: l.paid, free: l.free })),
		rate: rates.length === 1 ? rates[0] : null,
		rule:
			used.length === 1 && used[0]
				? { pays_for: used[0].paysFor, method: used[0].method, amount: used[0].amount }
				: null,
		billed: billed?.toFixed(places) ?? null,
		paid: paid?.toFixed(places) ?? null,
		time: time.length
			? {
					legs: time.map((l) => ({
						billed: l.billed,
						paid: l.paid?.toFixed(places) ?? null,
						free: l.free
					})),
					seconds: input.timeLegs.reduce((n, l) => n + l.seconds, 0),
					/** How many were in the vehicle, which its time bills for. */
					heads: aboard.length,
					rate: timeRates.length === 1 ? timeRates[0] : null,
					people: paidEach,
					billed: timeBilled?.toFixed(places) ?? null,
					paid: timePaid?.toFixed(places) ?? null
				}
			: null,
		kept: allBilled && allPaid ? allBilled.sub(allPaid).toFixed(places) : null
	};
}
