/**
 * What an agreement may say, and what each field accepts.
 *
 * Same contract as the other registries: the page imports it to answer without
 * a round trip, the endpoint imports it because the page is not why a value is
 * safe, and the keys are the allowlist.
 *
 * THREE SHAPES OF WRITE.
 *
 *   AGREEMENT_FIELDS  what it charges and when it runs. Each saves on its own
 *                     as it is left. Which client and site it belongs to is
 *                     not among them: that is what the
 *                     agreement is, from the day it is made.
 *   NEW_AGREEMENT     what an agreement needs before it can exist.
 *   COVERAGE_FIELDS   one service it covers, and its allotment -- whole, so
 *                     saved together: agreement_service_cap_is_whole. What it
 *                     includes is counted as its service is charged: hours,
 *                     or how many of one charged each (a_count_is_whole).
 *                     What a capped period leaves unused lapses, or carries
 *                     over for so many periods, drawn before or after a
 *                     period's own (only_a_cap_carries_over).
 *
 * An agreement is a client's or one site's, and its price is what a period
 * charges: there is nothing to multiply by. There is no default allotment, so
 * an allotment is only ever set here.
 *
 * ITS CHARGE IS A KIND OF SALE, named with no default, as a service's is, and
 * taxed where its kind is: at its site, or, for the client as a whole, at the
 * site it names where its kind is taxed somewhere the business collects
 * (#lib/server/agreements). Which kinds those are is the server's to say, and
 * the page's to be told (taxedSomewhere).
 */
import {
	anId,
	decimal,
	flag,
	isoDate,
	money,
	oneOf,
	optional,
	parseAll,
	parseIn,
	required,
	whole,
	type Parsed
} from './field-rules.ts';
import { everyWord } from './every-word.ts';
import type {
	Allotment,
	BillingInterval,
	FinalPeriodProration,
	Overage,
	ServiceUnit
} from './server/db/database.ts';

export const INTERVALS = everyWord<BillingInterval>()([
	'weekly',
	'monthly',
	'quarterly',
	'annually'
]);
export const PRORATION = everyWord<FinalPeriodProration>()(['daily', 'none']);
export const ALLOTMENTS = everyWord<Allotment>()(['unlimited', 'capped']);
export const OVERAGES = everyWord<Overage>()(['bill', 'no_charge', 'deny']);

const dayOfMonth = (raw: string): Parsed => {
	const n = whole(1)(raw);
	if (!n.ok) return n;
	return Number(n.value) > 31 ? { ok: false, why: 'A day of the month: 1 to 31.' } : n;
};

/** What kind of sale its charge is, which each state collected in answers. */
const kind = required('What kind of sale its charge is.', anId);
/** Where the charge of one for the client as a whole is taxed; empty is nowhere named. */
const taxedAt = optional(anId);

export const AGREEMENT_FIELDS = {
	price: required('What it charges.', money),
	sale_kind_id: kind,
	taxed_at_site_id: taxedAt,
	billing_interval: oneOf(INTERVALS),
	billing_anchor_day: required('Which day of the month it bills on.', dayOfMonth),
	starts_on: required('The day it starts.', isoDate),
	// Empty is open-ended: it runs until somebody ends it.
	ends_on: optional(isoDate),
	final_period_proration: oneOf(PRORATION),
	// Empty is nobody in particular. Must be one of the client's contacts; the
	// schema's agreement_contact_is_the_clients says so.
	contact_id: optional(anId)
};

export function parseAgreementField(field: string, raw: string): Parsed {
	return parseIn(AGREEMENT_FIELDS, field, raw);
}

export const NEW_AGREEMENT_FIELDS = {
	entity_id: required('Which client.', anId),
	// Empty is the client as a whole; a site is that site alone.
	site_id: optional(anId),
	price: required('What it charges.', money),
	sale_kind_id: kind,
	taxed_at_site_id: taxedAt,
	billing_interval: oneOf(INTERVALS),
	starts_on: required('The day it starts.', isoDate)
};

/**
 * Whether an agreement must name the site its charge is taxed at: one for the
 * client as a whole, of a kind some state or area the business collects in
 * taxes (`taxed`, the kinds the server says are).
 */
export const needsTaxedAt = (
	a: { site_id: string | null; sale_kind_id: string | null },
	taxed: readonly string[]
) => !a.site_id && a.sale_kind_id !== null && taxed.includes(a.sale_kind_id);

export function readNewAgreement(fields: Record<string, unknown>) {
	return parseAll(NEW_AGREEMENT_FIELDS, fields);
}

export const COVERAGE_FIELDS = {
	allotment: oneOf(ALLOTMENTS),
	// The agreement's own: its site's, or the client's across its sites. Hours,
	// or how many of a service charged each.
	included: optional(decimal(8, 2)),
	overage: optional(oneOf(OVERAGES)),
	// How many periods after its own what a period leaves unused can be drawn
	// in; empty, it lapses. A smallint.
	carries_for: optional(whole(1, 32767)),
	// Whether a period draws on what it carried in before its own.
	carried_first: optional(flag)
};

/**
 * An allotment as a whole, for a service charged by `unit`: a cap needs what
 * it includes and a rule for past it; unlimited needs neither, and whatever
 * was typed into them is dropped rather than refused -- choosing unlimited is
 * not a mistake about the box. A service charged each is included by how
 * many, so whole: each entry is covered whole or billed whole.
 *
 * A cap that carries over says which a period uses first; one that lapses,
 * or one unlimited, says nothing of it, and what was sent is dropped.
 */
export function readCoverage(fields: Record<string, unknown>, unit: ServiceUnit) {
	const { values, errors } = parseAll(COVERAGE_FIELDS, fields);
	if (Object.keys(errors).length) return { values, errors };
	if (values.allotment === 'capped') {
		if (values.included === null)
			errors.included =
				unit === 'each' ? 'How many times it includes.' : 'How many hours it includes.';
		else if (unit === 'each' && !/^\d+(\.0+)?$/.test(String(values.included)))
			errors.included = 'A whole number of times: each is covered whole or billed whole.';
		if (values.overage === null) errors.overage = 'What happens once they are used.';
		if (values.carries_for === null) values.carried_first = null;
		else if (values.carried_first === null)
			errors.carried_first = 'Which a period uses first: what it carried in, or its own.';
	} else {
		values.included = null;
		values.overage = null;
		values.carries_for = null;
		values.carried_first = null;
	}
	return { values, errors };
}
