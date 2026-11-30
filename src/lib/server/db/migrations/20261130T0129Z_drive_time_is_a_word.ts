// DRIVE TIME IS A WORD (30 November 2026, #222). reckon's own services gain
// Drive time beside Mileage. A word added to one of the schema's types cannot
// be used until the transaction that adds it has been committed (PostgreSQL,
// ALTER TYPE), so it is added here and used by the migration after.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await sql`alter type reckon_service add value 'drive_time'`.execute(db);
}
