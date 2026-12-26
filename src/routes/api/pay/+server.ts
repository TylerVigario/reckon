import { Decimal, sum } from '#lib/decimal.ts';
import { everyWord } from '#lib/every-word.ts';
import { isoDate, UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import type { PaidAs } from '#lib/server/db/database.ts';
import { asUser } from '#lib/server/db/index.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { pgError, refuse } from '#lib/server/field-errors.ts';
import { owed } from '#lib/server/pay.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

const AMOUNT = /^-?\d{1,9}(\.\d+)?$/;
const text = (v: unknown, cap: number) =>
	typeof v === 'string' && v.trim() && v.trim().length <= cap ? v.trim() : null;
const ids = (v: unknown) =>
	Array.isArray(v) && v.length <= 1000 && v.every((x) => typeof x === 'string' && UUID.test(x))
		? (v as string[])
		: null;
/** What an item pays: the person's pay, as their role says it is, or a reimbursement. */
const PAID_AS = everyWord<PaidAs>()(['guaranteed_payment', 'wages', 'fee', 'reimbursement']);

/**
 * Records a payment made to one person: the day, how, a note, the work it
 * covers -- entries, trips' miles and trips' drive time from what they are
 * owed -- and, if there is one,
 * a correction to an earlier payment of theirs, to one of the things it paid:
 * its guaranteed payments, say, or its reimbursement. Every figure, and what
 * each item pays, is worked out here
 * (#lib/server/pay), not taken from the page, and kept as it was: a later role
 * or rule moves only what is still owed. A payment sent twice with one id is
 * one payment.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readBody(request);
	if (!body) return problem('malformed', 'Expected a payment.');
	const errors: Record<string, string> = {};
	const no = (field: string, why: string) => ((errors[field] ??= why), null);

	const clientUuid =
		typeof body.client_uuid === 'string' && UUID.test(body.client_uuid)
			? body.client_uuid
			: no('client_uuid', 'Expected the id it was made with.');
	const userId =
		typeof body.user_id === 'string' && UUID.test(body.user_id)
			? body.user_id
			: no('user_id', 'Who was paid.');
	const today = businessToday();
	const paidOn =
		typeof body.paid_on === 'string' && isoDate(body.paid_on).ok && body.paid_on <= today
			? body.paid_on
			: no('paid_on', 'The day it was paid. It cannot be in the future.');
	const how = text(body.how, 40) ?? no('how', 'How it was paid.');
	const note =
		body.note === null || body.note === undefined || body.note === ''
			? null
			: (text(body.note, 500) ?? no('note', 'At most 500 characters.'));
	const entries = ids(body.entries ?? []) ?? no('entries', 'The entries it covers, by their ids.');
	const trips = ids(body.trips ?? []) ?? no('trips', 'The trips it covers, by their ids.');
	// A trip's time, paid to someone in it, apart from its miles to the vehicle.
	const drives =
		ids(body.drives ?? []) ?? no('drives', 'The trips whose drive time it covers, by their ids.');

	const places = await moneyPlaces();
	const c = body.correction as Record<string, unknown> | null | undefined;
	let correction: {
		paymentId: string;
		amount: Decimal;
		why: string;
		paidAs: PaidAs;
	} | null = null;
	if (c && typeof c === 'object') {
		const paymentId =
			typeof c.payment_id === 'string' && UUID.test(c.payment_id)
				? c.payment_id
				: no('correction', 'Which payment it corrects.');
		const raw = typeof c.amount === 'string' ? c.amount.trim() : '';
		const amount =
			AMOUNT.test(raw) && !Decimal.from(raw).isZero() && Decimal.from(raw).round(places).eq(raw)
				? Decimal.from(raw)
				: no('correction', `An amount, plus or minus, to at most ${places} places.`);
		const why = text(c.why, 200) ?? no('correction', 'Why it is corrected.');
		const paidAs =
			typeof c.paid_as === 'string' && (PAID_AS as readonly string[]).includes(c.paid_as)
				? (c.paid_as as PaidAs)
				: no('correction', 'Which part of that payment it corrects.');
		if (paymentId && amount && why && paidAs) correction = { paymentId, amount, why, paidAs };
	}
	if (Object.keys(errors).length) return refuse(errors);
	if (!entries!.length && !trips!.length && !drives!.length && !correction)
		return refuse({ entries: 'Tick what it covers, or add a correction.' });

	// What this person is owed now, item by item: what the payment may cover.
	const theirs = (await owed([userId!])).get(userId!) ?? [];
	const asked = [
		...entries!.map((id) => ({ kind: 'time' as const, id })),
		...trips!.map((id) => ({ kind: 'trip' as const, id })),
		...drives!.map((id) => ({ kind: 'drive' as const, id }))
	];
	const items = asked.map((a) => theirs.find((o) => o.kind === a.kind && o.id === a.id));
	if (items.some((i) => !i || i.amount === null || i.paidAs === null))
		return problem(
			'changedMeanwhile',
			'Something it covers is paid already, no rule pays it, or their role does not say what it is paid as. Open the page again.'
		);
	const total = sum(items.map((i) => i!.amount)).add(correction?.amount ?? Decimal.ZERO);
	if (total.lt(0))
		return refuse({
			correction:
				'This payment would come to less than nothing. Take the rest off the payment after it.'
		});

	try {
		const made = await asUser(locals.user!.id, async (tx) => {
			if (correction) {
				const earlier = await tx
					.selectFrom('person_payment')
					.select('paid_on')
					.where('id', '=', correction.paymentId)
					.where('user_id', '=', userId!)
					.executeTakeFirst();
				if (!earlier || earlier.paid_on > paidOn!) return 'not-theirs' as const;
				const part = await tx
					.selectFrom('person_payment_item')
					.select('id')
					.where('payment_id', '=', correction.paymentId)
					.where('paid_as', '=', correction.paidAs)
					.limit(1)
					.executeTakeFirst();
				if (!part) return 'no-such-part' as const;
			}
			const row = await tx
				.insertInto('person_payment')
				.values({
					user_id: userId!,
					paid_on: paidOn!,
					how: how!,
					note,
					client_uuid: clientUuid!,
					created_by: locals.user!.id
				})
				.onConflict((oc) => oc.columns(['created_by', 'client_uuid']).doNothing())
				.returning('id')
				.executeTakeFirst();
			// A repeat is the payment already there, answered as if just written.
			if (!row) {
				const was = await tx
					.selectFrom('person_payment')
					.select('id')
					.where('client_uuid', '=', clientUuid!)
					.where('created_by', '=', locals.user!.id)
					.executeTakeFirstOrThrow();
				return { id: was.id, repeat: true };
			}
			const rows = [
				...items.map((i) => ({
					payment_id: row.id,
					user_id: userId!,
					time_entry_id: i!.kind === 'time' ? i!.id : null,
					trip_id: i!.kind === 'trip' ? i!.id : null,
					drive_trip_id: i!.kind === 'drive' ? i!.id : null,
					amount: i!.amount!,
					said: i!.said,
					paid_as: i!.paidAs!
				})),
				...(correction
					? [
							{
								payment_id: row.id,
								user_id: userId!,
								corrects_payment_id: correction.paymentId,
								amount: correction.amount.toString(),
								said: correction.why,
								paid_as: correction.paidAs
							}
						]
					: [])
			];
			await tx.insertInto('person_payment_item').values(rows).execute();
			return { id: row.id, repeat: false };
		});
		if (made === 'not-theirs')
			return refuse({ correction: "That is not one of this person's earlier payments." });
		if (made === 'no-such-part')
			return refuse({ correction: 'That payment paid nothing of that kind to correct.' });
		return Response.json({ id: made.id }, { status: made.repeat ? 200 : 201 });
	} catch (err) {
		// A trip's vehicle put right meanwhile: its miles pay somebody else.
		if (pgError(err).constraint === 'a_trips_miles_pay_its_owner')
			return problem(
				'changedMeanwhile',
				'A trip it covers was driven in another vehicle, somebody said just now. Open the page again.'
			);
		// Two people recording the same work at once: the second finds it paid.
		if (pgError(err).code === '23505')
			return problem(
				'changedMeanwhile',
				'Something it covers was paid just now. Open the page again.'
			);
		throw err;
	}
};
