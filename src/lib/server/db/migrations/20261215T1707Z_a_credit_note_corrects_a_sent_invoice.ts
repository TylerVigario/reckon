// A CREDIT NOTE CORRECTS A SENT INVOICE (15 December 2026). A sent invoice is
// fixed, and a correction is a credit note, yet nothing wrote one: the tables
// were planned, a lump against the client with a kind and nothing of which
// invoice or whose tax (#260). They are made again, as a credit note is
// written.
//
// IT NAMES THE SENT INVOICE IT CORRECTS and credits its lines, each in whole or
// in part, each giving back its own share of tax. California excludes a return
// only where the full price, "including that portion designated as 'sales
// tax'", is credited (Reg. 1655(a)(1)), and reckon works its sales tax out from
// lines, so a credit note says, line by line, what it gives back of each: of
// its price, and the tax on that. A line taxed that should not have been is
// given back whole and billed again as it should have been. A line is never
// credited for more of its price than it was billed; whether the tax given back
// is more than the line's share is the application's to say, since that share
// is the invoice's tax rounded as the tax's rule rounds it
// (#lib/server/tax-rules).
//
// IT IS ISSUED AS IT IS WRITTEN: there is no draft. Its lines are written with
// it, in the same transaction, and it has at least one; then it stands. It has
// its own number, from its own series beside the invoices' (operator), and its
// own link, which opens it for the client without signing in. It keeps who it
// went to and from, as a sent invoice does, copied by the database as it is
// issued.
//
// ONE ISSUED BY MISTAKE IS VOIDED, never taken off: it keeps its number and
// says who voided it, when, and why. What it credited is owed again.
//
// WHAT IT GIVES BACK is the client's credit, placed on their sent invoices
// (credit_application) -- first the one it corrects, then what else they owe
// -- and never for more than it gave. A placement stands; it goes only when its
// credit note is voided.
import { sql, type Kysely } from 'kysely';
import { recorded } from './20261117T1405Z_the_schema_as_it_stands/record.ts';

const MONEY = sql`numeric(13, 3)`;
const WHY = (col: string) => sql`btrim(${sql.ref(col)}) <> '' and length(${sql.ref(col)}) <= 500`;

