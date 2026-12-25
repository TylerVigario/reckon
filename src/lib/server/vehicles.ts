import { db } from './db/index.ts';
import { businessToday } from './calendar.ts';
import { pgError } from './field-errors.ts';
import { names } from '#lib/format.ts';
import { loadCatalogue } from './valuation/load.ts';
import { ruleOn } from './valuation/pay.ts';

/** A vehicle rule as #lib/pay-words says it. */
export type VehicleRule = { pays_for: string; method: string; amount: string | null };

/**
 * What a vehicle each of these people owned would be paid today, on each
 * service charged by the mile, for every client: the rule that reaches them, or
 * none. A vehicle's miles bill as one of them, so the page says that one's
 * with #lib/pay-words.
 */
export async function vehicleTerms(people: readonly { id: string }[]) {
	const day = businessToday();
	const [catalogue, miled] = await Promise.all([
		loadCatalogue(db),
		db
			.selectFrom('service')
			.select(['id', 'name'])
			.where('unit', '=', 'mile')
			.where('active', '=', true)
			.orderBy('name')
			.execute()
	]);
	const terms: Record<string, { id: string; service: string; rule: VehicleRule | null }[]> = {};
	for (const p of people) {
		const payee = { id: p.id, roleId: catalogue.people.find((x) => x.id === p.id)?.roleId ?? null };
		terms[p.id] = miled.map((s) => {
			const r = ruleOn(catalogue.rules, s.id, payee, null, 'vehicle', day);
			return {
				id: s.id,
				service: s.name,
				rule: r && { pays_for: r.paysFor, method: r.method, amount: r.amount }
			};
		});
	}
	return terms;
}

/**
 * Every vehicle a trip already driven could have been driven in, one retired
 * since among them, A to Z, those in use first: what its vehicle is named from
 * once the trip is billed (#routes/trips/[id]).
 */
export const everyVehicle = () =>
	db
		.selectFrom('vehicle')
		.leftJoin('user', 'user.id', 'vehicle.owner_id')
		.select(['vehicle.id', 'vehicle.name', 'vehicle.retired_on', 'user.name as owner'])
		.orderBy((eb) => eb('vehicle.retired_on', 'is not', null))
		.orderBy('vehicle.name')
		.orderBy('vehicle.id')
		.execute();

/**
 * Why the database would not have a vehicle's miles bill as the service asked,
 * in words; null where it refused something else.
 */
export function milesRefused(e: unknown): string | null {
	const c = pgError(e).constraint;
	if (c === 'a_vehicle_bills_by_the_mile')
		return 'Only one of the business’s own services charged by the mile, and offered. Naming none bills as Mileage.';
	if (c === 'vehicle_mile_service_id_fkey') return 'That service no longer exists.';
	return null;
}

/**
 * Why a service charged by the mile stays as it is while vehicles name it, in
 * words: "Transit van bills its miles as it", and what to do first. Null where
 * none names it.
 */
export async function namedBy(serviceId: string, doing: 'unit' | 'off'): Promise<string | null> {
	const vehicles = await db
		.selectFrom('vehicle')
		.select('name')
		.where('mile_service_id', '=', serviceId)
		.orderBy('name')
		.execute();
	if (!vehicles.length) return null;
	const many = vehicles.length > 1;
	const bills = `${names(vehicles.map((v) => v.name))} ${many ? 'bill their' : 'bills its'} miles as it`;
	return doing === 'unit'
		? `${bills}, so it stays charged by the mile.`
		: `${bills}. Give ${many ? 'them' : 'it'} another first, on ${many ? 'their pages' : 'its page'} in Vehicles.`;
}
