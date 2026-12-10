import { asUser } from '#lib/server/db/index.ts';
import { insertNamed } from '#lib/server/slugs.ts';
import { refuse, refuseIfTheDatabaseSaidSo } from '#lib/server/field-errors.ts';
import { CLIENT_PAGES, NEW_CLIENT_FIELDS, parseClientField } from '#lib/client-fields.ts';
import { parseAll } from '#lib/field-rules.ts';
import type { RequestHandler } from './$types';
import { problem } from '#lib/server/problem.ts';
import { readFields } from '#lib/json.ts';

/**
 * Adds a client.
 *
 * POST, not PATCH: this makes a thing that did not exist, and every field it
 * needs arrives at once (#lib/client-fields NEW_CLIENT_FIELDS). A client needs
 * only its name. Its terms and how it pays may come with it, or later from its
 * Details, as everything else about it does: its sites, its contacts, where it
 * is exempt.
 *
 * Its slug is made from its name, `-2` after one that reads the same, and is
 * never a page that sits where a slug does (/clients/new). One given is taken
 * as it is, and refused where another client has it.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const fields = await readFields(request);
	if (!fields) return problem('malformed', 'Expected { fields: { name: value } }.');

	// Every field a new client takes, sent or not: a missing name has to answer
	// "a client needs a name", not fail later as a NOT NULL nobody can read.
	const { values, errors } = parseAll(NEW_CLIENT_FIELDS, fields);
	const slug = fields.slug;
	const given =
		slug === undefined || slug === null
			? null
			: typeof slug === 'string'
				? parseClientField('slug', slug)
				: ({ ok: false, why: 'Expected a value, not a structure.' } as const);
	if (given && !given.ok) errors.slug = given.why;
	for (const name of Object.keys(fields))
		if (!Object.hasOwn(NEW_CLIENT_FIELDS, name) && name !== 'slug')
			errors[name] = 'Not something a client is added with.';
	if (Object.keys(errors).length > 0) return refuse(errors);

	try {
		const client = await asUser(locals.user!.id, (tx) =>
			insertNamed(
				{
					given: given?.ok ? String(given.value) : null,
					from: String(values.name),
					fallback: 'client',
					pages: CLIENT_PAGES
				},
				(slug, madeHere) =>
					tx
						.insertInto('entity')
						.values({
							slug,
							name: String(values.name),
							terms_days: values.terms_days === null ? null : Number(values.terms_days),
							payment_method: values.payment_method === null ? null : String(values.payment_method)
						})
						.$if(madeHere, (qb) =>
							qb.onConflict((oc) => oc.constraint('entity_slug_key').doNothing())
						)
						.returning(['id', 'slug'])
						.executeTakeFirst()
			)
		);
		return Response.json({ id: client.id, slug: client.slug }, { status: 201 });
	} catch (e) {
		const refused = refuseIfTheDatabaseSaidSo(
			e,
			[...Object.keys(values), ...(given ? ['slug'] : [])],
			'entity'
		);
		if (refused) return refused;
		throw e;
	}
};
