import { afterEach, describe, expect, it, vi } from 'vitest';
import { log } from './log.ts';

vi.mock('$app/env/private', () => ({
	GOOGLE_MAPS_API_KEY: 'test-key',
	GOOGLE_MAPS_API_KEY_FILE: undefined
}));

const { roundTrip, routeOf } = await import('./routes.ts');

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const place = (n: number) => ({ address: `${n} Main St, Woodland, CA 95695` });
/** Google, answering each request with a leg of `metres` between every pair of its places. */
const google = (metres = 1609.344 * 21.5) => {
	const asked: { body: Record<string, unknown>; headers: Record<string, string> }[] = [];
	vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
		const body = JSON.parse(init.body as string) as { intermediates: unknown[] };
		asked.push({ body, headers: init.headers as Record<string, string> });
		const legs = Array.from({ length: body.intermediates.length + 1 }, () => ({
			distanceMeters: metres,
			duration: '1250s'
		}));
		return Promise.resolve(Response.json({ routes: [{ legs }] }));
	});
	return asked;
};

describe("a trip's miles by Google's route", () => {
	it("asks once for the whole trip, without traffic, for each leg's distance and time", async () => {
		const asked = google();
		const points = [{ placeId: 'base' }, place(1), place(2), { placeId: 'base' }];
		expect(await routeOf(points)).toEqual({
			miles: ['21.5', '21.5', '21.5'],
			minutes: [21, 21, 21]
		});
		expect(asked).toHaveLength(1);
		expect(asked[0].body).toEqual({
			origin: { placeId: 'base' },
			destination: { placeId: 'base' },
			intermediates: [place(1), place(2)],
			travelMode: 'DRIVE'
		});
		expect(asked[0].headers['X-Goog-FieldMask']).toBe(
			'routes.legs.distanceMeters,routes.legs.duration'
		);
	});

	it('asks a long trip in pieces of ten places between, each at the cheaper tier', async () => {
		const asked = google();
		const points = Array.from({ length: 15 }, (_, n) => place(n + 100));
		expect((await routeOf(points))?.miles).toHaveLength(14);
		expect(asked.map((a) => (a.body.intermediates as unknown[]).length)).toEqual([10, 2]);
		// The second piece starts where the first ended.
		expect(asked[1].body.origin).toEqual(asked[0].body.destination);
	});

	it('does not ask again for places it has just been asked about', async () => {
		const points = [place(200), place(201)];
		google();
		await routeOf(points);
		const again = google();
		expect((await routeOf(points))?.miles).toEqual(['21.5']);
		expect(again).toHaveLength(0);
	});

	it('says nothing rather than guess when Google refuses, and logs why', async () => {
		vi.stubGlobal('fetch', () =>
			Promise.resolve(new Response('Routes API has not been used in project', { status: 403 }))
		);
		const logged = vi.spyOn(log, 'error').mockImplementation(() => {});
		expect(await routeOf([place(300), place(301)])).toBeNull();
		expect(JSON.stringify(logged.mock.calls)).toContain('Routes API has not been used');
	});

	it('says nothing when the answer has the wrong number of legs', async () => {
		vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ routes: [{ legs: [] }] })));
		expect(await routeOf([place(400), place(401)])).toBeNull();
	});

	it('puts a time limit on the question', async () => {
		let signal: unknown;
		vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
			signal = init.signal;
			return Promise.resolve(Response.json({ routes: [{ legs: [{ distanceMeters: 1000 }] }] }));
		});
		// No duration in the answer is no time, and the miles stand.
		expect(await routeOf([place(500), place(501)])).toEqual({ miles: ['0.6'], minutes: [null] });
		expect(signal).toBeInstanceOf(AbortSignal);
	});
});

describe("a site's drive, there and back", () => {
	/** Google, answering with the way there and the way back. */
	const google2 = (there: { m: number; d?: string }, back: { m: number; d?: string }) => {
		const asked: { body: Record<string, unknown>; headers: Record<string, string> }[] = [];
		vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
			asked.push({
				body: JSON.parse(init.body as string) as Record<string, unknown>,
				headers: init.headers as Record<string, string>
			});
			const legs = [
				{ distanceMeters: there.m, duration: there.d },
				{ distanceMeters: back.m, duration: back.d }
			];
			return Promise.resolve(Response.json({ routes: [{ legs }] }));
		});
		return asked;
	};

	it('is one request from the business, by the site, and back, with the time asked for', async () => {
		const asked = google2({ m: 66098, d: '2495s' }, { m: 66184, d: '2532s' });
		expect(await roundTrip({ placeId: 'base' }, place(600))).toEqual({
			miles: '82.2',
			minutes: 42
		});
		expect(asked).toHaveLength(1);
		expect(asked[0].body).toEqual({
			origin: { placeId: 'base' },
			destination: { placeId: 'base' },
			intermediates: [place(600)],
			travelMode: 'DRIVE'
		});
		expect(asked[0].headers['X-Goog-FieldMask']).toBe(
			'routes.legs.distanceMeters,routes.legs.duration'
		);
	});

	it('counts both ways for the miles, and the way there for the time', async () => {
		google2({ m: 1609.344 * 10, d: '600s' }, { m: 1609.344 * 12, d: '900s' });
		expect(await roundTrip({ placeId: 'base' }, place(700))).toEqual({
			miles: '22.0',
			minutes: 10
		});
	});

	it('says nothing rather than guess the time when Google gives none', async () => {
		google2({ m: 1000 }, { m: 1000 });
		expect(await roundTrip({ placeId: 'base' }, place(800))).toBeNull();
	});

	it('says nothing when Google refuses', async () => {
		vi.spyOn(log, 'error').mockImplementation(() => {});
		vi.stubGlobal('fetch', () => Promise.resolve(new Response('denied', { status: 403 })));
		expect(await roundTrip({ placeId: 'base' }, place(850))).toBeNull();
	});

	it('does not ask again for a place it has just measured', async () => {
		google2({ m: 1000, d: '60s' }, { m: 1000, d: '60s' });
		await roundTrip({ placeId: 'base' }, place(900));
		const again = google2({ m: 9999, d: '999s' }, { m: 9999, d: '999s' });
		expect(await roundTrip({ placeId: 'base' }, place(900))).toEqual({ miles: '1.2', minutes: 1 });
		expect(again).toHaveLength(0);
	});
});
