// A PAID TRIP KEEPS ITS VEHICLE (25 December 2026, #282). What a trip was driven
// in says whom its miles pay back, and nothing of what they billed: it can be
// named, or put right, after the trip's invoice has gone out, until its miles
// are in a payment. Then it stands (a_paid_trip_keeps_its_vehicle), since the
// payment paid its owner.
//
// AND A TRIP'S MILES PAY ITS OWNER (a_trips_miles_pay_its_owner). A payment
// recorded while the vehicle is put right pays whoever owns the one the trip
// names by then, or is refused. The trip is held FOR SHARE, so neither can slip
// past the other. Checked after the item is written, so a row its own checks
// refuse is refused by them first.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		create function a_paid_trip_keeps_its_vehicle() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF EXISTS (SELECT 1 FROM person_payment_item WHERE trip_id = NEW.id) THEN
		    RAISE EXCEPTION 'the miles of trip % are in a payment, so its vehicle stays as it was paid', NEW.id
		      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'a_paid_trip_keeps_its_vehicle';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_paid_trip_keeps_its_vehicle
		before update of vehicle_id on trip
		for each row when (OLD.vehicle_id IS DISTINCT FROM NEW.vehicle_id)
		execute function a_paid_trip_keeps_its_vehicle()`.execute(db);

	await sql`
		create function a_trips_miles_pay_its_owner() returns trigger
		language plpgsql as $function$
		DECLARE
		  driven_in uuid;
		BEGIN
		  SELECT vehicle_id INTO driven_in FROM trip WHERE id = NEW.trip_id FOR SHARE;
		  IF NOT EXISTS (SELECT 1 FROM vehicle WHERE id = driven_in AND owner_id = NEW.user_id) THEN
		    RAISE EXCEPTION 'the miles of trip % pay whoever owns what it was driven in, and nobody else', NEW.trip_id
		      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'a_trips_miles_pay_its_owner';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create trigger a_trips_miles_pay_its_owner
		after insert on person_payment_item
		for each row when (NEW.trip_id IS NOT NULL)
		execute function a_trips_miles_pay_its_owner()`.execute(db);
}
