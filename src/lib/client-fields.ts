/**
 * What a client may say about itself.
 *
 * The standing terms of doing business with somebody: how long they have to
 * pay, and how they usually pay. Not what they owe -- that is the invoices' to
 * say and nothing here can move it -- nor where they are exempt from tax,
 * which is each state's (#lib/exemption-fields).
 */
import {
	cap,
	flag,
	no,
	ok,
	oneOf,
	optional,
	parseIn,
	required,
	whole,
	type Parsed
} from './field-rules.ts';
import { toSlug } from './slug.ts';

export type { Parsed };

/**
 * The pages that sit where a client's slug does, /clients/<slug>: a client
 * slugged as one of them could not be reached at its own address. Each is a
 * folder of src/routes/clients, and client-fields.test.ts holds the two
 * lists together.
 */
export const CLIENT_PAGES: readonly string[] = ['contacts', 'new'];

/** How a client usually pays, as the screens offer it; empty is not recorded. */
export const PAYS_BY: { value: string; label: string }[] = [
	{ value: '', label: 'Not recorded' },
	{ value: 'cheque', label: 'Cheque' },
	{ value: 'card', label: 'Card' },
	{ value: 'transfer', label: 'Transfer' },
	{ value: 'cash', label: 'Cash' },
	{ value: 'other', label: 'Something else' }
];

export const CLIENT_FIELDS = {
	name: required('A client needs a name.', cap(160)),

	// What this client is called in a URL. Normalised rather than refused, and
	// never moved by a rename -- a link somebody kept is worth more than a URL
	// that matches the current spelling.
	slug: (raw: string): Parsed => {
		const v = toSlug(raw.trim());
		if (!v) return no('Letters or digits are needed -- that leaves nothing for a URL.');
		if (CLIENT_PAGES.includes(v)) return no(`/clients/${v} is a page of its own. Choose another.`);
		return v.length > 80 ? no('At most 80 characters.') : ok(v);
	},

	// Empty falls back to the operator's own default, which is why it is
	// optional rather than defaulted here: "not set" and "set to the same
	// number" are different facts and the screens show which.
	terms_days: optional(whole(0)),

	payment_method: optional(oneOf(PAYS_BY.map((p) => p.value).filter((v) => v !== ''))),

	active: flag
};

/**
 * What a client is added with: its name, and its terms and how it pays where
 * they are known. Its slug is made from its name unless one is given, and it
 * is active, since it is added because there is work for it.
 */
export const NEW_CLIENT_FIELDS = {
	name: CLIENT_FIELDS.name,
	terms_days: CLIENT_FIELDS.terms_days,
	payment_method: CLIENT_FIELDS.payment_method
};

export type ClientFieldName = keyof typeof CLIENT_FIELDS;

export function parseClientField(name: string, raw: string): Parsed {
	return parseIn(CLIENT_FIELDS, name, raw);
}
