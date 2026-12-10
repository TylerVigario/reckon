// MILEAGE IS RECKON'S OWN (29 November 2026, #221, #222). Nearly every
// business that goes out to its clients charges for the drive, and mileage was
// a service it had to make for itself, charged by the mile, and know to take
// off the timer. Nothing kept it what it is: an hour of time on it billed as
// one mile, an agreement could cover it in hours, and its unit could change
// under the trips that billed it.
//
// So reckon begins with Mileage, as it begins with roles and units: charged
// by the mile, of reckon's own kind Travel, with no price until the business
// gives it one. reckons_own says which of reckon's own a service is, as
// sale_kind.code does for a kind. Mileage can be renamed and priced; it stays,
// stays offered, and stays charged by the mile (reckons_services_stay).
//
// A service charged by the mile bills the miles a trip gives it and nothing
// else, whether reckon's or one the business adds:
//
//   a_mile_is_not_timed   it is not on the timer
//   time_is_not_miles     no time is entered against it
//   an_agreement_covers_no_miles
//                         no agreement covers it: an agreement covers time,
//                         and a trip's legs are not time
//   a_trip_bills_miles    a trip's leg bills as one charged by the mile, and
//                         one a leg bills as stays charged by the mile
//
// The last three span the service and what bills as it, so they are a
// trigger. A row naming a service holds the service's row while it looks, so
// a row and a change to the service's unit saved at once cannot both pass.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema.createType('reckon_service').asEnum(['mileage']).execute();
	/** Which of reckon's own services it is; null for one the business added. */
	await db.schema
		.alterTable('service')
		.addColumn('reckons_own', sql`reckon_service`, (c) => c.unique())
		.execute();

	await sql`update service set time_tracked = false where unit = 'mile'`.execute(db);
	await db.schema
		.alterTable('service')
		.addCheckConstraint('a_mile_is_not_timed', sql`unit <> 'mile' or not time_tracked`)
		.execute();

	await sql`
		insert into service (code, name, unit, time_tracked, sale_kind_id, reckons_own)
		select 'mileage', 'Mileage', 'mile', false, id, 'mileage'
		  from sale_kind where code = 'travel'`.execute(db);

	await sql`
		create function reckons_services_stay() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF TG_OP = 'DELETE' THEN
		    RAISE EXCEPTION '% is reckon''s own and stays', OLD.name
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'reckons_services_stay';
		  ELSIF NEW.reckons_own IS DISTINCT FROM OLD.reckons_own THEN
		    RAISE EXCEPTION 'a service stays which of reckon''s own it is, or none'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'reckons_services_stay';
		  ELSIF NEW.unit <> OLD.unit THEN
		    RAISE EXCEPTION '% is reckon''s own and stays charged by the %', OLD.name, OLD.unit
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'reckons_services_stay';
		  END IF;
		  RAISE EXCEPTION '% is reckon''s own and stays offered', OLD.name
		    USING ERRCODE = 'check_violation', CONSTRAINT = 'reckons_services_stay';
		END $function$`.execute(db);
	await sql`
		create trigger reckons_services_stay
		before delete on service
		for each row when (OLD.reckons_own IS NOT NULL)
		execute function reckons_services_stay()`.execute(db);
	await sql`
		create trigger a_service_stays_which_it_is
		before update of reckons_own, unit, active on service
		for each row when (
		  OLD.reckons_own IS DISTINCT FROM NEW.reckons_own
		  OR (OLD.reckons_own IS NOT NULL AND (NEW.unit <> OLD.unit OR NOT NEW.active))
		)
		execute function reckons_services_stay()`.execute(db);

	await sql`
		create function miles_come_from_trips() returns trigger
		language plpgsql as $function$
		DECLARE
		  charged_by service_unit;
		BEGIN
		  IF TG_TABLE_NAME = 'service' THEN
		    IF NEW.unit = 'mile' THEN
		      IF EXISTS (SELECT 1 FROM time_entry WHERE service_id = NEW.id) THEN
		        RAISE EXCEPTION 'time is entered against %, and charged by the mile its hours would bill as miles', NEW.name
		          USING ERRCODE = 'check_violation', CONSTRAINT = 'time_is_not_miles';
		      END IF;
		      IF EXISTS (SELECT 1 FROM agreement_service WHERE service_id = NEW.id) THEN
		        RAISE EXCEPTION 'an agreement covers %, and none covers a service charged by the mile', NEW.name
		          USING ERRCODE = 'check_violation', CONSTRAINT = 'an_agreement_covers_no_miles';
		      END IF;
		    ELSIF EXISTS (SELECT 1 FROM trip_leg WHERE service_id = NEW.id) THEN
		      RAISE EXCEPTION 'trips bill their miles as %, and charged by the % it would read them as that', NEW.name, NEW.unit
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_trip_bills_miles';
		    END IF;
		    RETURN NULL;
		  END IF;

		  -- Held whatever it is charged by, so its unit cannot change until this
		  -- is saved, and the change then sees this row.
		  SELECT s.unit INTO charged_by FROM service s WHERE s.id = NEW.service_id FOR SHARE;
		  IF TG_TABLE_NAME = 'time_entry' AND charged_by = 'mile' THEN
		    RAISE EXCEPTION 'a service charged by the mile bills a trip''s miles, not time'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'time_is_not_miles';
		  ELSIF TG_TABLE_NAME = 'agreement_service' AND charged_by = 'mile' THEN
		    RAISE EXCEPTION 'no agreement covers a service charged by the mile: it covers time, and a trip bills its miles'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'an_agreement_covers_no_miles';
		  ELSIF TG_TABLE_NAME = 'trip_leg' AND charged_by <> 'mile' THEN
		    RAISE EXCEPTION 'a trip''s miles bill as a service charged by the mile'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_trip_bills_miles';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create trigger time_is_not_miles
		after insert or update of service_id on time_entry
		for each row execute function miles_come_from_trips()`.execute(db);
	await sql`create trigger an_agreement_covers_no_miles
		after insert or update of service_id on agreement_service
		for each row execute function miles_come_from_trips()`.execute(db);
	await sql`create trigger a_trip_bills_miles
		after insert or update of service_id on trip_leg
		for each row when (NEW.service_id IS NOT NULL)
		execute function miles_come_from_trips()`.execute(db);
	await sql`create trigger miles_come_from_trips
		after update of unit on service
		for each row when ((NEW.unit = 'mile') <> (OLD.unit = 'mile'))
		execute function miles_come_from_trips()`.execute(db);
}
