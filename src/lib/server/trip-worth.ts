import { serviceNamed } from '#lib/server/named.ts';
import { Decimal, sum } from '#lib/decimal.ts';
import type { Leg, TimeLeg } from '#lib/trip-legs.ts';
import { db } from './db/index.ts';
import { moneyPlaces } from './business.ts';
import { loadCatalogue } from './valuation/load.ts';
import { legDriverPay, legVehiclePay, legWorth } from './valuation/misc.ts';
import { ruleOn } from './valuation/pay.ts';

/**
 * The services charged by the mile, which a trip's legs bill as: Mileage,
 * reckon's own and always offered, first, then any the business added.
 */
export const mileServices = () =>
	db
		.selectFrom('service')
		.select(['id', 'name', 'reckons_own'])
		.where('unit', '=', 'mile')
		.where('active', '=', true)
		.orderBy((eb) => eb('reckons_own', 'is', null))
		.orderBy('name')
		.execute();

/**
 * The service a trip's billed legs bill as: the one asked for, or Mileage. A
 * refusal, in words, when the one asked for is not charged by the mile.
 */
export async function mileServiceFor(
	asked: string | null
): Promise<{ id: string } | { why: string }> {
	// By its id, or by the uuid a phone made for one added there (#lib/server/named).
	if (asked) {
		asked = await serviceNamed(asked);
		const services = await mileServices();
		return services.some((s) => s.id === asked)
			? { id: asked }
			: { why: 'That service is not charged by the mile.' };
	}
	const mileage = await db
		.selectFrom('service')
		.select('id')
		.where('reckons_own', '=', 'mileage')
		.executeTakeFirstOrThrow();
	return { id: mileage.id };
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
 * driven in, its time whoever drove it -- before the trip is saved: the
 * valuation's own functions, so the figures the form shows are the ones the
 * saved trip will have.
 */
export async function tripWorth(input: {
	travelledOn: string;
	vehicleId: string | null;
	drivenBy: string;
	serviceId: string | null;
	legs: readonly Leg[];
	timeLegs: readonly TimeLeg[];
}) {
	const [{ services, prices, rules, people }, places, vehicle, drive] = await Promise.all([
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
		input.timeLegs.length ? driveTimeId() : Promise.resolve(null)
	]);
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
		const billed = l.entityId ? w.billed : Decimal.ZERO.round(places);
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
			rule
		};
	});
	// The rate and the rule, said once where every billed leg shares them.
	const billedLegs = legs.filter((l, k) => input.legs[k].entityId);
	const rates = [...new Set(billedLegs.map((l) => l.rate))];
	const used = [...new Set(billedLegs.map((l) => l.rule))];
	const billed = legs.every((l) => l.billed !== null) ? sum(legs.map((l) => l.billed)) : null;
	const paid = vehicle && legs.every((l) => l.paid !== null) ? sum(legs.map((l) => l.paid)) : null;

	// Its time: billed as Drive time to whoever caused each drive, and paid to
	// whoever drove, a client's drive or nobody's.
	const driver = {
		id: input.drivenBy,
		roleId: people.find((p) => p.id === input.drivenBy)?.roleId ?? null
	};
	const time = drive
		? input.timeLegs.map((l) => {
				const leg = { serviceId: drive, entityId: l.entityId, miles: null, seconds: l.seconds };
				const w = legWorth(leg, input.travelledOn, services, prices, places);
				const billed = l.entityId ? w.billed : Decimal.ZERO.round(places);
				return {
					billed: billed?.toFixed(places) ?? null,
					paid:
						legDriverPay(leg, billed, input.travelledOn, driver, rules, places)?.toFixed(places) ??
						null,
					rate: l.entityId ? (w.rate?.toString() ?? null) : null,
					rule: ruleOn(rules, drive, driver, l.entityId, 'time', input.travelledOn)
				};
			})
		: [];
	const timeRates = [
		...new Set(time.filter((_, k) => input.timeLegs[k].entityId).map((l) => l.rate))
	];
	const timeRules = [...new Set(time.map((l) => l.rule))];
	const timeBilled = time.every((l) => l.billed !== null) ? sum(time.map((l) => l.billed)) : null;
	const timePaid = time.every((l) => l.paid !== null) ? sum(time.map((l) => l.paid)) : null;
	// What is kept: all it bills, less what it pays the vehicle -- nothing where
	// none is recorded -- and whoever drove. Not known while any of it is not.
	const allBilled = billed && timeBilled ? billed.add(timeBilled) : null;
	const vehiclePaid = vehicle ? paid : Decimal.ZERO;
	const allPaid = vehiclePaid && timePaid ? vehiclePaid.add(timePaid) : null;
	return {
		legs: legs.map((l) => ({ billed: l.billed, paid: l.paid })),
		rate: rates.length === 1 ? rates[0] : null,
		rule:
			used.length === 1 && used[0]
				? { pays_for: used[0].paysFor, method: used[0].method, amount: used[0].amount }
				: null,
		billed: billed?.toFixed(places) ?? null,
		paid: paid?.toFixed(places) ?? null,
		time: time.length
			? {
					legs: time.map((l) => ({ billed: l.billed, paid: l.paid })),
					seconds: input.timeLegs.reduce((n, l) => n + l.seconds, 0),
					rate: timeRates.length === 1 ? timeRates[0] : null,
					rule:
						timeRules.length === 1 && timeRules[0]
							? {
									pays_for: timeRules[0].paysFor,
									method: timeRules[0].method,
									amount: timeRules[0].amount
								}
							: null,
					billed: timeBilled?.toFixed(places) ?? null,
					paid: timePaid?.toFixed(places) ?? null
				}
			: null,
		kept: allBilled && allPaid ? allBilled.sub(allPaid).toFixed(places) : null
	};
}
