/**
 * What a site may say about itself.
 *
 * Same contract as the other two registries: the page imports it to answer
 * without a round trip, the endpoint imports it because the page is not why a
 * value is safe, and the keys are the allowlist -- a request names a field and
 * the column written is this object's own key, which is source text.
 *
 * WHAT IS NOT HERE IS THE POINT. tax_area_id and area_verified_on are absent,
 * and no request can name them: which tax area an address is in, and so its
 * rate, is its authority's answer about it -- in California, CDTFA's
 * (#lib/server/tax-areas) -- and the only way it changes is by asking again.
 * Letting a form write a rate is how a rate goes stale.
 */
import {
	cap,
	decimal,
	flag,
	no,
	ok,
	optional,
	parseIn,
	required,
	whole,
	type Parsed
} from './field-rules.ts';
import { toSlug } from './slug.ts';
import { isState } from './us-states.ts';

export type { Parsed };

/**
 * The pages that sit where a site's slug does, /clients/<client>/sites/<slug>:
 * a site slugged as one of them could not be reached at its own address. Each
 * is a folder of src/routes/clients/[id]/sites, and site-fields.test.ts holds
 * the two lists together.
 */
export const SITE_PAGES: readonly string[] = ['new'];

export const SITE_FIELDS = {
	// What this client calls it. Unique per client, which the database says.
	label: required('A name for the place is needed.', cap(120)),

	// What it is called in a URL, within this client. Normalised rather than
	// refused -- typing "Main Street office" and being told off helps nobody, and the
	// rule is not a secret. Changing it moves the page's address, which is the
	// caller's to handle.
	slug: (raw: string): Parsed => {
		const v = toSlug(raw.trim());
		if (!v) return no('Letters or digits are needed -- that leaves nothing for a URL.');
		if (SITE_PAGES.includes(v)) return no(`…/sites/${v} is a page of its own. Choose another.`);
		return v.length > 80 ? no('At most 80 characters.') : ok(v);
	},

	// The address is chosen from Google's suggestions (8 October 2026), and these
	// are its parts as Google gave them, with the place they are -- never typed.
	// Street, city and postcode are all required, here as in the schema: the
	// CDTFA lookup takes all three or answers nothing, and a site with no rate
	// cannot be billed from. The state is one of the fifty or the District, as
	// the post writes it (#lib/us-states), which is how Google names it.
	street: required('That place has no street: choose a street address.', cap(200)),
	city: required('That place has no city: choose a street address.', cap(120)),
	region: required('That place has no state: choose a street address.', (v) =>
		isState(v) ? ok(v) : no('That place is in no state: choose an address in the United States.')
	),
	postcode: required('That place has no postcode: choose a street address.', cap(20)),
	google_place_id: required("Choose the address from Google's suggestions.", cap(300)),

	// Round trip from the business and back, and the drive there in minutes,
	// typed over Google's route where somebody knows better. Google's own are
	// never a field: they are what Google said, kept beside these. Both
	// optional: empty is Google's figure, and a site nobody could measure still
	// bills for the work done at it.
	typed_round_trip_miles: optional(decimal(8, 1)),
	typed_drive_minutes: optional(whole(0)),

	active: flag
};

export type SiteFieldName = keyof typeof SITE_FIELDS;

/**
 * The fields that, when changed, mean CDTFA has to be asked again. They move
 * together, with the place they are (google_place_id), or not at all.
 */
export const ADDRESS_FIELDS = [
	'street',
	'city',
	'region',
	'postcode'
] as const satisfies readonly SiteFieldName[];

/** Parse one site field by name. An unknown name is refused. */
export function parseSiteField(name: string, raw: string): Parsed {
	return parseIn(SITE_FIELDS, name, raw);
}
