/**
 * The pieces every field rule is built from.
 *
 * Shared by every registry: the operator's settings and a service's terms are
 * different vocabularies, but
 * "a whole number, at least 1" and "NUMERIC(8,2)" mean the same thing in both,
 * and a second copy of `decimal` would be a second copy to get wrong.
 *
 * Everything here is shared by the browser and the server. Nothing in it may
 * import from #lib/server.
 */

import { currency, currencyPlaces, MONEY_WHOLE } from './currency.ts';
import { Decimal } from './decimal.ts';

export type Parsed =
	{ ok: true; value: string | number | boolean | null } | { ok: false; why: string };

export const ok = (value: string | number | boolean | null): Parsed => ({ ok: true, value });
export const no = (why: string): Parsed => ({ ok: false, why });

export type Parse = (raw: string) => Parsed;

/** A registry is a vocabulary: its keys are the fields, and nothing else is. */
export type Registry = Record<string, Parse>;

/**
 * Zero-width characters and soft hyphens. They come along with text copied
 * from documents and web pages, and no field shows them. Written as escapes so
 * that this file does not hide them too.
 *
 * Removed rather than refused: nobody puts one in on purpose, and an error
 * about a character nobody can see gives them nothing to fix.
 */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;

/** Control characters, including the NUL that Postgres refuses outright. */
// eslint-disable-next-line no-control-regex -- the control characters ARE the subject
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Nothing behind these registries is a document. Anything longer is not a mistake. */
const ABSURD = 1000;

export const text = (v: string): Parsed => ok(v);

/** Empty means "not set", which the column allows. */
export const optional =
	(fn: Parse): Parse =>
	(raw) => {
		const v = raw.trim();
		return v === '' ? ok(null) : fn(v);
	};

/** Empty means the column's own default, because the column is NOT NULL. */
export const orDefault =
	(fallback: string, fn: Parse = text): Parse =>
	(raw) => {
		const v = raw.trim();
		return v === '' ? ok(fallback) : fn(v);
	};

export const required =
	(why: string, fn: Parse = text): Parse =>
	(raw) => {
		const v = raw.trim();
		return v === '' ? no(why) : fn(v);
	};

/** A length nobody would reach by typing what the field is for. */
export const cap =
	(n: number, fn: Parse = text): Parse =>
	(v) =>
		v.length > n ? no(`At most ${n} characters.`) : fn(v);

export const oneOf =
	(allowed: readonly string[]): Parse =>
	(v) =>
		allowed.includes(v) ? ok(v) : no(`Must be one of: ${allowed.join(', ')}.`);

/**
 * Whole numbers only: "12abc" is a typo, not twelve. The upper bound is the
 * column's, not a policy -- these are Postgres `integer`s, and a value above it
 * is an overflow rather than a large number.
 */
const INT4_MAX = 2147483647;
export const whole =
	(least: number, most = INT4_MAX): Parse =>
	(v) => {
		if (!/^\d+$/.test(v)) return no('Must be a whole number.');
		const n = Number.parseInt(v, 10);
		if (n > INT4_MAX) return no('That number is too large.');
		if (n > most) return no(`Must be ${most} or less.`);
		return n < least ? no(`Must be ${least} or more.`) : ok(n);
	};

/**
 * NUMERIC(precision, scale), stated the way the column states it.
 *
 * The value is kept as a string all the way to Postgres. Money and rates are
 * NUMERIC, and parsing one into a JS number is how cents go missing -- the same
 * rule db.ts enforces coming the other way.
 */
export const decimal =
	(precision: number, scale: number): Parse =>
	(v) => {
		const room = precision - scale;
		if (new RegExp(`^\\d{1,${room}}(\\.\\d{1,${scale}})?$`).test(v)) return ok(v);
		if (!/^\d+(\.\d+)?$/.test(v)) return no('Must be a number, and not negative.');
		const [, after = ''] = v.split('.');
		if (after.length > scale) return no(`At most ${scale} decimal place${scale === 1 ? '' : 's'}.`);
		return no(`At most ${room} digit${room === 1 ? '' : 's'} before the decimal point.`);
	};

