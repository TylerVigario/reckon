import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SITE_PAGES, parseSiteField } from './site-fields.ts';

describe('the pages that sit where a site slug does', () => {
	// Every folder of src/routes/clients/[id]/sites that is not [site] is a
	// page a slug would land on: a new one that is not listed would let a site
	// be made that nobody could open.
	it('are every folder of a client’s sites but the site', () => {
		const folders = readdirSync(new URL('../routes/clients/[id]/sites', import.meta.url), {
			withFileTypes: true
		})
			.filter((d) => d.isDirectory() && !d.name.startsWith('['))
			.map((d) => d.name)
			.sort();
		expect([...SITE_PAGES].sort()).toEqual(folders);
	});

	it('are refused as a slug, by name and once made into one', () => {
		expect(parseSiteField('slug', 'new')).toMatchObject({ ok: false });
		expect(parseSiteField('slug', ' New ')).toMatchObject({ ok: false });
		expect(parseSiteField('slug', 'new-2')).toEqual({ ok: true, value: 'new-2' });
		expect(parseSiteField('slug', 'New office')).toEqual({ ok: true, value: 'new-office' });
	});
});
