import { asItsKind, type Taxes } from '#lib/passed-on.ts';
import type { Reader, Tx } from './db/index.ts';
import type { TaxSource } from './db/database.ts';
import { startIn } from './drafts.ts';
import { siteTaxOf, taxedWhere } from './lines.ts';
import { areaTaxesByState, taxesByState } from './sale-kinds.ts';

/**
 * A LINE RECKON DRAWS ON ITS OWN, from an agreement's period
 * (#lib/server/charges) or from work (#lib/server/work): the draft it goes on,
 * and how it is taxed. Neither is asked of anyone, so each is the rule a line
 * added by hand follows: the client's oldest draft, and its kind of sale as
 * each state the business collects in taxes it, at the site it was for.
 */

/** How a drawn line is taxed: its site, its kind of sale, and what that makes its tax. */
export type DrawnTax = {
	site_id: string | null;
	sale_kind_id: string;
	taxable: boolean;
	tax_rate_pct: string;
	tax_source: TaxSource;
	tax_exemption_id: string | null;
	tax_jurisdiction: string | null;
	tax_state: string | null;
	tax_pieces: string | null;
};

/** What every line drawn on `day` is taxed by, read once for all of them. */
export type TaxTerms = {
	day: string;
	taxes: Taxes;
	areaTaxes: Taxes;
	/** Each site's tax as read on the day, by client and site, so a site is read once. */
	sites: Map<string, Awaited<ReturnType<typeof siteTaxOf>>>;
};

export async function taxTerms(q: Reader, day: string): Promise<TaxTerms> {
	const [taxes, areaTaxes] = await Promise.all([taxesByState(q), areaTaxesByState(q, day)]);
	return { day, taxes, areaTaxes, sites: new Map() };
}

/**
 * How a line of `kindId` for a client at `siteId` is taxed: or that its kind
 * is taxed where the business collects and it names no site, or that its site
 * is in no tax area yet, so neither can be known.
 */
export async function taxedAs(
	q: Reader,
	line: { entityId: string; siteId: string | null; kindId: string },
	terms: TaxTerms
): Promise<{ tax: DrawnTax } | { needsASite: true } | { needsPlacing: string }> {
	const key = `${line.entityId}:${line.siteId}`;
	if (line.siteId && !terms.sites.has(key))
		terms.sites.set(key, await siteTaxOf(q, line.entityId, line.siteId, terms.day));
	const here = (line.siteId && terms.sites.get(key)) || null;
	const now = asItsKind(line.kindId, {
		taxes: terms.taxes,
		areaTaxes: terms.areaTaxes,
		site: here?.tax ?? null
	});
	if (now.needsASite) return { needsASite: true };
	if (now.needsPlacing) return { needsPlacing: here?.label ?? 'Its site' };
	return {
		tax: {
			site_id: here ? line.siteId : null,
			sale_kind_id: line.kindId,
			taxable: now.taxable,
			tax_rate_pct: now.taxRatePct,
			tax_source: now.taxSource,
			tax_exemption_id: now.taxExemption,
			...taxedWhere(now, here, terms.taxes)
		}
	};
}

/** Why reckon cannot start a draft: none can be numbered until the business is named. */
export const NO_BUSINESS = 'Name the business in Settings first, so a draft can be numbered.';

/**
 * The client's oldest draft, held so it cannot go out while a line goes on;
 * or one reckon starts, naming nobody as its starter. A business with no name
 * yet has no numbering, so no draft.
 */
export async function draftFor(
	tx: Tx,
	entityId: string
): Promise<{ id: string } | { why: string }> {
	const had = await tx
		.selectFrom('invoice')
		.select('id')
		.where('entity_id', '=', entityId)
		.where('status', '=', 'draft')
		.orderBy('created_at')
		.orderBy('id')
		.limit(1)
		.forNoKeyUpdate()
		.executeTakeFirst();
	if (had) return had;
	const op = await tx.selectFrom('operator').select('id').executeTakeFirst();
	if (!op) return { why: NO_BUSINESS };
	return startIn(tx, { entityId, userId: null });
}
