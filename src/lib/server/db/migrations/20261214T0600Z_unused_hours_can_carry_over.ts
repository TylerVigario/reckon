// UNUSED HOURS CAN CARRY OVER (14 December 2026, #220). What a capped
// allotment left unused at the end of a period always lapsed. Now each capped
// service says what happens to it: it lapses, as before and when nothing is
// said, or it carries over for so many periods -- 1 is the next period only.
// The life is the only limit: hours carried for 2 periods are at most two
// periods' leftovers.
//
// A service that carries over also says which a period draws on first: what
// it carried in, or its own. Carried in is what the form starts at, since it
// is what runs out first, but agreements are written both ways, so the
// database holds whichever was chosen and supplies neither.
//
// What carries is what a charged period's pool did not cover, and it is drawn
// in the periods after it, each period's covered time paid from that period's
// own charge (#lib/server/valuation/entries). What is carried lapses when the
// agreement ends, since there are no periods after the end to draw it in.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('agreement_service')
		// How many periods after its own what a period leaves unused can be drawn
		// in. Empty: it lapses when the period ends.
		.addColumn('carries_for', 'smallint', (c) => c.check(sql`carries_for >= 1`))
		// Whether a period draws on what it carried in before its own. Said only
		// when it carries over.
		.addColumn('carried_first', 'boolean')
		.execute();
	await sql`alter table agreement_service add constraint only_a_cap_carries_over check (
		(carries_for is null and carried_first is null)
		or (allotment = 'capped' and carries_for is not null and carried_first is not null))`.execute(db);
}
