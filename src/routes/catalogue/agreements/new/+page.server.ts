import { businessToday } from '#lib/server/calendar.ts';
import { clientsAndSites } from '#lib/server/choices.ts';
import { db } from '#lib/server/db/index.ts';
import { kindChoices } from '#lib/server/sale-kinds.ts';
import { kindsTaxed } from '#lib/server/agreements.ts';
import type { PageServerLoad } from './$types';

/**
 * Every client, with its sites, so choosing one shows what an agreement can
 * cover; the kinds of sale its charge could be, offered ones; and which of
 * them are taxed somewhere the business collects, for which one for the whole
 * client names the site its charge is taxed at.
 */
export const load: PageServerLoad = async ({ url }) => {
	const day = businessToday();
	const [clients, kinds, taxed] = await Promise.all([
		clientsAndSites(),
		kindChoices(db),
		kindsTaxed(db, day)
	]);
	// ?client=harbor-light-dental starts it on that client, for the way in from a client.
	const asked = url.searchParams.get('client');
	return {
		clients,
		kinds: kinds.filter((k) => k.active),
		taxed,
		today: day,
		chosen: clients.find((c) => c.slug === asked)?.id ?? null
	};
};
