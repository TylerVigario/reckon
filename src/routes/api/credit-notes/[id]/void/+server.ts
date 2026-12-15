import { UUID, parseAll } from '#lib/field-rules.ts';
import { VOID_FIELDS } from '#lib/credit-note-fields.ts';
import { readBody } from '#lib/json.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { voidCreditNote } from '#lib/server/credit-notes.ts';
import { refuse } from '#lib/server/field-errors.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Voids a credit note issued by mistake (#lib/server/credit-notes): { reason }.
 * It keeps its number and says it was voided, by whom and why; where its
 * credit was placed is owed again, less what else the client has of credit.
 * One already voided answers as it stands.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No credit note with that id.');
	const body = await readBody(request);
	if (!body) return problem('malformed', 'Expected { reason }.');
	const { values, errors } = parseAll(VOID_FIELDS, body);
	if (Object.keys(errors).length) return refuse(errors);
	const done = await voidCreditNote(
		locals.user!.id,
		params.id,
		String(values.reason),
		await moneyPlaces()
	);
	if (done === 'notFound') return problem('notFound', 'No credit note with that id.');
	if (done === 'void') return problem('notAsThingsStand', 'It was voided already.');
	return new Response(null, { status: 204 });
};