/**
 * A tax rate, or a share of one, as a percentage: NUMERIC(7, 4), as a piece
 * and a line keep it, and under 100.
 */
export const percentage: Parse = (v) => {
	const parsed = decimal(7, 4)(v);
	if (!parsed.ok) return parsed;
	return Decimal.from(v).lt('100') ? parsed : no('A percentage under 100: 4.6 for 4.6%.');
};

/**
 * An amount of money: no more places than the business's currency has -- two
 * for dollars, none for yen, three for dinars (#lib/currency) -- and no more
 * whole digits than a money column holds.
 *
 * The currency is asked when a value is checked, not when the registry is
 * made, because it is a setting and the registry is a constant.
 */
export const money: Parse = (v) => {
	const code = currency();
	const places = currencyPlaces(code);
	const shape = places ? `(\\.\\d{1,${places}})?` : '';
	if (new RegExp(`^\\d{1,${MONEY_WHOLE}}${shape}$`).test(v)) return ok(v);
	if (!/^\d+(\.\d+)?$/.test(v)) return no('Must be a number, and not negative.');
	const [, after = ''] = v.split('.');
	if (after.length > places)
		return no(
			places
				? `At most ${places} decimal place${places === 1 ? '' : 's'} in ${code}.`
				: `No decimal places in ${code}.`
		);
	return no(`At most ${MONEY_WHOLE} digits before the decimal point.`);
};

const ATEXT = String.raw`[A-Za-z0-9!#$%&'*+/=?^_\x60{|}~-]`;
const LABEL = String.raw`[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?`;
const TOP_LABEL = String.raw`[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?`;
const EMAIL_ADDRESS = new RegExp(
	String.raw`^(?=[^@]{1,64}@)${ATEXT}+(?:\.${ATEXT}+)*@(?:${LABEL}\.)+${TOP_LABEL}$`
);

/**
 * An email address alone, in the one form every program that reads it reads
 * the same way: nodemailer sends to exactly this mailbox, and nothing that
 * checks it reads another.
 *
 * Before the @, RFC 5322's dot-atom (section 3.2.3): letters, digits and
 * !#$%&'*+/=?^_`{|}~- in runs joined by single dots, at most 64 of them (RFC
 * 5321 section 4.5.3.1.1). After it, the labels the HTML Standard's
 * `<input type="email">` takes, at least two, the last starting with a
 * letter: "the highest-level component label will be alphabetic" (RFC 1123
 * section 2.1), and a domain ending in a number is read as an IP address.
 *
 * Not the comments, quoted strings, angle brackets, groups or spaces RFC 5322
 * also allows, which the HTML Standard leaves out as "unfamiliar to most
 * users": with them, a mail program and a person can read one address as two
 * different mailboxes (nodemailer's GHSA-2rr7-3r8j-j22f and
 * GHSA-7j7x-qp4q-rwj3).
 */
export const isEmailAddress = (v: string) => EMAIL_ADDRESS.test(v);

/** An email as signing in reads it: an address alone, lowercased. */
export const anEmail: Parse = (v) =>
	isEmailAddress(v)
		? ok(v.toLowerCase())
		: no('Enter an email address in the correct format, like name@example.com.');

/**
 * A phone number, kept exactly as it was typed.
 *
 * The operator's number heads every invoice, written however the business
 * writes it: with dashes, dots, brackets or nothing between the digits.
 * Rewriting it into E.164 would change how the business presents itself.
 *
 * The check is on length alone, with no idea of country -- the operator records
 * none, and a country guessed from the time zone is wrong for anyone with
 * customers abroad. Seven digits is about the shortest a dialled number gets,
 * and E.164 allows fifteen with the country code; anything in between passes,
 * separators and all.
 *
 * An extension is kept, since it is part of how the number is read out:
 * "020 7946 0958 ext. 214".
 */
