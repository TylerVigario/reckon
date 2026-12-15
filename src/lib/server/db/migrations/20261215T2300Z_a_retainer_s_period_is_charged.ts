// A RETAINER'S PERIOD IS CHARGED (15 December 2026, #256). Each period's
// charge goes on the client's oldest draft on the day the period begins, in
// advance, as a line of its own drawn from the period (#lib/server/charges);
// reckon starts a draft where the client has none.
//
// WHAT KIND OF SALE ITS CHARGE IS. A line is taxed as its kind of sale is
// where it is taxed (#lib/server/sale-kinds), so the agreement names its kind,
// as a service and a material do: chosen from the business's kinds, with no
// default. Whether a retainer is taxed is each state's answer for its kind:
// Washington's WAC 458-20-257(4)(a) makes a maintenance agreement a retail
// sale, and California's Reg. 1655(c) leaves an optional contract's charge
// untaxed.
//
// WHERE ITS CHARGE IS TAXED. A site's agreement is taxed at its site. One for
// the client as a whole names, where its kind is taxed somewhere the business
// collects, the site its charge is taxed at, as a line added by hand names
// the site it went to: reckon taxes every line at one site. Whether it must
// is the application's to say, since that turns on each state's answers.
//
// A DRAFT RECKON STARTED names nobody as its starter: nobody chose to start
// it. What reckon writes on its own names nobody in the history either.
//
// A CHARGE'S LINE IS ITS PERIOD'S, and the only line drawn from one. A period
// taken off a draft stays charged, its line gone, until it is put on one by
// hand. A period given charges nothing, so it is on no invoice; one charged
// again goes back on. A charge gone out stays as it went: the days after an
// agreement's end are given back by a credit note, and the period ends with
// the agreement, which is the only change it takes.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable('agreement')
		.addColumn('sale_kind_id', 'uuid', (c) =>
			c.notNull().references('sale_kind.id').onDelete('restrict')
		)
		// Where the charge of an agreement for the client as a whole is taxed.
		.addColumn('taxed_at_site_id', 'uuid')
		.execute();
	await db.schema
		.alterTable('agreement')
		.addForeignKeyConstraint(
			'agreement_taxed_at_site_is_the_clients',
			['taxed_at_site_id', 'entity_id'],
			'site',
			['id', 'entity_id'],
			(f) => f.onDelete('restrict')
		)
		.execute();
	await db.schema
		.alterTable('agreement')
		.addCheckConstraint(
			'a_site_s_agreement_is_taxed_at_its_site',
			sql`site_id is null or taxed_at_site_id is null`
		)
		.execute();

	await sql`alter table invoice alter column created_by drop not null`.execute(db);
	await sql`comment on column invoice.created_by is
		'Who started it. Null: reckon did, to put an agreement''s charge on.'`.execute(db);

	await db.schema
		.alterTable('invoice_line')
		.addCheckConstraint(
			'a_charge_is_drawn_from_its_period',
			sql`(kind = 'recurring') = (agreement_period_id is not null)`
		)
		.execute();

	// A period given is on no invoice, from either side.
	await sql`
		create function a_given_period_is_on_no_invoice() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF TG_TABLE_NAME = 'invoice_line' THEN
		    IF NEW.agreement_period_id IS NOT NULL AND EXISTS (
		         SELECT 1 FROM agreement_period WHERE id = NEW.agreement_period_id AND given) THEN
		      RAISE EXCEPTION 'period % was given: it charges nothing', NEW.agreement_period_id
		        USING ERRCODE = 'check_violation', CONSTRAINT = 'a_given_period_is_on_no_invoice';
		    END IF;
		  ELSIF NEW.given AND EXISTS (
		         SELECT 1 FROM invoice_line WHERE agreement_period_id = NEW.id) THEN
		    RAISE EXCEPTION 'period % is on an invoice: take its charge off first', NEW.id
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_given_period_is_on_no_invoice';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_given_period_is_on_no_invoice
		before insert or update of agreement_period_id on invoice_line
		for each row execute function a_given_period_is_on_no_invoice()`.execute(db);
	await sql`create trigger a_given_period_is_on_no_invoice
		before update of given on agreement_period
		for each row execute function a_given_period_is_on_no_invoice()`.execute(db);

	// A charge on an invoice bills what its period does, and one line of it:
	// checked as the transaction ends, since a period and its line change in
	// the same one.
	await sql`
		create function a_charge_bills_its_period() returns trigger
		language plpgsql as $function$
		DECLARE p uuid;
		BEGIN
		  IF TG_TABLE_NAME = 'invoice_line' THEN p := NEW.agreement_period_id; ELSE p := NEW.id; END IF;
		  IF p IS NOT NULL AND EXISTS (
		       SELECT 1 FROM invoice_line il JOIN agreement_period ap ON ap.id = il.agreement_period_id
		        WHERE ap.id = p AND (il.amount <> ap.amount OR il.qty <> 1 OR il.unit_price <> ap.amount)) THEN
		    RAISE EXCEPTION 'the charge for period % does not bill what the period does', p
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_charge_bills_its_period';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create constraint trigger a_charge_bills_its_period
		after insert or update on invoice_line deferrable initially deferred
		for each row execute function a_charge_bills_its_period()`.execute(db);
	await sql`create constraint trigger a_charge_bills_its_period
		after update on agreement_period deferrable initially deferred
		for each row execute function a_charge_bills_its_period()`.execute(db);

	// A charge gone out is as it went, but for ending sooner with its
	// agreement: what it covered after the end is given back by a credit note.
	await sql`
		create function a_charge_gone_out_stays() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF EXISTS (SELECT 1 FROM invoice_line il JOIN invoice i ON i.id = il.invoice_id
		              WHERE il.agreement_period_id = OLD.id AND i.status <> 'draft')
		     AND (NEW.agreement_id <> OLD.agreement_id OR NEW.period_start <> OLD.period_start
		          OR NEW.amount <> OLD.amount OR NEW.given <> OLD.given
		          OR NEW.period_end > OLD.period_end) THEN
		    RAISE EXCEPTION 'period % has gone out: it only ends sooner, with its agreement', OLD.id
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_charge_gone_out_stays';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_charge_gone_out_stays before update on agreement_period
		for each row execute function a_charge_gone_out_stays()`.execute(db);
}
