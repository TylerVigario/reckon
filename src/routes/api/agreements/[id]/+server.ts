import { placeWork, placeWorkOfAgreement } from '#lib/server/work.ts';
import type { Updateable } from 'kysely';
import { asUser, db, type Tx } from '#lib/server/db/index.ts';
import { refusedSale } from '#lib/server/agreements.ts';
import { chargesOf, reckonCharges } from '#lib/server/charges.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { dated, span } from '#lib/format.ts';
import type { Agreement } from '#lib/server/db/database.ts';
import { isTie, placeOf, tiedWith } from '#lib/server/agreement-tie.ts';
import {
	pgError,
	refuse,
	refuseIfTheDatabaseSaidSo,
	stillReferenced
} from '#lib/server/field-errors.ts';
import { UUID } from '#lib/field-rules.ts';
import { parseAgreementField } from '#lib/agreement-fields.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';

/**
 * Saves what an agreement charges and when it runs, a field at a time.
 *
 * Its charges follow it, in the same transaction (#lib/server/charges): each
 * not gone out is what the terms now give it, and one gone out stays as it
 * went. So it starts no later than a charge gone out, and ends no sooner than
 * the day the last one began; an end inside that one gives the days after it
 * back by a credit note, where it charges the days it ran.
 */
class Refusal extends Error {
	constructor(readonly errors: Record<string, string>) {
		super('refused');
	}
}

/** Why the agreement cannot start or end when it would, for a charge gone out. */
async function refusedByWhatWent(
	tx: Tx,
	id: string,
	row: Record<string, unknown>,
	starts: string,
	ends: string | null
): Promise<Record<string, string> | null> {
	const went = (await chargesOf(tx, id)).filter((r) => r.line?.sent);
	if (!went.length) return null;
	const [first, last] = [went[0], went[went.length - 1]];
	if ('starts_on' in row && starts > first.periodStart)
		return {
			starts_on: `Its charge from ${dated(first.periodStart)} went out on ${first.invoice!.number}: it starts that day at the latest.`
		};
	if ('ends_on' in row && ends !== null && ends < last.periodStart)
		return {
			ends_on: `Its charge for ${span(last.periodStart, last.periodEnd)} went out on ${last.invoice!.number}: it ends ${dated(last.periodStart)} at the earliest.`
		};
	return null;
}