export function phone(v: string): Parsed {
	const parts = v.split(/\s*(?:ext\.?|x|#)\s*/i);
	if (parts.length > 2) return no('One extension, not two.');
	const [dial, ext] = parts;

	if (!/^\+?[\d\s().-]+$/.test(dial)) return no('Digits, and + ( ) - . or spaces. Nothing else.');

	const digits = dial.replace(/\D/g, '');
	if (digits.length < 7) return no('Too short to be a phone number.');
	if (digits.length > 15) return no('Too long \u2014 15 digits is the international maximum.');

	if (ext !== undefined && !/^\d{1,6}$/.test(ext)) return no('An extension is up to six digits.');
	return ok(v.trim());
}

/**
 * A switch. The page sends the word, not a checkbox's absence: an unchecked box
 * sends nothing at all, and "nothing" is indistinguishable from "the field was
 * not on the form" -- which is how a flag silently clears itself.
 *
 * IT RETURNS A REAL BOOLEAN, and that is not a tidiness point. The value goes
 * to a boolean column and back to the page as what was saved, and a page that
 * is handed the string 'false' reads it as true -- a switch shown on that is
 * off.
 *
 * Every other rule here returns a string on purpose, because NUMERIC must not
 * pass through a JS number. A boolean is the exception, and this is why.
 */
export const flag: Parse = (v) => {
	const t = v.trim().toLowerCase();
	if (t === 'true' || t === 'yes' || t === 'on') return ok(true);
	if (t === 'false' || t === 'no' || t === 'off') return ok(false);
	return no('Must be true or false.');
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A row's id, as the page was given it. Anything else is not a reference. */
export const anId: Parse = (v) =>
	UUID.test(v) ? ok(v.toLowerCase()) : no('That is not one of ours.');

/**
 * A calendar day, as a date input sends it: YYYY-MM-DD, and a day that exists.
 * 2026-02-30 is refused here rather than rolled into March by whatever parses
 * it next.
 */
export const isoDate: Parse = (v) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return no('A date, as YYYY-MM-DD.');
	try {
		Temporal.PlainDate.from(v);
	} catch {
		return no('There is no such day.');
	}
	return ok(v);
};

/**
 * Parse one field of one registry. An unknown name is refused, never guessed at.
 *
 * Cleaning happens here rather than inside each rule, so there is one place
 * that decides what a value may be made of, and no field can be added to any
 * registry that forgets to ask.
 */
export function parseIn(registry: Registry, name: string, raw: string): Parsed {
	const parse = registry[name];
	if (!parse) return no(`There is no setting called ${name}.`);
	if (raw.length > ABSURD) return no('That is far longer than this field is for.');
	if (CONTROL.test(raw)) return no('That contains a control character.');
	return parse(raw.replace(INVISIBLE, ''));
}

/**
 * Every field of a registry, from one submission. Fields not sent are parsed as
 * empty, so a required one answers "this is needed" rather than passing
 * unmentioned; anything that is not text or a number is refused by name.
 */
export function parseAll(
	registry: Registry,
	fields: Record<string, unknown>
): { values: Record<string, string | number | boolean | null>; errors: Record<string, string> } {
	const values: Record<string, string | number | boolean | null> = {};
	const errors: Record<string, string> = {};
	for (const name of Object.keys(registry)) {
		const raw = fields[name];
		if (raw !== null && raw !== undefined && typeof raw !== 'string' && typeof raw !== 'number') {
			errors[name] = 'Expected a value, not a structure.';
			continue;
		}
		const parsed = parseIn(registry, name, raw === null || raw === undefined ? '' : String(raw));
		if (parsed.ok) values[name] = parsed.value;
		else errors[name] = parsed.why;
	}
	return { values, errors };
}
