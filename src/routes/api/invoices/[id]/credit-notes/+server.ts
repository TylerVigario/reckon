import { UUID } from '#lib/field-rules.ts';
import { readBody } from '#lib/json.ts';
import { creditNoteLink } from '#lib/client-link.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { issueCreditNote } from '#lib/server/credit-notes.ts';
import { refuse } from '#lib/server/field-errors.ts';
import { problem } from '#lib/server/problem.ts';
import type { RequestHandler } from './$types';

/**
 * Issues a credit note against a sent invoice (#lib/server/credit-notes):
 * { client_uuid, reason, lines: [{ invoice_line_id, amount }] }, each amount
 * what it gives back of that line's price, the tax on it worked out here. It
 * answers with the credit note and its link, which opens it for the client.
 * One sent twice with the id it was made with is the one already there,
 * answered 200 rather than 201.
 */
export const POST: RequestHandler = async ({ params, request, locals, url }) => {
	if (!UUID.test(params.id)) return problem('notFound', 'No invoice with that id.');
	const body = await readBody(request);
	if (!body) return problem('malformed', 'Expected { client_uuid, reason, lines }.');
	const clientUuid =
		typeof body.client_uuid === 'string' && UUID.test(body.client_uuid) ? body.client_uuid : null;
	if (!clientUuid) return refuse({ client_uuid: 'Expected the id it was made with.' });

	const made = await issueCreditNote(
		locals.user!.id,
		params.id,
		clientUuid,
		body,
		await moneyPlaces()
	);
	if (made === 'notFound')
		return problem('notFound', 'No sent invoice with that id: a credit note corrects one.');
	if ('errors' in made) return refuse(made.errors);
	return Response.json(
		{ id: made.id, link: creditNoteLink(url.origin, made.token) },
		{ status: made.repeat ? 200 : 201 }
	);
};
