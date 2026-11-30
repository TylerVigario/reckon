import { UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { problem } from '#lib/server/problem.ts';
import { routeOf } from '#lib/server/routes.ts';
import { waypointsOf } from '#lib/server/trips.ts';
import type { RequestHandler } from './$types';

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

/**
 * The miles of each drive of a trip being recorded, by Google's route, and how
 * many minutes the road takes: one more than there are stops, or null when
 * Google cannot say -- no key, no address for the base, a place it cannot find
 * -- and the form keeps what it had. The minutes are a check on the times the
 * trip records, and never stand in for them.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readBody(request);
	const raw = Array.isArray(body?.stops) ? (body.stops as unknown[]) : null;
	if (!raw || raw.length === 0 || raw.length > 25)
		return problem('malformed', 'Expected { stops: [{ site_id or address }] }.');
	const stops = raw.map((s) => {
		const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
		const siteId = typeof x.site_id === 'string' && UUID.test(x.site_id) ? x.site_id : null;
		return { siteId, address: siteId ? null : text(x.address) };
	});
	if (stops.some((s) => !s.siteId && !s.address))
		return problem('malformed', 'Each stop is a site or an address.');
	const points = await waypointsOf({
		startAddress: text(body?.start_address),
		endAddress: text(body?.end_address),
		stops
	});
	const route = points ? await routeOf(points) : null;
	return Response.json({ miles: route?.miles ?? null, minutes: route?.minutes ?? null });
};
