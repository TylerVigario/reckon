/**
 * THE FREE RADIUS: travel to a site near the base bills nothing (#222). The
 * business keeps it in miles one way from the base, from a day, as a price is
 * kept (free_radius), and a site is inside it when half its round trip --
 * typed, else Google's -- is at or within the radius in force on the day the
 * trip was driven. Then nothing the trip drove for that site bills, its miles
 * or its time, and the rest of the trip bills as it would.
 *
 * A site whose drive is not known bills, and so does a stop at an address that
 * is no site: neither can be said to be inside.
 */
import { Decimal } from '#lib/decimal.ts';
import type { Reader } from '../db/index.ts';

/** A free radius from a day: miles one way from the base, or null for none from then. */
export type Radius = { effectiveFrom: string; miles: string | null };

/** The radius in force on `day`: the latest started by then. Null where there is none. */
export function radiusOn(radii: readonly Radius[], day: string): string | null {
	let found: Radius | null = null;
	for (const r of radii)
		if (r.effectiveFrom <= day && (!found || r.effectiveFrom > found.effectiveFrom)) found = r;
	return found?.miles ?? null;
}

/**
 * The radius that frees travel to a site `roundTrip` miles there and back on
 * `day`: the one in force then, when half the round trip is at or within it.
 * Null where its travel bills -- beyond it, no radius, or a drive not known.
 */
export function freedBy(
	radii: readonly Radius[],
	day: string,
	roundTrip: string | null
): string | null {
	const miles = radiusOn(radii, day);
	if (miles === null || roundTrip === null) return null;
	return Decimal.from(roundTrip).gt(Decimal.from(miles).mul(2)) ? null : miles;
}

/** Every radius the business has kept: a small table, read whole. */
export const loadRadii = (r: Reader): Promise<Radius[]> =>
	r.selectFrom('free_radius').select(['effective_from as effectiveFrom', 'miles']).execute();

/** Each of these sites' round trip in force, typed or Google's, or null where neither is known. */
export async function roundTrips(
	r: Reader,
	siteIds: Iterable<string | null>
): Promise<Map<string, string | null>> {
	const ids = [...new Set([...siteIds].filter((id): id is string => id !== null))];
	if (!ids.length) return new Map();
	const rows = await r
		.selectFrom('site')
		.select(['id', 'round_trip_miles as miles'])
		.where('id', '=', (eb) => eb.fn.any(eb.val(ids)))
		.execute();
	return new Map(rows.map((s) => [s.id, s.miles]));
}

/**
 * What frees each leg of a trip, by its client's site on the day: the radius,
 * or null where it bills. A leg nobody caused bills nothing anyway.
 */
export function freeing(
	radii: readonly Radius[],
	trips: ReadonlyMap<string, string | null>
): (leg: { entityId: string | null; siteId: string | null }, day: string) => string | null {
	return (leg, day) =>
		leg.entityId && leg.siteId ? freedBy(radii, day, trips.get(leg.siteId) ?? null) : null;
}
