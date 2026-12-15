import { sql } from 'kysely';
import { db } from '#lib/server/db/index.ts';
import { personalToday } from '#lib/server/calendar.ts';
import { clientsAndSites, crewNames, theTeam, timedServices } from '#lib/server/choices.ts';
import { pricesToday } from '#lib/server/prices.ts';
import { fieldOnly, theirWork } from '#lib/server/mine.ts';
import { isOfflineCopy } from '#lib/offline-copy.ts';
import type { PageServerLoad } from './$types';

/**
 * Time: what is running, and what has been captured today.
 *
 * The running timer is NOT here. It lives in the browser's own storage, which
 * is what lets it survive a refresh on a jobsite with no reception -- the server
 * is told when the entry is posted, not while it is being timed. What this load
 * provides is the names and rates a timer needs in order to say what it is
 * timing, and everything already recorded today -- for someone with Field,
 * what they worked (#lib/access).
 *
 * KEPT FOR NO SIGNAL (#lib/offline-copy), it is what the person worked, Full
 * too: everyone else's day needs a connection.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const day = personalToday();
	const monthStart = `${day.slice(0, 8)}01`;
	const offline = isOfflineCopy(url);
	const me = locals.user!.id;
	const mine = fieldOnly(locals) || offline;

	const [month, entries, people, entities, services, prices] = await Promise.all([
		db
			.selectFrom('time_entry')
			.select((eb) =>
				eb
					.cast<string>(eb.fn.coalesce(eb.fn.sum<number>('time_entry.seconds'), eb.lit(0)), 'text')
					.as('seconds')
			)
			.where('time_entry.worked_on', '>=', monthStart)
			.$if(mine, (qb) => qb.where((eb) => theirWork(eb, me)))
			.executeTakeFirstOrThrow(),
		// Today's, newest first. A client's own name for the site, because that
		// is what the person who worked there calls it.
		db
			.selectFrom('time_entry')
			.leftJoin('user as u', 'u.id', 'time_entry.worked_by')
			.innerJoin('service', 'service.id', 'time_entry.service_id')
			.leftJoin('entity', 'entity.id', 'time_entry.entity_id')
			.leftJoin('site', 'site.id', 'time_entry.site_id')
			.leftJoin('invoice_line', 'invoice_line.time_entry_id', 'time_entry.id')
			.leftJoin('invoice', 'invoice.id', 'invoice_line.invoice_id')
			.select((eb) => [
				'time_entry.id',
				'time_entry.seconds',
				// When it was worked, where it was worked, to be shown as it was.
				'time_entry.started_at',
				'time_entry.ended_at',
				'time_entry.zone',
				'time_entry.billable',
				'time_entry.note',
				'time_entry.crew',
				'u.name as worked_by',
				crewNames(eb.ref('time_entry.id')).as('crew_names'),
				'entity.name as entity',
				'site.display as site',
				'service.name as service',
				// A moment: drawn on the page, in the person's own zone.
				'time_entry.created_at as at',
				// Billed is gone out on an invoice; on a draft, it is not yet.
				sql<boolean>`coalesce(invoice.status <> 'draft', false)`.as('invoiced'),
				sql<boolean>`coalesce(invoice.status = 'draft', false)`.as('on_draft')
			])
			.where('time_entry.worked_on', '=', day)
			.$if(mine, (qb) => qb.where((eb) => theirWork(eb, me)))
			.orderBy('time_entry.created_at', 'desc')
			.orderBy('time_entry.id', 'desc')
			.execute(),
		// What a timer needs to describe itself, and to price what it is timing.
		theTeam(),
		clientsAndSites(),
		timedServices(),
		pricesToday()
	]);

	return {
		today: day,
		me,
		monthSeconds: Number(month.seconds),
		entries,
		people,
		entities,
		services,
		prices,
		offline,
		as_of: new Date().toISOString()
	};
};
