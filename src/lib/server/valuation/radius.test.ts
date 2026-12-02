import { describe, expect, it } from 'vitest';
import { freedBy, freeing, radiusOn, type Radius } from './radius.ts';

// Free within 15 miles from March, 10 from July, none from October.
const RADII: Radius[] = [
	{ effectiveFrom: '2026-07-01', miles: '10.0' },
	{ effectiveFrom: '2026-03-01', miles: '15.0' },
	{ effectiveFrom: '2026-10-01', miles: null }
];

describe('the free radius in force', () => {
	it('is the latest started by the day', () => {
		expect(radiusOn(RADII, '2026-03-01')).toBe('15.0');
		expect(radiusOn(RADII, '2026-06-30')).toBe('15.0');
		expect(radiusOn(RADII, '2026-07-01')).toBe('10.0');
	});
	it('is none before the first, and none from a day that says so', () => {
		expect(radiusOn(RADII, '2026-02-28')).toBeNull();
		expect(radiusOn(RADII, '2026-10-01')).toBeNull();
		expect(radiusOn([], '2026-05-01')).toBeNull();
	});
});

describe('travel to a site', () => {
	it('is free when half its round trip is within the radius on the day', () => {
		// The clinic: 28 miles there and back, 14 one way.
		expect(freedBy(RADII, '2026-05-01', '28.0')).toBe('15.0');
		expect(freedBy(RADII, '2026-08-01', '28.0')).toBeNull();
	});
	it('is free at the radius itself, and bills a tenth beyond it', () => {
		expect(freedBy(RADII, '2026-05-01', '30.0')).toBe('15.0');
		expect(freedBy(RADII, '2026-05-01', '30.1')).toBeNull();
	});
	it('bills where its drive is not known, or there is no radius', () => {
		expect(freedBy(RADII, '2026-05-01', null)).toBeNull();
		expect(freedBy(RADII, '2026-11-01', '2.0')).toBeNull();
	});
});

describe('a leg', () => {
	const free = freeing(
		RADII,
		new Map([
			['clinic', '28.0'],
			['woodland', '42.0']
		])
	);
	it('is free for a client whose site is inside, and bills for one beyond', () => {
		expect(free({ entityId: 'valley-oak', siteId: 'clinic' }, '2026-05-01')).toBe('15.0');
		expect(free({ entityId: 'harbor-light', siteId: 'woodland' }, '2026-05-01')).toBeNull();
	});
	it('bills for an address that is no site, and a leg nobody caused is nobody’s', () => {
		expect(free({ entityId: 'valley-oak', siteId: null }, '2026-05-01')).toBeNull();
		expect(free({ entityId: null, siteId: 'clinic' }, '2026-05-01')).toBeNull();
	});
});
