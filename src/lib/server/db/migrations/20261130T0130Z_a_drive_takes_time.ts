// A DRIVE TAKES TIME (30 November 2026, #222). A trip knew each drive's miles
// and who caused it, but not how long it took, and drive time is billed as
// well as miles -- often on the same trip, at its own rate -- and travel from
// one job to the next is hours worked (29 CFR 785.38).
//
// So a trip records when it was driven: trip.departed_at, when it left where
// it started, trip.arrived_at, when it got where it ended, and each stop's
// arrived_at and departed_at, as they happened, in trip.zone. A drive takes
// from when it left one place to when it reached the next; a drive with an
// end not recorded takes no time that bills or pays.
//
// A leg bills one quantity as one service, so an invoice line or a payment
// names one thing: a drive's share for a client is a leg of its miles, billed
// as a service charged by the mile, and a leg of its time, in seconds, billed
// as Drive time (a_leg_bills_one_thing, a_leg_bills_what_it_counts). Drive
// time is reckon's own, as Mileage is: charged by the hour, of the kind
// Travel, off the timer, unpriced until the business prices it. A trip's
// time pays whoever drove it, by their time rule on Drive time
// (person_payment_item.drive_trip_id), as their pay rather than a
// reimbursement.
//
// A trip's own services -- those charged by the mile, and Drive time -- bill
// what trips give them and nothing else: none is on the timer
// (a_trips_service_is_not_timed), no time is entered against one
// (no_time_on_a_trips_service), no agreement covers one
// (no_agreement_covers_a_trip), and one a leg bills as keeps the unit it
// bills in. These take the place of the four rules for services charged by
// the mile alone, under names that say so.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('trip')
		/** When it left where it started. Null where nobody recorded it. */
		.addColumn('departed_at', 'timestamptz')
		/** When it got where it ended. */
		.addColumn('arrived_at', 'timestamptz')
		/** Where its times were recorded, as the IANA zone they read in. */
		.addColumn('zone', 'text')
		.execute();
	await sql`
		alter table trip
		  add constraint a_trip_arrives_after_it_leaves
		    check (departed_at is null or arrived_at is null or departed_at <= arrived_at),
		  add constraint a_trips_times_say_where
		    check ((departed_at is null and arrived_at is null) or zone is not null)`.execute(db);
	await db.schema
		.alterTable('trip_stop')
		.addCheckConstraint(
			'a_stop_is_left_after_it_is_reached',
			sql`arrived_at is null or departed_at is null or arrived_at <= departed_at`
		)
		.execute();

	await sql`alter table trip_leg alter column miles drop not null`.execute(db);
	await db.schema
		.alterTable('trip_leg')
		/** A time leg's share of its drive's time, in seconds; null on a leg of miles. */
		.addColumn('seconds', 'integer', (c) => c.check(sql`seconds >= 0`))
		.execute();
	await db.schema
		.alterTable('trip_leg')
		.addCheckConstraint('a_leg_bills_one_thing', sql`num_nonnulls(miles, seconds) = 1`)
		.execute();

	await sql`
		insert into service (code, name, unit, time_tracked, bill_to_nearest_seconds, sale_kind_id, reckons_own)
		select 'drive-time', 'Drive time', 'hour', false, 60, id, 'drive_time'
		  from sale_kind where code = 'travel'`.execute(db);

	await sql`alter table service drop constraint a_mile_is_not_timed`.execute(db);
	await db.schema
		.alterTable('service')
		.addCheckConstraint(
			'a_trips_service_is_not_timed',
			sql`not time_tracked or (unit <> 'mile' and reckons_own is distinct from 'drive_time')`
		)
		.execute();

	await sql`drop trigger time_is_not_miles on time_entry`.execute(db);
	await sql`drop trigger an_agreement_covers_no_miles on agreement_service`.execute(db);
	await sql`drop trigger a_trip_bills_miles on trip_leg`.execute(db);
	await sql`drop trigger miles_come_from_trips on service`.execute(db);
	await sql`drop function miles_come_from_trips()`.execute(db);

	await sql`
		create function a_trip_bills_its_own() returns trigger
		language plpgsql as $function$
		DECLARE
		  s record;
		BEGIN
		  IF TG_TABLE_NAME = 'service' THEN
		    IF NEW.unit = 'mile' AND OLD.unit <> 'mile' THEN
		      IF EXISTS (SELECT 1 FROM time_entry WHERE service_id = NEW.id) THEN
		        RAISE EXCEPTION 'time is entered against %, and charged by the mile its hours would bill as miles', NEW.name
		          USING ERRCODE = 'check_violation', CONSTRAINT = 'no_time_on_a_trips_service';
		      END IF;
		      IF EXISTS (SELECT 1 FROM agreement_service WHERE service_id = NEW.id) THEN
		        RAISE EXCEPTION 'an agreement covers %, and none covers what a trip bills', NEW.name
		          USING ERRCODE = 'check_violation', CONSTRAINT = 'no_agreement_covers_a_trip';
		      END IF;
		    END IF;
		    IF EXISTS (SELECT 1 FROM trip_leg WHERE service_id = NEW.id) THEN
		      RAISE EXCEPTION 'trips bill legs as %, counted in the %, which it stays charged by', NEW.name, OLD.unit
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_leg_bills_what_it_counts';
		    END IF;
		    RETURN NULL;
		  END IF;

		  -- Held whatever it is, so its unit cannot change until this is saved,
		  -- and the change then sees this row.
		  SELECT v.unit, v.reckons_own INTO s FROM service v WHERE v.id = NEW.service_id FOR SHARE;
		  IF TG_TABLE_NAME = 'trip_leg' THEN
		    IF (NEW.miles IS NOT NULL AND s.unit <> 'mile')
		       OR (NEW.seconds IS NOT NULL AND s.reckons_own IS DISTINCT FROM 'drive_time') THEN
		      RAISE EXCEPTION 'a leg of miles bills as a service charged by the mile, and a leg of time as Drive time'
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_leg_bills_what_it_counts';
		    END IF;
		  ELSIF s.unit = 'mile' OR s.reckons_own = 'drive_time' THEN
		    IF TG_TABLE_NAME = 'time_entry' THEN
		      RAISE EXCEPTION 'a trip gives a service charged by the mile, or Drive time, what it bills: time is not entered against it'
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'no_time_on_a_trips_service';
		    END IF;
		    RAISE EXCEPTION 'no agreement covers what a trip bills: it covers time, and a trip bills its own'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'no_agreement_covers_a_trip';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create trigger no_time_on_a_trips_service
		after insert or update of service_id on time_entry
		for each row execute function a_trip_bills_its_own()`.execute(db);
	await sql`create trigger no_agreement_covers_a_trip
		after insert or update of service_id on agreement_service
		for each row execute function a_trip_bills_its_own()`.execute(db);
	await sql`create trigger a_leg_bills_what_it_counts
		after insert or update of service_id, miles, seconds on trip_leg
		for each row when (NEW.service_id IS NOT NULL)
		execute function a_trip_bills_its_own()`.execute(db);
	await sql`create trigger a_trip_bills_its_own
		after update of unit on service
		for each row when (NEW.unit <> OLD.unit)
		execute function a_trip_bills_its_own()`.execute(db);

	/** A trip's drive time, paid to whoever drove it: their pay, not a reimbursement. */
	await db.schema
		.alterTable('person_payment_item')
		.addColumn('drive_trip_id', 'uuid', (c) => c.references('trip.id').onDelete('restrict'))
		.execute();
	await sql`alter table person_payment_item drop constraint person_payment_item_is_one_thing`.execute(
		db
	);
	await sql`alter table person_payment_item drop constraint person_payment_item_paid_as_fits`.execute(
		db
	);
	// A trip pays back the vehicle; time, on the job or driving, is pay.
	await sql`
		alter table person_payment_item
		  add constraint person_payment_item_is_one_thing
		    check (num_nonnulls(time_entry_id, trip_id, drive_trip_id, corrects_payment_id) = 1),
		  add constraint person_payment_item_paid_as_fits
		    check ((trip_id is null or paid_as = 'reimbursement')
		           and (time_entry_id is null or paid_as <> 'reimbursement')
		           and (drive_trip_id is null or paid_as <> 'reimbursement'))`.execute(db);
	await sql`create unique index person_payment_item_drive_once
		on person_payment_item (user_id, drive_trip_id) where drive_trip_id is not null`.execute(db);
}
