import { error } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import { creditNote } from '#lib/server/credit-notes.ts';
import type { PageServerLoad } from './$types';

/**
 * THE CLIENT'S PAGE FOR A CREDIT NOTE (#lib/client-link): one credit note,
 * opened by its link without signing in. It shows the invoice it corrects --
 * by its own link -- what it gives back of each line, why, and where what it
 * gives back went: off what that invoice owes, and the rest the client's
 * credit. Who it is to and from are as it was issued; the logo is the
 * business's now. One voided says so, and nothing else.
 *
 * A token that is not one answers as the invoice's page does, saying nothing
 * about which credit notes exist.
 */
export const load: PageServerLoad = async ({ params, setHeaders }) => {
	// Never kept by a shared cache, and never reused for somebody else.
	setHeaders({ 'cache-control': 'private, no-store' });
	const gone: () => never = () => error(404, 'There is no credit note at this link.');
	if (!/^[A-Za-z0-9_-]{20,64}$/.test(params.token)) gone();
	const found = await creditNote(db, { token: params.token }, await moneyPlaces());
	if (!found) gone();
	const now = await db
		.selectFrom('operator')
		.select((eb) => eb('logo', 'is not', null).$castTo<boolean>().as('has_logo'))
		.limit(1)
		.executeTakeFirst();
	const n = found.note;
	const note = {
		number: n.number,
		to: n.to,
		issued_on: n.issued_on,
		reason: n.reason,
		invoice_number: n.invoice_number,
		invoice_issued_on: n.invoice_issued_on,
		invoice_token: n.invoice_token
	};
	const from = {
		name: n.from_name,
		address: n.from_address,
		phone: n.from_phone,
		email: n.from_email
	};
	const logo = now?.has_logo ?? false;
	if (n.voided_on) return { from, logo, note, voided: true as const };
	return {
		from,
		logo,
		note,
		voided: false as const,
		lines: found.lines.map(({ description, amount, tax }) => ({ description, amount, tax })),
		totals: found.totals,
		placed: found.placed.map(({ number, amount }) => ({ number, amount })),
		left: found.left
	};
};
