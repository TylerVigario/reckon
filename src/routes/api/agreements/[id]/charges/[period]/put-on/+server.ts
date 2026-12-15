import { asUser, db } from '#lib/server/db/index.ts';
import { putOn } from '#lib/server/charges.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { problem } from '#lib/server/problem.ts';
import { refuse } from '#lib/server/field-errors.ts';
import type { RequestHandler } from './$types';

/**
 * Puts a period's charge on a draft by hand: one taken off a draft, waiting on
 * Unbilled, or one given, charged again as the terms say (#lib/server/charges).
 * On the draft named, `{ invoice_id }`, which must be the client's; or, naming
 * none, on their oldest, or one reckon starts.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	if (!UUID.test(params.id) || !UUID.test(params.period))
		return problem('notFound', 'No such period of this agreement.');
	const body = (await readBody(request)) ?? {};
	const named = body.invoice_id;
	if (named !== undefined && named !== null && (typeof named !== 'string' || !UUID.test(named)))
		return refuse({ invoice_id: 'A draft, or none for the oldest.' });
	const of = await db
		.selectFrom('agreement_period')
		.select('agreement_id')
		.where('id', '=', params.period)
		.executeTakeFirst();
	if (of?.agreement_id !== params.id)
		return problem('notFound', 'No such period of this agreement.');
	const today = businessToday();
	const places = await moneyPlaces();
	const done = await asUser(locals.user!.id, (tx) =>
		putOn(tx, params.period, { today, places, invoiceId: named ?? null })
	);
	if (done === null) return problem('notFound', 'No such period of this agreement.');
	if (!done.ok) return problem('notAsThingsStand', done.why);
	return Response.json({ invoice: done.invoice });
};
