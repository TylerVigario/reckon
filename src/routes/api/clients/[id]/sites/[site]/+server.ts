import { placeWork } from '#lib/server/work.ts';
import type { Updateable } from 'kysely';
import { asUser, db } from '#lib/server/db/index.ts';
import type { Site } from '#lib/server/db/database.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { refuse, refuseIfTheDatabaseSaidSo } from '#lib/server/field-errors.ts';
import { lookUpClient, lookUpSite } from '#lib/server/find.ts';
import { ADDRESS_FIELDS, parseSiteField } from '#lib/site-fields.ts';
import { priceAddress, NoAnswer, type Priced } from '#lib/server/cdtfa.ts';
import { placeSite, recordCdtfaArea } from '#lib/server/tax-areas.ts';
import { asksCdtfa } from '#lib/server/tax-registrations.ts';
import { confirmPlace } from '#lib/server/verify-place.ts';
import { measureDrive } from '#lib/server/site-drive.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import {
	preconditionOf,
	staleRead,
	unchangedSince,
	VERSION,
	withVersion
} from '#lib/server/concurrent.ts';
import { readFields } from '#lib/json.ts';

/**
 * Saves one site's details, a field at a time.
 *
 * MOVING A SITE RE-PRICES IT. The address decides the rate, so changing any
 * part of it means CDTFA has to be asked again -- and if they cannot answer
 * for the new address, the change is refused rather than left pointing at a
 * rate for somewhere else: a rate that stays behind while the thing it
 * describes moves is the failure this prevents.
 *
 * The rate fields themselves are not in the registry and cannot be named by a
 * request. There is no way to type a rate into this system.
 *
 * AN ADDRESS MOVES WHOLE (8 October 2026): its four parts, as Google gave them
 * for the place chosen, with that place's id, which Google is asked about. A
 * part on its own is refused -- there is no typing one -- and so is a place
 * Google could not confirm.
 *
 * A NEW PLACE IS MEASURED AGAIN (8 October 2026): Google's round trip and
 * drive time are its route to it (#lib/server/site-drive). A site that moved
 * where Google cannot say has neither, since both measured somewhere else. A
 * figure typed over Google's stands until the site moves, and goes with the
 * move unless the same request types it again (12 October 2026).
 */
const MOST_AT_ONCE = 8;