export async function up(db: Kysely<any>): Promise<void> {
	// Never written but by the demo seed, and never by production.
	await db.schema.dropTable('credit_application').execute();
	await db.schema.dropTable('credit_note').execute();
	await db.schema.dropType('credit_note_kind').execute();

	// Its own series, beside the invoices'.
	await db.schema
		.alterTable('operator')
		.addColumn('credit_note_number_format', 'text', (c) => c.notNull().defaultTo('CN-0000'))
		.addColumn('next_credit_note_number', 'integer', (c) => c.notNull().defaultTo(1))
		.execute();
	await db.schema
		.alterTable('operator')
		.addCheckConstraint('operator_next_credit_note_number_check', sql`next_credit_note_number > 0`)
		.execute();

	await db.schema
		.createTable('credit_note')
		.addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`uuidv7()`))
		.addColumn('number', 'text', (c) => c.notNull().unique())
		.addColumn('invoice_id', 'uuid', (c) =>
			c.notNull().references('invoice.id').onDelete('restrict')
		)
		// The business's day it was issued: the period its tax comes back in.
		.addColumn('issued_on', 'date', (c) => c.notNull())
		.addColumn('reason', 'text', (c) => c.notNull().check(WHY('reason')))
		// What opens it for the client: 32 random bytes, base64url (#lib/client-link).
		.addColumn('public_token', 'text', (c) => c.notNull().unique())
		// Who it went to and from, as they stood when it was issued: copied by
		// the database (below), whatever a caller gives.
		.addColumn('issued_to_name', 'text')
		.addColumn('issued_from_name', 'text')
		.addColumn('issued_from_address', 'text')
		.addColumn('issued_from_phone', 'text')
		.addColumn('issued_from_email', 'text')
		// Made on the page it was written on, so a save sent twice is one.
		.addColumn('client_uuid', 'uuid', (c) => c.notNull())
		.addColumn('created_by', 'uuid', (c) => c.notNull().references('user.id').onDelete('restrict'))
		.addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
		// The transaction that issued it, which alone writes its lines: set by
		// the database (below), whatever a caller gives. The whole transaction's,
		// a savepoint's included, and 64 bits, so it never wraps.
		.addColumn('issued_in', sql`xid8`, (c) => c.notNull().defaultTo(sql`pg_current_xact_id()`))
		// The business's day it was voided: the period its tax is owed again in.
		.addColumn('voided_on', 'date')
		.addColumn('voided_by', 'uuid', (c) => c.references('user.id').onDelete('restrict'))
		.addColumn('void_reason', 'text', (c) => c.check(WHY('void_reason')))
		.addUniqueConstraint('credit_note_created_by_client_uuid_key', ['created_by', 'client_uuid'])
		.addCheckConstraint(
			'a_credit_note_says_who_it_was_to_and_from',
			sql`issued_to_name is not null and issued_from_name is not null`
		)
		.addCheckConstraint(
			'a_void_says_who_when_and_why',
			sql`num_nonnulls(voided_on, voided_by, void_reason) in (0, 3)`
		)
		.execute();
	await db.schema
		.createIndex('credit_note_invoice')
		.on('credit_note')
		.column('invoice_id')
		.execute();

	await db.schema
		.createTable('credit_note_line')
		.addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`uuidv7()`))
		.addColumn('credit_note_id', 'uuid', (c) =>
			c.notNull().references('credit_note.id').onDelete('restrict')
		)
		.addColumn('invoice_line_id', 'uuid', (c) =>
			c.notNull().references('invoice_line.id').onDelete('restrict')
		)
		// Of the line's price, what is given back.
		.addColumn('amount', MONEY, (c) => c.notNull())
		// Of the line's tax, what is given back with it, at the currency's places.
		.addColumn('tax', MONEY, (c) => c.notNull().check(sql`tax >= 0`))
		.addUniqueConstraint('credit_note_line_credit_note_id_invoice_line_id_key', [
			'credit_note_id',
			'invoice_line_id'
		])
		.addCheckConstraint('a_credit_gives_something_back', sql`amount > 0`)
		.execute();
	await db.schema
		.createIndex('credit_note_line_invoice_line')
		.on('credit_note_line')
		.column('invoice_line_id')
		.execute();

	await db.schema
		.createTable('credit_application')
		.addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`uuidv7()`))
		.addColumn('credit_note_id', 'uuid', (c) =>
			c.notNull().references('credit_note.id').onDelete('restrict')
		)
		.addColumn('invoice_id', 'uuid', (c) =>
			c.notNull().references('invoice.id').onDelete('restrict')
		)
		.addColumn('amount', MONEY, (c) => c.notNull().check(sql`amount > 0`))
		.execute();
	await db.schema
		.createIndex('credit_application_credit_note')
		.on('credit_application')
		.column('credit_note_id')
		.execute();
	await db.schema
		.createIndex('credit_application_invoice')
		.on('credit_application')
		.column('invoice_id')
		.execute();

	// Issued against a sent invoice, keeping who it went to and from: the
	// client as they are named now, and the business as it stands. Whatever a
	// caller gives in their place is replaced.
	await sql`
		create function a_credit_note_corrects_a_sent_invoice() returns trigger
		language plpgsql as $function$
		DECLARE inv invoice;
		BEGIN
		  SELECT * INTO inv FROM invoice WHERE id = NEW.invoice_id FOR SHARE;
		  -- Missing is its foreign key's to refuse.
		  IF inv.id IS NULL THEN
		    RETURN NEW;
		  END IF;
		  IF inv.status <> 'sent' THEN
		    RAISE EXCEPTION 'invoice % is % -- a credit note corrects a sent invoice', inv.number, inv.status
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_corrects_a_sent_invoice';
		  END IF;
		  NEW.issued_in := pg_current_xact_id();
		  SELECT name INTO NEW.issued_to_name FROM entity WHERE id = inv.entity_id;
		  SELECT trading_name, address, phone, email
		    INTO NEW.issued_from_name, NEW.issued_from_address, NEW.issued_from_phone, NEW.issued_from_email
		    FROM operator;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_credit_note_corrects_a_sent_invoice before insert on credit_note
		for each row execute function a_credit_note_corrects_a_sent_invoice()`.execute(db);

	// It stands as issued: what may change is its void, once.
	await sql`
		create function a_credit_note_stands() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF TG_OP = 'UPDATE' AND OLD.voided_on IS NULL AND NEW.voided_on IS NOT NULL
		     AND (to_jsonb(NEW) - 'voided_on' - 'voided_by' - 'void_reason')
		       = (to_jsonb(OLD) - 'voided_on' - 'voided_by' - 'void_reason') THEN
		    RETURN NEW;
		  END IF;
		  RAISE EXCEPTION 'a credit note stands as it was issued: one issued by mistake is voided'
		    USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_stands';
		END $function$`.execute(db);
	await sql`create trigger a_credit_note_stands before update or delete on credit_note
		for each row execute function a_credit_note_stands()`.execute(db);

	// It credits something: checked as the transaction that issues it ends, its
	// lines written by then.
	await sql`
		create function a_credit_note_credits_something() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF NOT EXISTS (SELECT 1 FROM credit_note_line WHERE credit_note_id = NEW.id) THEN
		    RAISE EXCEPTION 'credit note % credits nothing', NEW.number
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_credits_something';
		  END IF;
		  RETURN NULL;
		END $function$`.execute(db);
	await sql`create constraint trigger a_credit_note_credits_something after insert on credit_note
		deferrable initially deferred
		for each row execute function a_credit_note_credits_something()`.execute(db);

	// A line of it is written with it, of its own invoice, and no line is
	// credited for more of its price than it was billed, by every credit note
	// that stands. The invoice's line is taken FOR NO KEY UPDATE, so two credit
	// notes crediting it at once go one after the other, the second reading
	// what the first gave back.
	await sql`
		create function a_credit_note_line_is_its_invoice_s() returns trigger
		language plpgsql as $function$
		DECLARE cn credit_note; il invoice_line; credited numeric;
		BEGIN
		  SELECT * INTO cn FROM credit_note WHERE id = NEW.credit_note_id;
		  SELECT * INTO il FROM invoice_line WHERE id = NEW.invoice_line_id FOR NO KEY UPDATE;
		  IF cn.id IS NULL OR il.id IS NULL THEN
		    RETURN NEW;
		  END IF;
		  IF cn.issued_in <> pg_current_xact_id() OR cn.voided_on IS NOT NULL THEN
		    RAISE EXCEPTION 'credit note % is issued: its lines are written with it', cn.number
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_s_lines_are_written_with_it';
		  END IF;
		  IF il.invoice_id <> cn.invoice_id THEN
		    RAISE EXCEPTION 'credit note % credits the lines of the invoice it corrects', cn.number
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_credits_its_invoice_s_lines';
		  END IF;
		  SELECT coalesce(sum(l.amount), 0) INTO credited
		    FROM credit_note_line l JOIN credit_note n ON n.id = l.credit_note_id
		   WHERE l.invoice_line_id = il.id AND n.voided_on IS NULL;
		  IF credited + NEW.amount > il.amount THEN
		    RAISE EXCEPTION 'a line of % is credited for no more than it was', il.amount
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_line_is_credited_no_more_than_it_was';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger a_credit_note_line_is_its_invoice_s before insert on credit_note_line
		for each row execute function a_credit_note_line_is_its_invoice_s()`.execute(db);
	await sql`
		create function a_credit_note_line_stands() returns trigger
		language plpgsql as $function$
		BEGIN
		  RAISE EXCEPTION 'a credit note''s line stands as it was issued: one issued by mistake is voided'
		    USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_line_stands';
		END $function$`.execute(db);
	await sql`create trigger a_credit_note_line_stands before update or delete on credit_note_line
		for each row execute function a_credit_note_line_stands()`.execute(db);

	// Its credit is placed on its own client's sent invoices, while it stands,
	// and never for more than it gave. The credit note is taken FOR UPDATE, so
	// two placements of it at once go one after the other; the invoice FOR
	// SHARE, as a payment's is.
	await sql`
		create function credit_is_placed_where_it_is_owed() returns trigger
		language plpgsql as $function$
		DECLARE cn credit_note; inv invoice; client uuid; gave numeric; placed numeric;
		BEGIN
		  SELECT * INTO cn FROM credit_note WHERE id = NEW.credit_note_id FOR UPDATE;
		  SELECT * INTO inv FROM invoice WHERE id = NEW.invoice_id FOR SHARE;
		  IF cn.id IS NULL OR inv.id IS NULL THEN
		    RETURN NEW;
		  END IF;
		  IF cn.voided_on IS NOT NULL THEN
		    RAISE EXCEPTION 'credit note % is void: it gives nothing', cn.number
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_void_credit_note_gives_nothing';
		  END IF;
		  SELECT entity_id INTO client FROM invoice WHERE id = cn.invoice_id;
		  IF inv.entity_id <> client THEN
		    RAISE EXCEPTION 'credit is placed on its own client''s invoices'
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_is_placed_on_its_client_s_invoices';
		  END IF;
		  IF inv.status <> 'sent' THEN
		    RAISE EXCEPTION 'invoice % is % -- credit is placed on a sent invoice', inv.number, inv.status
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_is_placed_on_a_sent_invoice';
		  END IF;
		  SELECT coalesce(sum(amount + tax), 0) INTO gave FROM credit_note_line WHERE credit_note_id = cn.id;
		  SELECT coalesce(sum(amount), 0) INTO placed FROM credit_application WHERE credit_note_id = cn.id;
		  IF placed + NEW.amount > gave THEN
		    RAISE EXCEPTION 'credit note % gives % and places no more', cn.number, gave
		      USING ERRCODE = 'check_violation', CONSTRAINT = 'a_credit_note_places_no_more_than_it_gives';
		  END IF;
		  RETURN NEW;
		END $function$`.execute(db);
	await sql`create trigger credit_is_placed_where_it_is_owed before insert on credit_application
		for each row execute function credit_is_placed_where_it_is_owed()`.execute(db);

	// A placement stands, and goes only with its credit note's void.
	await sql`
		create function a_placement_of_credit_stands() returns trigger
		language plpgsql as $function$
		BEGIN
		  IF TG_OP = 'DELETE'
		     AND (SELECT voided_on FROM credit_note WHERE id = OLD.credit_note_id) IS NOT NULL THEN
		    RETURN OLD;
		  END IF;
		  RAISE EXCEPTION 'a placement of credit stands: it goes when its credit note is voided'
		    USING ERRCODE = 'check_violation', CONSTRAINT = 'a_placement_of_credit_stands';
		END $function$`.execute(db);
	await sql`create trigger a_placement_of_credit_stands before update or delete on credit_application
		for each row execute function a_placement_of_credit_stands()`.execute(db);

	// Who issued each, voided it or took a placement off, and when, is its history's.
	await recorded(db, 'credit_note');
	await recorded(db, 'credit_note_line');
	await recorded(db, 'credit_application', { removals: true });
}
