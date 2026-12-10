/**
 * What may be said about a vehicle: what it is called, whose it is, and what
 * its miles bill as.
 *
 * Whose it is is said once, when it is added, and decides who its miles pay:
 * a person, or nobody for the business's own (0024). A vehicle that changes
 * hands is retired and added again. Retired says it is no longer driven; it
 * stays on the trips it was. What its miles bill as is a service of the
 * business's own charged by the mile, or none for Mileage, and can change:
 * the trips already driven keep what they billed as.
 */
import { anId, cap, flag, optional, parseIn, required, type Parsed } from './field-rules.ts';

export type { Parsed };

const name = required('A vehicle needs a name.', cap(40));

/** What its miles bill as: none is Mileage. */
const mile_service_id = optional(anId);

/** Adding one. An empty owner is the business. */
export const VEHICLE_FIELDS = { name, owner_id: optional(anId), mile_service_id };

/** Changing one: never whose it is. */
export const VEHICLE_CHANGES = { name, retired: flag, mile_service_id };

export function parseVehicleChange(field: string, raw: string): Parsed {
	return parseIn(VEHICLE_CHANGES, field, raw);
}
