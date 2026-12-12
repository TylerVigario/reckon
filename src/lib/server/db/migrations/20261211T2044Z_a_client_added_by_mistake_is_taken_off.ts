// A CLIENT ADDED BY MISTAKE IS TAKEN OFF (11 December 2026). A client can be
// added from Clients (#247), and one added by mistake, or twice, could not be
// taken off again.
//
// What a client is goes with it: its contacts' links to it, its own prices and
// pay rules, where it is exempt (each ON DELETE CASCADE), and its sites, which
// are taken off first. What was recorded for it keeps it: time, a trip, an
// agreement, an invoice, a credit note or a payment (each ON DELETE RESTRICT),
// so a client anything was recorded for is marked inactive instead, and stays
// with all of it.
//
// Its history keeps what it was, and who took it off: the client's, and each of
// its sites'.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await sql`create trigger d_entity after delete on entity
		for each row execute function record_deletion()`.execute(db);
	await sql`create trigger d_site after delete on site
		for each row execute function record_deletion()`.execute(db);
}
