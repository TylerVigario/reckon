import { businessToday } from '#lib/server/calendar.ts';
import { placeAllWork } from '#lib/server/work.ts';
import type { Updateable } from 'kysely';
import { asUser, db } from '#lib/server/db/index.ts';
import type { Service } from '#lib/server/db/database.ts';
import {
	pgError,
	refuse,
	refuseIfTheDatabaseSaidSo,
	stillReferenced
} from '#lib/server/field-errors.ts';
import { UUID } from '#lib/field-rules.ts';
import { parseServiceField } from '#lib/service-fields.ts';
import { refusedKind } from '#lib/server/sale-kinds.ts';
import { namedBy } from '#lib/server/vehicles.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';

/**
 * Saves what a service is, a field at a time.
 *
 * Same contract as /api/settings: the shared registry decides what a value may
 * be, this side assumes the request never went through a page, and everything
 * it refuses comes back keyed by field.
 *
 * WHAT IT IS CHARGED PER CARRIES ITS INCREMENT WITH IT. Only an hourly service
 * bills to the nearest so many seconds, so moving one to miles or to each
 * clears the increment in the same write, and moving one to hours starts it at
 * the nearest minute, the going rate per minute. Both are
 * reported back, so the page can show what the row now says. And an
 * agreement's cap is counted as the service is charged, so one that includes
 * part of an hour of it keeps it from moving to each (a_count_is_whole).
 *
 * A TRIP'S OWN SERVICE BILLS WHAT TRIPS GIVE IT AND NOTHING ELSE: one charged
 * by the mile, its miles, and Drive time, a trip's time. Moving one to the
 * mile takes it off the timer in the same write; neither can be put back on,
 * have time entered against it or be covered by an agreement, and one a trip's
 * legs bill as keeps the unit they count in (#lib/server/db/migrations, a
 * drive takes time). Mileage and Drive time are reckon's own: renamed and
 * priced here, but always charged as they are, and always offered. And one a
 * vehicle names stays charged by the mile and offered while it does.
 *
 * Its prices and pay rules are not here: each is a dated decision of more than
 * one field, and each has its own endpoint beneath this one.
 */