export const PATCH: RequestHandler = async (event) => {
	const { params, request, locals } = event;

	const pre = preconditionOf(event);
	if (!pre.ok) return pre.response;

	// A slug or an id for either. A site's slug is unique within its client,
	// which is exactly what this path supplies -- two clients each having a
	// "suite-210" resolves correctly because the client comes first.
	const client = await lookUpClient(params.id);
	if (!client) return problem('notFound', 'No client by that name or id.');
	const found = await lookUpSite(client.id, params.site);
	if (!found) return problem('notFound', 'That client has no such site.');
	const id = found.id;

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
		const parsed = parseSiteField(name, raw === null || raw === undefined ? '' : String(raw));
		if (parsed.ok) row[name] = parsed.value;
		else errors[name] = parsed.why;
	}
	if (Object.keys(errors).length > 0) return refuse(errors);

	const site = await db
		.selectFrom('site')
		// And the area it is in, to tell a move that took it to another.
		.select(['street', 'city', 'region', 'postcode', 'google_place_id', 'tax_area_id'])
		.where('id', '=', id)
		.executeTakeFirstOrThrow();

	if (ADDRESS_FIELDS.some((f) => f in row) || 'google_place_id' in row) {
		const missing = [...ADDRESS_FIELDS, 'google_place_id'].filter((f) => !(f in row));
		if (missing.length)
			return refuse(
				Object.fromEntries(
					missing.map((f) => [f, "An address moves whole: choose it from Google's suggestions."])
				)
			);
		const notAPlace = await confirmPlace(String(row.google_place_id));
		if (notAPlace) return refuse({ google_place_id: notAPlace });
		row.address_verified_on = businessToday();
	}
	const moved = ADDRESS_FIELDS.some((f) => f in row && String(row[f]) !== String(site[f] ?? ''));
	const placed =
		'google_place_id' in row && String(row.google_place_id) !== (site.google_place_id ?? '');

	let priced: Priced | null = null;
	// The address as it will END UP, which is the one to price: a PATCH can
	// carry the city without the street, and pricing what arrived rather than
	// what results is how a site ends up rated for neither address.
	const region = String('region' in row ? row.region : site.region);
	if (moved && (await asksCdtfa(db, region))) {
		const after = {
			street: String('street' in row ? row.street : site.street),
			city: String('city' in row ? row.city : site.city),
			postcode: String('postcode' in row ? row.postcode : site.postcode)
		};
		try {
			priced = await priceAddress(after, businessToday());
		} catch (e) {
			const why = e instanceof NoAnswer ? e.message : 'CDTFA could not be reached.';
			return refuse(
				Object.fromEntries(ADDRESS_FIELDS.filter((f) => f in row).map((f) => [f, why]))
			);
		}
		row.area_verified_on = businessToday();
	} else if (moved) {
		// Somewhere CDTFA is not asked about: in no area there yet, since the
		// one it was in was the old address's. Where a person chooses a site's
		// area, they choose again, on its Tax tab.
		row.tax_area_id = null;
		row.area_verified_on = null;
	}
	const answer = priced;

	// Measured once CDTFA has priced it, as a new site is: a move CDTFA refuses
	// is not saved, and need not have asked Google anything.
	let unmeasured: string | null = null;
	if (moved || placed) {
		const { drive, why } = await measureDrive(String(row.google_place_id));
		unmeasured = why;
		if (drive || moved)
			Object.assign(row, {
				google_round_trip_miles: drive?.miles ?? null,
				google_drive_minutes: drive?.minutes ?? null
			});
	}
	// What was typed was about where the site was.
	if (moved)
		for (const f of ['typed_round_trip_miles', 'typed_drive_minutes'])
			if (!(f in row)) row[f] = null;

	let after: { version: string } | undefined;
	try {
		// Checked in the update rather than before it, so there is no window
		// between reading the version and writing over it.
		after = await asUser(locals.user!.id, async (tx) => {
			// CDTFA's answer is its new area's (#lib/server/tax-areas).
			if (answer) row.tax_area_id = await recordCdtfaArea(tx, answer, businessToday());
			const saved = await tx
				.updateTable('site')
				.set(row as Updateable<Site>)
				.where('id', '=', id)
				.where(unchangedSince(pre.version))
				.returning(VERSION.as('version'))
				.executeTakeFirst();
			if (saved && answer)
				await placeSite(tx, { id, was: site.tax_area_id }, String(row.tax_area_id), {
					way: 'asked',
					by: locals.user!.id,
					note: 'asked because the address changed'
				});
			// Work there taxed, and its travel measured, as the site is now (#lib/server/work).
			if (saved) await placeWork(tx, [client.id], businessToday());
			return saved;
		});
	} catch (e) {
		const refused = refuseIfTheDatabaseSaidSo(e, Object.keys(row), 'site');
		if (refused) return refused;
		throw e;
	}

	if (!after) return staleRead('this site', event.url.pathname);
	return withVersion(
		Response.json({ saved: row, priced, unmeasured, version: after.version }),
		after.version
	);
};

/**
 * Closes a site. Not a delete: work was done here and invoices point at it, so
 * the row stays and stops being offered.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	const client = await lookUpClient(params.id);
	if (!client) return problem('notFound', 'No client by that name or id.');
	const found = await lookUpSite(client.id, params.site);
	if (!found) return problem('notFound', 'That client has no such site.');
	await asUser(locals.user!.id, (tx) =>
		tx.updateTable('site').set({ active: false }).where('id', '=', found.id).execute()
	);
	return Response.json({ closed: true });
};
