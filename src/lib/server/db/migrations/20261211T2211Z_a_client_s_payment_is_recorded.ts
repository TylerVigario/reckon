// A CLIENT'S PAYMENT IS RECORDED (11 December 2026). Nothing recorded a client
// paying: a payment and where it went were written by the demo seed alone, so
// a sent invoice stayed owed. A cheque, cash or a transfer is now entered by
// hand, against the client's sent invoices.
//
// ONE ENTERED BY HAND says who entered it, the id it was made with -- so a save
// sent twice is one payment -- and, where there is one, its cheque number or
// the bank's reference, and a note.
//
// IT IS PLACED on its own client's sent invoices, a part on each, and never
// for more than it was. What is not placed is the client's credit, placed on
// a later invoice the same way: so one payment can be placed on one invoice
// twice, a part when it came in and more later, and a placement is a row of
// its own, the pair no longer unique. Whether a placement is more than its
// invoice owes is the application's to say: what an invoice asks for is its
// lines with their tax rounded as sales tax is (#lib/server/balances), which
// is worked out there.
//
// EACH STANDS AS RECORDED. A payment recorded by mistake is taken off, its
// placements with it, and its history keeps what each was and who took it
// off; a placement is not taken off on its own.
import { sql, type Kysely } from 'kysely';
import { recorded } from './20261117T1405Z_the_schema_as_it_stands/record.ts';

const A_REFERENCE = sql`btrim(reference) <> '' and length(reference) <= 60`;
const A_NOTE = sql`btrim(note) <> '' and length(note) <= 500`;

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('payment')
		// The cheque's number, or the bank's reference for a transfer.
		.addColumn('reference', 'text', (c) => c.check(A_REFERENCE))
		.addColumn('note', 'text', (c) => c.check(A_NOTE))
		// Made on the page it was entered on, so a save sent twice is one payment.
		.addColumn('client_uuid', 'uuid', (c) => c.notNull())
		.addColumn('created_by', 'uuid', (c) => c.notNull().references('user.id').onDelete('restrict'))
		.execute();
	await db.schema
		.alterTable('payment')
		.addUniqueConstraint('payment_created_by_client_uuid_key', ['created_by', 'client_uuid'])
		.execute();

	await db.schema
		.alterTable('payment_allocation')
		.dropConstraint('payment_allocation_payment_id_invoice_id_key')
		.execute();
	await db.schema
		.createIndex('payment_allocation_payment')
		.on('payment_allocation')
		.column('payment_id')
		.execute();
	await db.schema
		.createIndex('payment_allocation_invoice')
		.on('payment_allocation')
		.column('invoice_id')
		.execute();

	// Placed on its own client's sent invoices, never for more than it was.
	// The payment is taken FOR UPDATE, so two placements of it at once go one
	// after the other, the second reading what the first placed; the invoice
	// FOR SHARE, as a line is, so it is read as it stands.
	await sql`
		create function a_payment_is_placed_where_it_is_owed() returns trigger
		language plpgsql as $function$
		DECLARE p payment; inv invoice; placed numeric;
		BEGIN
		  SELECT * INTO p FROM payment WHERE id = NEW.payment_id FOR UPDATE;
		  SELECT * INTO inv FROM invoice WHERE id = NEW.invoice_id FOR SHARE;
		  -- Either missing is its foreign key's to refuse.
		  IF p.id IS NULL OR inv.id IS NULL THEN
		    RETURN NEW;
		  END IF;
		  IF inv.entity_id <> p.entity_id THEN
		    RAISE EXCEPTION 'a payment is placed on its own client''s invoices'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_payment_is_placed_on_its_client_s_invoices';
		  END IF;
		  IF inv.status <> 'sent' THEN
		    RAISE EXCEPTION 'invoice % is % -- a payment is placed on a sent invoice', inv.id, inv.status
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_payment_is_placed_on_a_sent_invoice';
		  END IF;
		  SELECT coalesce(sum(amount), 0) INTO placed FROM payment_allocation WHERE payment_id = p.id;
		  IF placed + NEW.amount > p.gross THEN
		    RAISE EXCEPTION 'a payment of % is placed for no more than it was', p.gross
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_payment_places_no_more_than_it_was';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`
		create trigger a_payment_is_placed_where_it_is_owed before insert on payment_allocation
		for each row execute function a_payment_is_placed_where_it_is_owed()`.execute(db);

	// Each stands as it was recorded (stands_as_recorded, a return and a payment).
	await sql`
		create trigger a_client_s_payment_stands before update on payment
		for each row execute function stands_as_recorded('a_client_s_payment_stands')`.execute(db);
	await sql`
		create trigger a_placement_stands before update on payment_allocation
		for each row execute function stands_as_recorded('a_placement_stands')`.execute(db);

	// A placement goes with its payment, and not on its own. No payment found
	// means it is being taken off in this same statement, and the placement is
	// going with it in the cascade.
	await sql`
		create function a_placement_goes_with_its_payment() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF EXISTS (SELECT 1 FROM payment WHERE id = OLD.payment_id) THEN
		    RAISE EXCEPTION 'a placement goes with its payment: one recorded by mistake is taken off'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_placement_goes_with_its_payment';
		  END IF;
		  RETURN OLD;
		END $function$`.execute(db);
	await sql`
		create trigger a_placement_goes_with_its_payment before delete on payment_allocation
		for each row execute function a_placement_goes_with_its_payment()`.execute(db);

	// Who recorded each, or took it off, and when, is its history's.
	await recorded(db, 'payment', { removals: true });
	await recorded(db, 'payment_allocation', { removals: true });
}
