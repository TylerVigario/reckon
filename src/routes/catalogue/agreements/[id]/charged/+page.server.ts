import { error } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import { chargingOf } from '#lib/server/charges.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import type { PageServerLoad } from './$types';

/**
 * An agreement's Charged tab: every period it has charged, newest first, and
 * where each charge is -- on a draft, gone out, waiting on Unbilled, or given
 * -- with the client's drafts to put one on; a period begun and not charged,
 * and why; and the next it will charge (#lib/server/charges).
 */
export const load: PageServerLoad = async ({ params, parent }) => {
	const { agreement, today } = await parent();
	const places = await moneyPlaces();
	const [charging, drafts] = await Promise.all([
		chargingOf(db, params.id, today, places),
		db
			.selectFrom('invoice')
			.select(['id', 'number'])
			.where('entity_id', '=', agreement.entity_id)
			.where('status', '=', 'draft')
			.orderBy('created_at')
			.orderBy('id')
			.execute()
	]);
	if (!charging) error(404, 'no such agreement');
	return {
		periods: [...charging.rows].reverse(),
		due: charging.due,
		why: charging.why,
		next: charging.next,
		drafts
	};
};