const MOST_AT_ONCE = 4;

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No agreement with that id.');

	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');
	const names = Object.keys(fields);
	if (names.length === 0) return problem('malformed', 'No fields given.');
	if (names.length > MOST_AT_ONCE)
		return problem('malformed', `At most ${MOST_AT_ONCE} fields at once.`);

	const row: Record<string, string | number | boolean | null> = {};
	const errors: Record<string, string> = {};
	for (const name of names) {
		const raw = fields[name];
		if (raw !== null && raw !== undefined && typeof raw !== 'string' && typeof raw !== 'number') {
			errors[name] = 'Expected a value, not a structure.';
			continue;
		}
		const parsed = parseAgreementField(name, raw === null || raw === undefined ? '' : String(raw));
		if (parsed.ok) row[name] = parsed.value;
		else errors[name] = parsed.why;
	}
	if (Object.keys(errors).length > 0) return refuse(errors);

	const agreement = await db
		.selectFrom('agreement')
		.select(['entity_id', 'site_id', 'starts_on', 'ends_on', 'sale_kind_id', 'taxed_at_site_id'])
		.where('id', '=', params.id)
		.executeTakeFirst();
	if (!agreement) return problem('notFound', 'No agreement with that id.');

	// Said in words before the schema says it in a constraint name.
	const starts = 'starts_on' in row ? String(row.starts_on) : agreement.starts_on;
	const ends = 'ends_on' in row ? (row.ends_on as string | null) : agreement.ends_on;
	if (ends !== null && ends < starts)
		return refuse({
			['ends_on' in row ? 'ends_on' : 'starts_on']: 'It cannot end before it starts.'
		});
	if (row.contact_id) {
		const theirs = await db
			.selectFrom('entity_contact')
			.select('contact_id as id')
			.where('entity_id', '=', agreement.entity_id)
			.where('contact_id', '=', String(row.contact_id))
			.executeTakeFirst();
		if (!theirs) return refuse({ contact_id: 'Not one of this client’s contacts.' });
	}
	const today = businessToday();
	if ('sale_kind_id' in row || 'taxed_at_site_id' in row) {
		const sale = {
			site_id: agreement.site_id,
			sale_kind_id: String(row.sale_kind_id ?? agreement.sale_kind_id),
			taxed_at_site_id:
				'taxed_at_site_id' in row
					? (row.taxed_at_site_id as string | null)
					: agreement.taxed_at_site_id
		};
		const changedKind = 'sale_kind_id' in row && row.sale_kind_id !== agreement.sale_kind_id;
		const refusedHow = await refusedSale(db, sale, today, changedKind);
		if (Object.keys(refusedHow).length > 0) return refuse(refusedHow);
	}

	try {
		const by = locals.user!.id;
		const places = await moneyPlaces();
		await asUser(by, async (tx) => {
			const went = await refusedByWhatWent(tx, params.id, row, starts, ends);
			if (went) throw new Refusal(went);
			await tx
				.updateTable('agreement')
				.set(row as Updateable<Agreement>)
				.where('id', '=', params.id)
				.execute();
			await reckonCharges(tx, params.id, { by, today, places, again: true });
			// What its periods cover, and so what the client's work bills (#lib/server/work).
			await placeWorkOfAgreement(tx, params.id, today);
		});
	} catch (e) {
		if (e instanceof Refusal) return refuse(e.errors);
		if (pgError(e).constraint === 'agreement_taxed_at_site_is_the_clients')
			return refuse({ taxed_at_site_id: 'A site that is not this client’s.' });
		// Moved onto the day another of the client's agreements, for the same
		// place, starts, while both cover a service: named, as covering one is.
		if (isTie(e)) {
			const tie = await tiedWith(params.id, starts);
			return refuse({
				starts_on: tie
					? `This client’s other agreement for ${placeOf(tie)} starts that day and covers ${tie.service} too. Start this one on another day, or stop covering ${tie.service} on one of them.`
					: 'Another of this client’s agreements, for the same place, starts that day and covers a service this one does.'
			});
		}
		const refused = refuseIfTheDatabaseSaidSo(e, names, 'agreement');
		if (refused) return refused;
		throw e;
	}
	return Response.json({ saved: row });
};

/**
 * Removes an agreement made by mistake: one none of whose charges has gone
 * out. Its charges go with it, off the drafts they are on. One with a charge
 * gone out is refused, and the answer says to end it instead: what it charged
 * stays charged under it.
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No agreement with that id.');
	try {
		const gone = await asUser(locals.user!.id, async (tx) => {
			const held = await tx
				.selectFrom('agreement')
				.select('id')
				.where('id', '=', params.id)
				.forUpdate()
				.executeTakeFirst();
			if (!held) return 'none';
			const charges = await chargesOf(tx, params.id);
			const went = charges.find((r) => r.line?.sent);
			if (went) return went;
			const lines = charges.flatMap((r) => (r.line ? [r.line.id] : []));
			if (lines.length) await tx.deleteFrom('invoice_line').where('id', 'in', lines).execute();
			const client = await tx
				.selectFrom('agreement')
				.select('entity_id')
				.where('id', '=', params.id)
				.executeTakeFirstOrThrow();
			await tx.deleteFrom('agreement_period').where('agreement_id', '=', params.id).execute();
			await tx.deleteFrom('agreement').where('id', '=', params.id).execute();
			// What it covered bills now (#lib/server/work).
			await placeWork(tx, [client.entity_id], businessToday());
			return 'removed';
		});
		if (gone === 'none') return problem('notFound', 'No agreement with that id.');
		if (gone !== 'removed')
			return problem(
				'notAsThingsStand',
				`Its charge for ${span(gone.periodStart, gone.periodEnd)} went out on ${gone.invoice!.number}. End it instead: what it charged stays charged under it.`
			);
	} catch (e) {
		if (stillReferenced(e))
			return problem(
				'notAsThingsStand',
				'Something still names this agreement. End it instead: what it charged stays charged under it.'
			);
		throw e;
	}
	return Response.json({ removed: params.id });
};
