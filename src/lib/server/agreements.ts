import { needsTaxedAt } from '#lib/agreement-fields.ts';
import type { Reader } from './db/index.ts';
import { areaTaxesByState, refusedKind, taxesByState } from './sale-kinds.ts';

/**
 * WHAT AN AGREEMENT'S CHARGE IS SOLD AS, and where it is taxed, checked as an
 * agreement is made or saved (#lib/agreement-fields): a kind of sale the
 * business offers, and -- for one for the client as a whole whose kind is
 * taxed somewhere the business collects, by a state or an area alone -- the
 * site its charge is taxed at. A site's agreement is taxed at its site and
 * names no other.
 */

/** The kinds of sale taxed somewhere the business collects on `day`, by a state or an area of one. */
export async function kindsTaxed(q: Reader, day: string): Promise<string[]> {
	const [taxes, areaTaxes] = await Promise.all([taxesByState(q), areaTaxesByState(q, day)]);
	return [...new Set([...Object.values(taxes), ...Object.values(areaTaxes)].flat())];
}

/**
 * Why an agreement as it would be saved cannot say what its charge is sold as
 * and where: by the field each is about. `changedKind` where the save names a
 * kind other than the one it had, which must be one offered.
 */
export async function refusedSale(
	q: Reader,
	a: {
		site_id: string | null;
		sale_kind_id: string;
		taxed_at_site_id: string | null;
	},
	day: string,
	changedKind: boolean
): Promise<Record<string, string>> {
	const errors: Record<string, string> = {};
	if (changedKind) {
		const why = await refusedKind(q, a.sale_kind_id);
		if (why) return { sale_kind_id: why };
	}
	if (a.site_id && a.taxed_at_site_id)
		errors.taxed_at_site_id = 'A site’s agreement is taxed at its own site.';
	else if (!a.taxed_at_site_id && needsTaxedAt(a, await kindsTaxed(q, day)))
		errors.taxed_at_site_id =
			'Its kind of sale is taxed where the business collects: choose the site its charge is taxed at.';
	return errors;
}
