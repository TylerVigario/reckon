import { sql, type NumericString } from 'kysely';
import { db } from '#lib/server/db/index.ts';
import { balances } from '#lib/server/balances.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { TAX_ROUNDING } from '#lib/server/tax-rules.ts';
import { findClient } from '#lib/server/find.ts';
import { fieldOnly } from '#lib/server/mine.ts';
import type { LayoutServerLoad } from './$types';

/**
 * What was recorded for a client, each of which keeps them (ON DELETE
 * RESTRICT). A credit note is on an invoice, which keeps them.
 */
const RECORDED = [
	'time_entry',
	'trip_stop_client',
	'trip_leg',
	'agreement',
	'invoice',
	'payment'
] as const;

/**
 * One client, as each of their tabs heads them (+layout): who they are,
 * whether they are still worked for, what they owe and on how many invoices,
 * and how many sites and contacts they have. Someone with Field reads where a
 * client is and whom to ask for, and nothing of what they owe (#lib/access).
 */
export const load: LayoutServerLoad = async ({ params, locals }) => {
	const { id } = await findClient(params.id);
	const field = fieldOnly(locals);
	const places = await moneyPlaces();
	const owing = balances(TAX_ROUNDING, places).as('b');

	const [client, sites, contacts] = await Promise.all([
		db
			.selectFrom('entity as e')
			.select((eb) => {
				const sent = eb
					.selectFrom(owing)
					.whereRef('b.entity_id', '=', 'e.id')
					.where('b.status', '=', 'sent');
				const owed = sent.select((eb) => eb.fn.sum<NumericString>('b.owed').as('owed')).$asScalar();
				const out = sent
					.where('b.owed', '>', '0')
					.select((eb) => eb.fn.countAll().as('n'))
					.$asScalar();
				return [
					'e.id',
					'e.slug',
					'e.name',
					'e.active',
					sql<string>`round(coalesce(${owed}, 0), ${places}::int)::text`.as('owed'),
					eb.cast<string>(out, 'text').as('out'),
					// Whether anything was recorded for them, which keeps them: they
					// are taken off only while nothing was (DELETE /api/clients/[id]).
					eb
						.or(
							RECORDED.map((t) =>
								eb.exists(eb.selectFrom(t).select('entity_id').whereRef('entity_id', '=', 'e.id'))
							)
						)
						.as('recorded')
				];
			})
			.where('e.id', '=', id)
			.executeTakeFirstOrThrow(),
		db
			.selectFrom('site')
			.select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('n'))
			.where('entity_id', '=', id)
			.where('active', '=', true)
			.executeTakeFirstOrThrow(),
		db
			.selectFrom('entity_contact')
			.select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('n'))
			.where('entity_id', '=', id)
			.executeTakeFirstOrThrow()
	]);

	return {
		client: field ? { ...client, owed: null, out: null, recorded: null } : client,
		counts: { sites: sites.n, contacts: contacts.n }
	};
};
