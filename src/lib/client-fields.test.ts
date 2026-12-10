import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLIENT_PAGES, NEW_CLIENT_FIELDS, parseClientField } from './client-fields.ts';
import { parseAll } from './field-rules.ts';

describe('the pages that sit where a client slug does', () => {
	// Every folder of src/routes/clients that is not [id] is a page a slug
	// would land on: a new one that is not listed would let a client be made
	// that nobody could open.
	it('are every folder of /clients but the client', () => {
		const folders = readdirSync(new URL('../routes/clients', import.meta.url), {
			withFileTypes: true
		})
			.filter((d) => d.isDirectory() && !d.name.startsWith('['))
			.map((d) => d.name)
			.sort();
		expect([...CLIENT_PAGES].sort()).toEqual(folders);
	});

	it('are refused as a slug, by name and once made into one', () => {
		expect(parseClientField('slug', 'new')).toMatchObject({ ok: false });
		expect(parseClientField('slug', ' Contacts ')).toMatchObject({ ok: false });
		expect(parseClientField('slug', 'new-2')).toEqual({ ok: true, value: 'new-2' });
	});
});

describe('a new client', () => {
	it('needs a name and nothing else', () => {
		expect(parseAll(NEW_CLIENT_FIELDS, {}).errors).toEqual({ name: 'A client needs a name.' });
		expect(parseAll(NEW_CLIENT_FIELDS, { name: 'Harbor Light Dental' })).toEqual({
			values: { name: 'Harbor Light Dental', terms_days: null, payment_method: null },
			errors: {}
		});
	});

	it('takes its terms and how it pays where they are known', () => {
		expect(
			parseAll(NEW_CLIENT_FIELDS, { name: 'Woodland', terms_days: '30', payment_method: 'card' })
				.values
		).toEqual({ name: 'Woodland', terms_days: 30, payment_method: 'card' });
		const { errors } = parseAll(NEW_CLIENT_FIELDS, {
			name: 'Woodland',
			terms_days: '-1',
			payment_method: 'iou'
		});
		expect(Object.keys(errors).sort()).toEqual(['payment_method', 'terms_days']);
	});
});
