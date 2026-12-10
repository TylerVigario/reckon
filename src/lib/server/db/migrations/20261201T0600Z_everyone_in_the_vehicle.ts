// EVERYONE IN THE VEHICLE (1 December 2026, #222). A trip named who drove it
// and nobody else: two people driving out to a job together were one person's
// time on the road. A trip now names everyone in it, as a team entry names its
// crew: whoever drove, trip.driven_by, and each rider beside them, trip_rider.
//
// Its time bills at the head count -- the rate for the first person and the
// additional rate for each after, as a team's hour does -- and pays each of
// them by their own time rule on Drive time, each owed and paid apart
// (person_payment_item_drive_once is one each already). Its miles are the
// vehicle's, and bill and pay as they did.
//
// Whoever drove is not a rider as well (a_driver_is_not_a_rider). Who rode
// stands once the trip's time is billed or paid, since it set what was billed
// and who was paid (who_rode_stands): the database refuses it, as a billed
// hour stands, rather than leaving it to whatever saves the trip.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.createTable('trip_rider')
		.addColumn('trip_id', 'uuid', (c) => c.notNull().references('trip.id').onDelete('cascade'))
		.addColumn('user_id', 'uuid', (c) => c.notNull().references('user.id').onDelete('restrict'))
		.addPrimaryKeyConstraint('trip_rider_pkey', ['trip_id', 'user_id'])
		.execute();
	// The trips someone rode in, which they see as their own.
	await db.schema.createIndex('trip_rider_user').on('trip_rider').column('user_id').execute();

	await sql`
		create function everyone_in_the_vehicle() returns trigger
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
		                WHERE l.trip_id = t AND l.seconds IS NOT NULL)
		       OR EXISTS (SELECT 1 FROM person_payment_item WHERE drive_trip_id = t) THEN
		      RAISE EXCEPTION 'who rode in trip % stands: its time is billed or paid by the head', t
		        USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'who_rode_stands';
		    END IF;
		  END LOOP;
		  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
		END $function$`.execute(db);
	await sql`create trigger who_rode_stands
		before insert or update or delete on trip_rider
		for each row execute function everyone_in_the_vehicle()`.execute(db);
	await sql`create trigger a_driver_is_not_a_rider
		before update of driven_by on trip
		for each row when (OLD.driven_by IS DISTINCT FROM NEW.driven_by)
		execute function everyone_in_the_vehicle()`.execute(db);
}
