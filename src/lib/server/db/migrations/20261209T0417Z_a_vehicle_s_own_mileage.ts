// A VEHICLE'S OWN MILEAGE (9 December 2026, #222). Most businesses charge one
// rate a mile whatever is driven; some charge by what is driven, more a mile
// for a truck than for a car. A trip billed its miles as Mileage, or as another
// service charged by the mile chosen on that trip, each time.
//
// So a vehicle can name the service its miles bill as (mile_service_id), one
// of the business's own charged by the mile; one that names none bills as
// Mileage, reckon's own. A trip bills as its vehicle's, and can still be given
// another; its legs keep what they billed as (trip_leg.service_id).
//
//   a_vehicle_bills_by_the_mile
//         a vehicle names a service charged by the mile and offered, and not
//         Mileage, which naming none already says
//   a_vehicles_service_stays
//         a service a vehicle names stays charged by the mile, and offered
//
// They span the vehicle and the service, so they are a trigger. A vehicle
// naming a service holds the service's row while it looks, so a vehicle and a
// change to the service saved at once cannot both pass.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('vehicle')
		/** The service its miles bill as; null for Mileage. */
		.addColumn('mile_service_id', 'uuid', (c) => c.references('service.id').onDelete('restrict'))
		.execute();

	await sql`
		create function a_vehicle_bills_by_the_mile() returns trigger
		language plpgsql as $function$
		DECLARE
		  s record;
		  v text;
		BEGIN
		  IF TG_TABLE_NAME = 'service' THEN
		    SELECT name INTO v FROM vehicle WHERE mile_service_id = NEW.id ORDER BY name LIMIT 1;
		    IF v IS NULL THEN
		      RETURN NULL;
		    END IF;
		    IF NEW.unit <> OLD.unit THEN
		      RAISE EXCEPTION 'the % bills its miles as %, which stays charged by the mile', v, NEW.name
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_vehicles_service_stays';
		    END IF;
		    RAISE EXCEPTION 'the % bills its miles as %, which stays offered', v, NEW.name
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_vehicles_service_stays';
		  END IF;

		  -- Held, so it cannot change its unit or go off sale until this is
		  -- saved, and the change then sees this row.
		  SELECT unit, active, reckons_own INTO s FROM service WHERE id = NEW.mile_service_id FOR SHARE;
		  IF s.unit <> 'mile' OR NOT s.active THEN
		    RAISE EXCEPTION 'the % bills its miles as a service charged by the mile, and offered', NEW.name
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_vehicle_bills_by_the_mile';
		  END IF;
		  IF s.reckons_own IS NOT NULL THEN
		    RAISE EXCEPTION 'the % names a service of the business''s own: one that names none bills as Mileage', NEW.name
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_vehicle_bills_by_the_mile';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create trigger a_vehicle_bills_by_the_mile
		after insert or update of mile_service_id on vehicle
		for each row when (NEW.mile_service_id IS NOT NULL)
		execute function a_vehicle_bills_by_the_mile()`.execute(db);
	await sql`create trigger a_vehicles_service_stays
		after update of unit, active on service
		for each row when (NEW.unit <> OLD.unit OR (OLD.active AND NOT NEW.active))
		execute function a_vehicle_bills_by_the_mile()`.execute(db);
}
