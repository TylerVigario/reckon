import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const LA = 'America/Los_Angeles';
/** 08:10:23 on 3 November 2026 in Los Angeles, and some minutes after. */
const T0 = Date.UTC(2026, 10, 3, 16, 10, 23);
const min = (n: number) => T0 + n * 60_000;

const harbor = {
	key: 'k1',
	name: 'Harbor Light Dental · Woodland office',
	siteId: 'site-woodland',
	address: null,
	visits: [{ entityId: 'harbor', siteId: 'site-woodland', askedThere: false }]
};
const valley = {
	key: 'k2',
	name: 'Valley Oak Veterinary · Clinic',
	siteId: 'site-clinic',
	address: null,
	visits: [{ entityId: 'valley', siteId: 'site-clinic', askedThere: false }]
};

describe('a trip being driven', () => {
	let kept: Map<string, string>;
	let d: typeof import('./driving.ts');
	let owner: typeof import('../owner.ts');

	beforeEach(async () => {
		kept = new Map();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => kept.get(k) ?? null,
			setItem: (k: string, v: string) => void kept.set(k, v),
			removeItem: (k: string) => void kept.delete(k)
		});
		vi.resetModules();
		d = await import('./driving.ts');
		owner = await import('../owner.ts');
		owner.setOwner('avery');
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const setOff = (stops = [harbor]) =>
		d.leave(
			{
				zone: LA,
				driver: 'avery',
				riders: ['sam'],
				vehicleId: 'tacoma',
				startAddress: null,
				stops
			},
			T0
		);

	it('leaves now, and is kept on the phone', () => {
		setOff();
		expect(d.driving()).toMatchObject({ left: T0, owner: 'avery', stops: [{ key: 'k1' }] });
		expect(JSON.parse(kept.get('reckon.driving')!)).toHaveLength(1);
	});

	it('is one at a time for each person', () => {
		setOff();
		expect(() => setOff()).toThrow(/already being driven/);
	});

	it('is its starter’s: nobody else signed in here sees or taps it', () => {
		setOff();
		owner.setOwner('sam');
		expect(d.driving()).toBeNull();
		expect(d.tap(min(30))).toBeNull();
		owner.setOwner('avery');
		expect(d.driving()?.stops[0].arrived).toBeUndefined();
	});

	it('taps the next thing each time: reached the stop, left it, then got back', () => {
		setOff();
		expect(d.nextOf(d.driving()!)).toEqual({ what: 'arrive', stop: 0 });
		expect(d.doingOf(d.driving()!)).toBe('On the way to Harbor Light Dental · Woodland office');
		d.tap(min(32));
		expect(d.nextOf(d.driving()!)).toEqual({ what: 'depart', stop: 0 });
		expect(d.doingOf(d.driving()!)).toBe('At Harbor Light Dental · Woodland office');
		d.tap(min(140));
		expect(d.nextOf(d.driving()!)).toEqual({ what: 'back' });
		expect(d.doingOf(d.driving()!)).toBe('Left Harbor Light Dental · Woodland office');
		d.tap(min(175));
		expect(d.nextOf(d.driving()!)).toEqual({ what: 'done' });
		expect(d.doingOf(d.driving()!)).toBe('Back, not saved yet');
		expect(d.momentsOf(d.driving()!)).toEqual([T0, min(32), min(140), min(175)]);
		expect(d.tap(min(200))).toBeNull();
	});

	it('takes a stop named on the way, after the ones it was going to', () => {
		setOff();
		d.tap(min(32));
		d.addStop(valley);
		d.tap(min(140));
		expect(d.nextOf(d.driving()!)).toEqual({ what: 'arrive', stop: 1 });
	});

	it('takes off a stop not reached, and keeps one that was', () => {
		setOff([harbor, valley]);
		d.tap(min(32));
		expect(d.takeOff('k1')).toBeNull();
		expect(d.takeOff('k2')?.stops.map((s) => s.key)).toEqual(['k1']);
	});

	it('never puts a tap before the one before it, though the clock goes back', () => {
		setOff();
		d.tap(T0 - 60_000);
		expect(d.driving()?.stops[0].arrived).toBe(T0);
	});

	it('moves a time tapped late to when it happened, between the times either side', () => {
		setOff();
		d.tap(min(45));
		d.tap(min(140));
		// Reached at 08:42, remembered at 08:55.
		expect(d.moveTo(1, '08:42', min(150))?.stops[0].arrived).toBe(Date.UTC(2026, 10, 3, 16, 42));
		// Before it left, or after it left the stop, is no time to have got there.
		expect(d.moveTo(1, '08:05', min(150))).toBeNull();
		expect(d.moveTo(1, '10:40', min(150))).toBeNull();
		// A time never tapped is not moved.
		expect(d.moveTo(3, '11:00', min(150))).toBeNull();
	});

	it('ends at the base, or wherever it is said to', () => {
		setOff();
		expect(d.driving()?.endAddress).toBeNull();
		expect(d.endAt('Home Depot, Woodland')?.endAddress).toBe('Home Depot, Woodland');
	});

	it('is the trip form’s trip once it is back, each time as the clock read it, to the second', () => {
		setOff();
		d.tap(min(32));
		d.tap(min(140));
		d.tap(min(175));
		const draft = d.toDraft(d.driving()!);
		expect(draft).toMatchObject({
			clientUuid: d.driving()!.id,
			day: '2026-11-03',
			driver: 'avery',
			riders: ['sam'],
			vehicleId: 'tacoma',
			startAddress: null,
			endAddress: null,
			left: '08:10:23',
			back: '11:05:23',
			zone: LA,
			stops: [{ key: 'k1', arrived: '08:42:23', departed: '10:30:23' }]
		});
		expect(draft.stops[0]).not.toHaveProperty('name');
	});

	it('is dated the day it left, past midnight too', () => {
		d.leave(
			{
				zone: LA,
				driver: 'avery',
				riders: [],
				vehicleId: null,
				startAddress: null,
				stops: []
			},
			Date.UTC(2026, 10, 4, 7, 50)
		);
		d.tap(Date.UTC(2026, 10, 4, 8, 20));
		expect(d.toDraft(d.driving()!)).toMatchObject({
			day: '2026-11-03',
			left: '23:50',
			back: '00:20'
		});
	});

	it('is let go once its trip is saved, and only then', () => {
		setOff();
		const id = d.driving()!.id;
		owner.setOwner('sam');
		d.finish(id);
		owner.setOwner('avery');
		expect(d.driving()?.id).toBe(id);
		d.finish(id);
		expect(d.driving()).toBeNull();
	});

	it('passes over what cannot be read as a trip', () => {
		kept.set('reckon.driving', JSON.stringify([{ id: 'x', owner: 'avery' }, 'nonsense']));
		expect(d.driving()).toBeNull();
	});
});
