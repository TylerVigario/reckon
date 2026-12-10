import { db } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

/** Adding a client: the house's own terms, which a client with none follows. */
export const load: PageServerLoad = async () => {
	const house = await db.selectFrom('operator').select('default_terms_days').executeTakeFirst();
	return { defaultTerms: house?.default_terms_days ?? null };
};