const MOST_AT_ONCE = 4;

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No service with that id.');

	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');

	const names = Object.keys(fields);
	if (names.length === 0) return problem('malformed', 'No fields given.');
	if (names.length > MOST_AT_ONCE)
		return problem('malformed', `At most ${MOST_AT_ONCE} fields at once.`);

	const row: Record<string, string | number | boolean | null> = {};
	const errors: Record<string, string> = {};
	for (const name of names) {
		const raw = fields[name];
		if (raw !== null && raw !== undefined && typeof raw !== 'string' && typeof raw !== 'number') {
			errors[name] = 'Expected a value, not a structure.';
			continue;
		}
		const parsed = parseServiceField(name, raw === null || raw === undefined ? '' : String(raw));
		if (parsed.ok) row[name] = parsed.value;
		else errors[name] = parsed.why;
	}
	if (Object.keys(errors).length > 0) return refuse(errors);

	const service = await db
		.selectFrom('service')
		.select(['name', 'unit', 'bill_to_nearest_seconds', 'sale_kind_id', 'reckons_own'])
		.where('id', '=', params.id)
		.executeTakeFirst();
	if (!service) return problem('notFound', 'No service with that id.');
	// Into a kind of sale that is offered, unless it is that kind already.
	if ('sale_kind_id' in row && row.sale_kind_id !== service.sale_kind_id) {
		const why = await refusedKind(db, String(row.sale_kind_id));
		if (why) return refuse({ sale_kind_id: why });
	}

	if (service.reckons_own !== null) {
		if ('unit' in row && row.unit !== service.unit)
			return refuse({
				unit: `${service.name} is reckon’s own, and always charged by the ${service.unit}.`
			});
		if (row.active === false)
			return refuse({
				active: `${service.name} is reckon’s own and stays: trips bill as it.`
			});
	}

	const unit = 'unit' in row ? String(row.unit) : service.unit;
	if (unit === 'mile' || service.reckons_own === 'drive_time') {
		if (row.time_tracked === true)
			return refuse({
				time_tracked:
					unit === 'mile'
						? 'Charged by the mile, it bills a trip’s miles. It isn’t timed.'
						: 'It bills a trip’s time, which the trip records. It isn’t timed.'
			});
		if ('unit' in row && service.unit !== 'mile') row.time_tracked = false;
	}
	if (row.bill_to_nearest_seconds != null && unit !== 'hour')
		return refuse({
			bill_to_nearest_seconds:
				'Only time is billed to an increment. This is charged per ' + unit + '.'
		});
	if ('unit' in row && !('bill_to_nearest_seconds' in row)) {
		if (unit !== 'hour') row.bill_to_nearest_seconds = null;
		else if (service.unit !== 'hour') row.bill_to_nearest_seconds = 60;
	}

	try {
		// asUser so the history names who changed what a client is charged,
		// rather than recording that somebody did.
		await asUser(locals.user!.id, async (tx) => {
			await tx
				.updateTable('service')
				.set(row as Updateable<Service>)
				.where('id', '=', params.id)
				.execute();
			// What work not gone out bills, as it is charged now (#lib/server/work).
			await placeAllWork(tx, businessToday());
		});
	} catch (e) {
		const why = {
			a_count_is_whole:
				'An agreement includes part of an hour of it, and charged each it would be included by how many. Make that a whole number first.',
			no_time_on_a_trips_service:
				'Time is entered against it, and charged by the mile its hours would bill as miles.',
			no_agreement_covers_a_trip:
				'An agreement covers it, and none covers a service charged by the mile. Stop covering it first.',
			a_leg_bills_what_it_counts: `Trips bill legs as it, so it stays charged by the ${service.unit}.`
		}[pgError(e).constraint ?? ''];
		if (why) return refuse({ unit: why });
		if (pgError(e).constraint === 'a_vehicles_service_stays') {
			const field = 'unit' in row && row.unit !== service.unit ? 'unit' : 'active';
			const named = await namedBy(params.id, field === 'unit' ? 'unit' : 'off');
			if (named) return refuse({ [field]: named });
		}
		if (pgError(e).constraint === 'reckons_services_stay')
			return refuse({ [names[0]]: `${service.name} is reckon’s own and stays as it is.` });
		const refused = refuseIfTheDatabaseSaidSo(e, names, 'service');
		if (refused) return refused;
		throw e;
	}

	return Response.json({ saved: row });
};

/**
 * Removes a service nothing has used -- one made by mistake, or by a test.
 *
 * A service with time entered against it, a trip leg billed as it, or an
 * agreement that covers it is refused by the schema itself, and the answer says
 * to retire it instead: what it billed is still billed under its name. One a
 * vehicle names is refused too, saying which. Its own prices and pay rules go
 * with it.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No service with that id.');
	try {
		const gone = await asUser(locals.user!.id, (tx) =>
			tx.deleteFrom('service').where('id', '=', params.id).returning('id').execute()
		);
		if (gone.length === 0) return problem('notFound', 'No service with that id.');
	} catch (e) {
		if (pgError(e).constraint === 'reckons_services_stay')
			return problem('notAsThingsStand', 'It is reckon’s own and stays. It can be renamed.');
		if (pgError(e).constraint === 'vehicle_mile_service_id_fkey') {
			const named = await namedBy(params.id, 'off');
			if (named) return problem('notAsThingsStand', named);
		}
		if (stillReferenced(e))
			return problem(
				'notAsThingsStand',
				'Work has been recorded under this service, or an agreement covers it. Retire it instead: what it billed stays billed under its name.'
			);
		throw e;
	}
	return Response.json({ removed: params.id });
};
