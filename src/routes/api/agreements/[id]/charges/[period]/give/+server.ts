import { asUser, db } from '#lib/server/db/index.ts';
import { give } from '#lib/server/charges.ts';
import { UUID } from '#lib/field-rules.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Gives a period of an agreement: covered, and charging nothing, on purpose
 * (#lib/server/charges). Its charge is taken off the draft it is on. One gone
 * out is refused: a credit note corrects it. One given already is what was
 * asked for.
 */
export const POST: RequestHandler = async ({ params, locals }) => {
	if (!UUID.test(params.id) || !UUID.test(params.period))
		return problem('notFound', 'No such period of this agreement.');
	const of = await db
		.selectFrom('agreement_period')
		.select('agreement_id')
		.where('id', '=', params.period)
		.executeTakeFirst();
	if (of?.agreement_id !== params.id)
		return problem('notFound', 'No such period of this agreement.');
	const done = await asUser(locals.user!.id, (tx) => give(tx, params.period));
	if (done === null) return problem('notFound', 'No such period of this agreement.');
	if (done === 'gone out')
		return problem(
			'notAsThingsStand',
			'Its charge has gone out. Give it back with a credit note on the invoice it went out on.'
		);
	return Response.json({ given: params.period });
};
