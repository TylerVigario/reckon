import { db } from '#lib/server/db/index.ts';
import { vehicleTerms } from '#lib/server/vehicles.ts';
import { mileServices } from '#lib/server/trip-worth.ts';
import type { PageServerLoad } from './$types';

/**
 * Adding a vehicle: whose it could be, the services its miles could bill as --
 * Mileage first -- and what each would pay each owner.
 */
export const load: PageServerLoad = async ({ locals }) => {
	const [people, services] = await Promise.all([
		db
			.selectFrom('user')
			.select(['id', 'name'])
			.where('active', '=', true)
			.orderBy('name')
			.execute(),
		mileServices()
	]);
	return { people, services, terms: await vehicleTerms(people), me: locals.user!.id };
};
