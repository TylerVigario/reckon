// A FREE RADIUS (1 December 2026, #222). Travel to a site near the base is
// often not billed at all -- free within so many miles, and the whole trip
// beyond -- and reckon billed every mile and every minute it drove.
//
// So the business keeps a free radius: miles one way from the base, from a
// day, dated as a price is (service_price). A change is a new row, the radius
// in force stays as it was, and a day already past can be given. A row with no
// miles says there is none from that day.
//
// A site is inside the radius in force on the day a trip is driven when half
// its round trip -- typed, else Google's (site.round_trip_miles) -- is at or
// within it; then nothing the trip drove for that site bills, its miles or its
// time (#lib/server/valuation/radius). What it pays follows its rule, as it
// does for every drive.
import { sql, type Kysely } from 'kysely';
import { recorded } from './20261117T1405Z_the_schema_as_it_stands/record.ts';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.createTable('free_radius')
		.addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`uuidv7()`))
		.addColumn('effective_from', 'date', (c) => c.notNull())
		/**
		 * Miles one way from the base, to the tenth, as a site's round trip is.
		 * Null from a day there is no free radius.
		 */
		.addColumn('miles', sql`numeric(6, 1)`)
		.addUniqueConstraint('free_radius_from', ['effective_from'])
		.addCheckConstraint('a_radius_goes_some_way', sql`miles > 0`)
		.execute();
	await recorded(db, 'free_radius');
}
