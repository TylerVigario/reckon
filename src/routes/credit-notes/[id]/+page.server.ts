import { error } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import { UUID } from '#lib/field-rules.ts';
import { creditNoteLink } from '#lib/client-link.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { creditNote } from '#lib/server/credit-notes.ts';
import type { PageServerLoad } from './$types';

/**
 * One credit note, as it was issued (#lib/server/credit-notes): the invoice
 * it corrects, what it gave back of each line, where its credit went, why,
 * and who issued it; or that it was voided, by whom and why. Its link, to
 * share again.
 */
export const load: PageServerLoad = async ({ params, url }) => {
	if (!UUID.test(params.id)) error(404, 'no such credit note');
	const found = await creditNote(db, { id: params.id }, await moneyPlaces());
	if (!found) error(404, 'no such credit note');
	const { token, invoice_token: _, ...note } = found.note;
	return { ...found, note: { ...note, link: creditNoteLink(url.origin, token) } };
};
