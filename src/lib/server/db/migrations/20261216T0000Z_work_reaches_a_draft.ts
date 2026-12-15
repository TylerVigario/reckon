// WORK REACHES A DRAFT (16 December 2026, #259). Billable time and the legs of a
// trip go on the client's oldest draft as they reach the server, as parts do,
// each a line drawn from it (#lib/server/work); reckon starts a draft where the
// client has none. A line drawn from work follows it until its invoice goes
// out.
//
// KEPT OFF. Work taken off a draft by hand is kept off: it waits on Unbilled
// until someone puts it on a draft, and reckon leaves it there. Kept off, it is
// on no invoice (kept_off_work_is_on_no_invoice).
//
// AN HOUR ON A DRAFT CHANGES, its line following. One on an invoice gone out
// stays as it was billed (a_billed_hour_stands, which held any hour on an
// invoice, draft or not), and so does who rode in a trip whose time went out
// (who_rode_stands). Kept off or put back on a draft, an hour or a leg changes
// how it is billed, not what was worked, so that change is always open.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	for (const table of ['time_entry', 'trip_leg'])
		await db.schema
			.alterTable(table)
			.addColumn('kept_off', 'boolean', (c) => c.notNull().defaultTo(false))
			.execute();
	await sql`comment on column time_entry.kept_off is
		'Taken off a draft by hand: it waits on Unbilled until someone puts it on a draft, and reckon leaves it there.'`.execute(
		db
	);
	await sql`comment on column trip_leg.kept_off is
		'Taken off a draft by hand: it waits on Unbilled until someone puts it on a draft, and reckon leaves it there.'`.execute(
		db
	);

	// The hour on an invoice gone out, or in a payment, stays as it was. Held
	// FOR SHARE, so an invoice cannot go out while the hour on it changes.
	await sql`
		create or replace function a_billed_hour_stands() returns trigger
		language plpgsql as $function$
		DECLARE st text;
		BEGIN
		  IF (to_jsonb(NEW) - 'kept_off' - 'version') = (to_jsonb(OLD) - 'kept_off' - 'version') THEN
		    RETURN NEW;
		  END IF;
		  SELECT i.status INTO st FROM invoice_line il JOIN invoice i ON i.id = il.invoice_id
		   WHERE il.time_entry_id = OLD.id FOR SHARE OF i;
		  IF FOUND AND st <> 'draft' THEN
		    RAISE EXCEPTION 'time entry % is on an invoice gone out, so it stays as it was billed', OLD.id
		      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'a_billed_hour_stands';
		  END IF;
		  IF EXISTS (SELECT 1 FROM person_payment_item WHERE time_entry_id = OLD.id) THEN
		    RAISE EXCEPTION 'time entry % is in a payment, so it stays as it was paid', OLD.id
		      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'a_billed_hour_stands';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);

	// Who rode stands once the trip's time went out on an invoice, or was paid.
	await sql`
		create or replace function everyone_in_the_vehicle() returns trigger
		language plpgsql as $function$
		DECLARE
		  t uuid;
		BEGIN
		  IF TG_TABLE_NAME = 'trip' THEN
		    IF EXISTS (SELECT 1 FROM trip_rider WHERE trip_id = NEW.id AND user_id = NEW.driven_by) THEN
		      RAISE EXCEPTION 'whoever drove trip % rode in it already: a driver is not a rider too', NEW.id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_driver_is_not_a_rider';
		    END IF;
		    RETURN NEW;
		  END IF;

		  IF TG_OP <> 'DELETE' AND EXISTS (
		       SELECT 1 FROM trip WHERE id = NEW.trip_id AND driven_by = NEW.user_id) THEN
		    RAISE EXCEPTION 'whoever drove trip % is not a rider in it too', NEW.trip_id
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_driver_is_not_a_rider';
		  END IF;
		  -- Each trip the change touches: one a rider joins, and one they leave.
		  FOR t IN SELECT DISTINCT x FROM unnest(ARRAY[
		      CASE WHEN TG_OP <> 'DELETE' THEN NEW.trip_id END,
		      CASE WHEN TG_OP <> 'INSERT' THEN OLD.trip_id END]) AS x WHERE x IS NOT NULL
		  LOOP
		    IF EXISTS (SELECT 1 FROM trip_leg l JOIN invoice_line il ON il.trip_leg_id = l.id
		                 JOIN invoice i ON i.id = il.invoice_id
		                WHERE l.trip_id = t AND l.seconds IS NOT NULL AND i.status <> 'draft')
		       OR EXISTS (SELECT 1 FROM person_payment_item WHERE drive_trip_id = t) THEN
		      RAISE EXCEPTION 'who rode in trip % stands: its time is billed or paid by the head', t
		        USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'who_rode_stands';
		    END IF;
		  END LOOP;
		  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
		END $function$`.execute(db);

	// Work kept off is on no invoice: a line is not drawn from it, and it is not
	// kept off while one is.
	await sql`
		create function kept_off_work_is_on_no_invoice() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF TG_TABLE_NAME = 'invoice_line' THEN
		    IF NEW.time_entry_id IS NOT NULL
		       AND (SELECT kept_off FROM time_entry WHERE id = NEW.time_entry_id) THEN
		      RAISE EXCEPTION 'time entry % is kept off: it is put on a draft by hand first', NEW.time_entry_id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'kept_off_work_is_on_no_invoice';
		    END IF;
		    IF NEW.trip_leg_id IS NOT NULL
		       AND (SELECT kept_off FROM trip_leg WHERE id = NEW.trip_leg_id) THEN
		      RAISE EXCEPTION 'trip leg % is kept off: it is put on a draft by hand first', NEW.trip_leg_id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'kept_off_work_is_on_no_invoice';
		    END IF;
		  ELSIF TG_TABLE_NAME = 'time_entry' THEN
		    IF EXISTS (SELECT 1 FROM invoice_line WHERE time_entry_id = NEW.id) THEN
		      RAISE EXCEPTION 'time entry % is on an invoice: it is taken off before it is kept off', NEW.id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'kept_off_work_is_on_no_invoice';
		    END IF;
		  ELSE
		    IF EXISTS (SELECT 1 FROM invoice_line WHERE trip_leg_id = NEW.id) THEN
		      RAISE EXCEPTION 'trip leg % is on an invoice: it is taken off before it is kept off', NEW.id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'kept_off_work_is_on_no_invoice';
		    END IF;
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger kept_off_work_is_on_no_invoice
		before insert or update of time_entry_id, trip_leg_id on invoice_line
		for each row execute function kept_off_work_is_on_no_invoice()`.execute(db);
	for (const table of ['time_entry', 'trip_leg'])
		await sql`create trigger kept_off_work_is_on_no_invoice
			before insert or update of kept_off on ${sql.table(table)}
			for each row when (new.kept_off)
			execute function kept_off_work_is_on_no_invoice()`.execute(db);
}
