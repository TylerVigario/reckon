/**
 * A free radius, as Settings → Travel sets one and its endpoint reads it: miles
 * one way from the base, from a day, or none from that day
 * (#lib/server/valuation/radius). The page checks as a person types and the
 * endpoint checks again; Postgres has the last word, and nothing here accepts
 * what it would refuse -- miles is NUMERIC(6, 1), and more than nothing
 * (a_radius_goes_some_way).
 */
import { decimal, isoDate, no, optional, parseAll, required, type Parse } from './field-rules.ts';

/** Miles one way, to the tenth, as a site's round trip is kept. */
const reach: Parse = (v) => {
	const parsed = decimal(6, 1)(v);
	if (!parsed.ok) return parsed;
	return Number(v) > 0 ? parsed : no('More than nothing. Empty is no free radius.');
};

export const RADIUS_FIELDS = {
	// Empty is no free radius from that day.
	miles: optional(reach),
	effective_from: required('From which day.', isoDate)
};

export function readRadius(fields: Record<string, unknown>) {
	return parseAll(RADIUS_FIELDS, fields);
}
