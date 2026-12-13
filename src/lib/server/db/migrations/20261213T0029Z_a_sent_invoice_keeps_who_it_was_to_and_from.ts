// A SENT INVOICE KEEPS WHO IT WAS TO AND FROM (13 December 2026). A sent
// invoice had no names of its own: its link and its page read the client's
// name, and the business's name, address, phone and email, as they are now, so
// renaming a client, or the business moving, rewrote every invoice already
// sent (#251). An invoice is a document of original entry (CDTFA Regulation
// 1698(b)(1)(B)), and is kept as it went out.
//
// SENDING COPIES THEM, the database and not the caller: the client's name, and
// the business's trading name, address, phone and email, as they stand when
// the invoice leaves draft, in the same statement. Whatever a caller gives in
// their place is replaced. From then they are fixed with the rest of it, by
// freeze_sent_invoice, which lets only its status, sent time, void reason and
// link expiry move. A draft has none: it names whoever it is for as they are.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('invoice')
		.addColumn('sent_to_name', 'text')
		.addColumn('sent_from_name', 'text')
		.addColumn('sent_from_address', 'text')
		.addColumn('sent_from_phone', 'text')
		.addColumn('sent_from_email', 'text')
		.execute();
	// The business's address, phone and email are whatever it had, none
	// included; its name and the client's are always there to copy.
	await db.schema
		.alterTable('invoice')
		.addCheckConstraint(
			'a_sent_invoice_says_who_it_was_to_and_from',
			sql`case when status = 'draft'
				then num_nonnulls(sent_to_name, sent_from_name, sent_from_address,
				                  sent_from_phone, sent_from_email) = 0
				else sent_to_name is not null and sent_from_name is not null end`
		)
		.execute();

	await sql`
		create function a_sent_invoice_keeps_who_it_was_to_and_from() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF NEW.status = 'draft' OR (TG_OP = 'UPDATE' AND OLD.status <> 'draft') THEN
		    RETURN NEW;
		  END IF;
		  SELECT name INTO NEW.sent_to_name FROM entity WHERE id = NEW.entity_id;
		  SELECT trading_name, address, phone, email
		    INTO NEW.sent_from_name, NEW.sent_from_address, NEW.sent_from_phone, NEW.sent_from_email
		    FROM operator;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_sent_invoice_keeps_who_it_was_to_and_from
		before insert or update of status on invoice
		for each row execute function a_sent_invoice_keeps_who_it_was_to_and_from()`.execute(db);
}
