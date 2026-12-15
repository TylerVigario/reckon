import { db } from '#lib/server/db/index.ts';
import { kindChoices } from '#lib/server/sale-kinds.ts';
import { kindsTaxed } from '#lib/server/agreements.ts';
import type { PageServerLoad } from './$types';

/**
 * An agreement's Terms tab: its terms; whom at the client it could be agreed
 * with; the kinds of sale its charge could be -- offered ones, and its own
 * where that one is retired -- and which are taxed somewhere the business
 * collects; and the client's sites, one of which its charge may be taxed at.
 */
export const load: PageServerLoad = async ({ parent }) => {
	const { agreement, today } = await parent();
	const [contacts, kinds, taxed, sites] = await Promise.all([
		db
			.selectFrom('entity_contact as ec')
			.innerJoin('contact as c', 'c.id', 'ec.contact_id')
			.select(['c.id', 'c.name'])
			.where('ec.entity_id', '=', agreement.entity_id)
			.orderBy('c.name')
			.execute(),
		kindChoices(db),
		kindsTaxed(db, today),
		db
			.selectFrom('site')
			.select(['id', 'display'])
			.where('entity_id', '=', agreement.entity_id)
			.where((eb) =>
				agreement.taxed_at_site_id
					? eb.or([eb('active', '=', true), eb('id', '=', agreement.taxed_at_site_id)])
					: eb('active', '=', true)
			)
			.orderBy('display')
			.execute()
	]);
	return {
		contacts,
		kinds: kinds.filter((k) => k.active || k.id === agreement.sale_kind_id),
		taxed,
		sites
	};
};
