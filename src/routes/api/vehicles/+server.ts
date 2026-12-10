import { asUser } from '#lib/server/db/index.ts';
import { pgError, refuse, refuseIfTheDatabaseSaidSo } from '#lib/server/field-errors.ts';
import { milesRefused } from '#lib/server/vehicles.ts';
import { parseAll } from '#lib/field-rules.ts';
import { VEHICLE_FIELDS } from '#lib/vehicle-fields.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';

/**
 * Adds a vehicle: what it is called, whose it is -- a person, or the business
 * -- and what its miles bill as: a service charged by the mile, or Mileage.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');
	const { values, errors } = parseAll(VEHICLE_FIELDS, fields);
	if (Object.keys(errors).length > 0) return refuse(errors);
	try {
		const made = await asUser(locals.user!.id, (tx) =>
			tx
				.insertInto('vehicle')
				.values({
					name: String(values.name),
					owner_id: values.owner_id === null ? null : String(values.owner_id),
					mile_service_id: values.mile_service_id === null ? null : String(values.mile_service_id)
				})
				.returning('id')
				.executeTakeFirstOrThrow()
		);
		return Response.json({ id: made.id }, { status: 201 });
	} catch (e) {
		if (pgError(e).constraint === 'vehicle_owner_id_fkey')
			return refuse({ owner_id: 'That person is not here any more.' });
		const miles = milesRefused(e);
		if (miles) return refuse({ mile_service_id: miles });
		const refused = refuseIfTheDatabaseSaidSo(e, Object.keys(VEHICLE_FIELDS), 'vehicle');
		if (refused) return refused;
		throw e;
	}
};
