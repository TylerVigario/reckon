import { todayIn } from '../format.ts';
import { currentOwner } from '../owner.ts';
import { lastAt, readingOf } from '../work-times.ts';
import type { StopDraft, StopPlace, TripDraft } from './draft.ts';

/**
 * A trip being driven, its times tapped as they happen.
 *
 * Kept on the phone as a running timer is (#lib/timers), and for the same
 * reasons: a trip leaves where there may be no reception, and a reload must not
 * end it. It is not a record. Nothing reaches the server while it is driven:
 * getting back opens the trip form filled in (#routes/trips/new ?finish=), and
 * saving it there puts it on the capture queue (#lib/queue) as any trip is,
 * and only then lets this go. Until then it stays, whatever happens, and
 * nothing here throws it away.
 *
 * Each is its starter's (#lib/owner): only they see it or tap it, whenever they
 * next sign in on this phone, and signing out ends none. One each: a person
 * drives one trip at a time.
 *
 * Its times are moments, to the millisecond, in the order they happened: when
 * it left, when it reached and left each stop, and when it got back. The trip
 * form reads them in the zone they were tapped in, to the second.
 */
const KEY = 'reckon.driving';

export type DrivingStop = StopPlace & {
	/** What it is called on a screen that has no list of sites: Today, Trips. */
	name: string;
	/** When it was reached and left, epoch ms; absent until tapped. */
	arrived?: number;
	departed?: number;
};

export type Driving = {
	/** Made here, and becomes the trip's client_uuid, so a save sent twice is one trip. */
	id: string;
	/** Who set it going (#lib/owner). */
	owner: string;
	/** The zone its times are read in: the driver's own, as a timer's are. */
	zone: string;
	driver: string;
	/** Everyone else in the vehicle. */
	riders: string[];
	vehicleId: string | null;
	/** Where it started and where it ends; null is the base. */
	startAddress: string | null;
	endAddress: string | null;
	/** When it left, epoch ms. */
	left: number;
	stops: DrivingStop[];
	/** When it got back, epoch ms; absent while it is still being driven. */
	back?: number;
};

const isVisit = (v: unknown) => {
	if (typeof v !== 'object' || v === null) return false;
	const x = v as Record<string, unknown>;
	return (
		typeof x.entityId === 'string' &&
		(x.siteId === null || typeof x.siteId === 'string') &&
		typeof x.askedThere === 'boolean'
	);
};
const isTime = (t: unknown) => t === undefined || typeof t === 'number';
const isStop = (s: unknown) => {
	if (typeof s !== 'object' || s === null) return false;
	const x = s as Record<string, unknown>;
	return (
		typeof x.key === 'string' &&
		typeof x.name === 'string' &&
		(x.siteId === null || typeof x.siteId === 'string') &&
		(x.address === null || typeof x.address === 'string') &&
		Array.isArray(x.visits) &&
		x.visits.every(isVisit) &&
		isTime(x.arrived) &&
		isTime(x.departed)
	);
};
const orNull = (v: unknown) => v === null || typeof v === 'string';

/** Every trip being driven on this phone, whoever's. */
function readAll(): Driving[] {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		if (!Array.isArray(v)) return [];
		// One that cannot be read as a trip could neither be tapped nor become
		// one: it would show as a drive that never ends.
		return v.filter((d): d is Driving => {
			if (typeof d !== 'object' || d === null) return false;
			const x = d as Record<string, unknown>;
			return (
				typeof x.id === 'string' &&
				typeof x.owner === 'string' &&
				typeof x.zone === 'string' &&
				typeof x.driver === 'string' &&
				Array.isArray(x.riders) &&
				x.riders.every((r) => typeof r === 'string') &&
				orNull(x.vehicleId) &&
				orNull(x.startAddress) &&
				orNull(x.endAddress) &&
				typeof x.left === 'number' &&
				Array.isArray(x.stops) &&
				x.stops.every(isStop) &&
				isTime(x.back)
			);
		});
	} catch {
		return [];
	}
}

function write(list: Driving[]) {
	try {
		localStorage.setItem(KEY, JSON.stringify(list));
	} catch {
		/* a blocked store must not take the trip down with it */
	}
}

/** The signed-in person's trip, as `change` leaves it, everyone else's as they are. */
function update(change: (d: Driving) => Driving | null): Driving | null {
	const id = currentOwner();
	const all = readAll();
	const mine = all.find((d) => d.owner === id);
	if (!id || !mine) return null;
	const next = change(mine);
	if (!next) return null;
	write(all.map((d) => (d === mine ? next : d)));
	return next;
}

/** The signed-in person's trip being driven, or null; null signed out. */
export function driving(): Driving | null {
	const id = currentOwner();
	return id ? (readAll().find((d) => d.owner === id) ?? null) : null;
}

/** Sets a trip going: it left now. */
export function leave(
	t: Pick<Driving, 'zone' | 'driver' | 'riders' | 'vehicleId' | 'startAddress' | 'stops'>,
	now = Date.now()
): Driving {
	const owner = currentOwner();
	if (!owner) throw new Error('Nobody is signed in on this phone to drive it.');
	if (driving()) throw new Error('A trip is already being driven on this phone.');
	const d: Driving = {
		...t,
		// Copies: what is on screen is a $state proxy.
		riders: [...t.riders],
		stops: t.stops.map((s) => ({ ...s, visits: s.visits.map((v) => ({ ...v })) })),
		id: crypto.randomUUID(),
		owner,
		endAddress: null,
		left: now
	};
	write([...readAll(), d]);
	return d;
}

/** Its moments in the order they happen: left, each stop reached and left, back. */
export function momentsOf(d: Driving): (number | undefined)[] {
	return [d.left, ...d.stops.flatMap((s) => [s.arrived, s.departed]), d.back];
}

/**
 * What the next tap records: reaching the first stop not yet reached, leaving
 * the one it is at, or -- with no stop ahead -- getting back. `done` once it
 * has.
 */
export type Next =
	| { what: 'arrive'; stop: number }
	| { what: 'depart'; stop: number }
	| { what: 'back' }
	| { what: 'done' };

export function nextOf(d: Driving): Next {
	if (d.back !== undefined) return { what: 'done' };
	const at = d.stops.findIndex((s) => s.arrived !== undefined && s.departed === undefined);
	if (at >= 0) return { what: 'depart', stop: at };
	const ahead = d.stops.findIndex((s) => s.arrived === undefined);
	return ahead >= 0 ? { what: 'arrive', stop: ahead } : { what: 'back' };
}

/** When the last tap was, epoch ms: what has been going on since. */
export const lastTap = (d: Driving) =>
	Math.max(...momentsOf(d).filter((t): t is number => t !== undefined));

/** What has been going on since the last tap, in words. */
export function doingOf(d: Driving): string {
	const next = nextOf(d);
	if (next.what === 'done') return 'Back, not saved yet';
	if (next.what === 'arrive') return `On the way to ${d.stops[next.stop].name}`;
	if (next.what === 'depart') return `At ${d.stops[next.stop].name}`;
	const last = d.stops.at(-1);
	return last ? `Left ${last.name}` : `Left ${d.startAddress ?? 'the base'}`;
}

/** Records the next moment, now: reached a stop, left it, or got back. */
export function tap(now = Date.now()): Driving | null {
	return update((d) => {
		const next = nextOf(d);
		// A clock set back since the last tap must not put this one before it.
		const t = Math.max(now, lastTap(d));
		if (next.what === 'done') return null;
		if (next.what === 'back') return { ...d, back: t };
		const field = next.what === 'arrive' ? 'arrived' : 'departed';
		return { ...d, stops: d.stops.map((s, i) => (i === next.stop ? { ...s, [field]: t } : s)) };
	});
}

/** A stop added after the others, named before it is reached. */
export function addStop(stop: Omit<DrivingStop, 'arrived' | 'departed'>): Driving | null {
	return update((d) =>
		d.back === undefined
			? {
					...d,
					stops: [
						...d.stops,
						{ ...stop, visits: stop.visits.map((v) => ({ ...v })) } satisfies DrivingStop
					]
				}
			: null
	);
}

/** A stop not gone to after all: one not yet reached is taken off. */
export function takeOff(key: string): Driving | null {
	return update((d) =>
		d.stops.some((s) => s.key === key && s.arrived === undefined)
			? { ...d, stops: d.stops.filter((s) => s.key !== key) }
			: null
	);
}

/** Where it ends: the base, or an address. */
export function endAt(address: string | null): Driving | null {
	return update((d) => (d.back === undefined ? { ...d, endAddress: address } : null));
}

/**
 * A time tapped late -- the stop was reached, and only later remembered --
 * moved to when it happened: the `moment`th of momentsOf, to the last time the
 * clock read `clock` ("08:42") before the moment after it, or now. Null when
 * that is before the moment before it, or the moment was never tapped.
 */
export function moveTo(moment: number, clock: string, now = Date.now()): Driving | null {
	return update((d) => {
		const all = momentsOf(d);
		if (all[moment] === undefined) return null;
		const before = all.slice(0, moment).findLast((t) => t !== undefined);
		const after = all.slice(moment + 1).find((t) => t !== undefined);
		let t: number;
		try {
			t = lastAt(
				clock,
				d.zone,
				Temporal.Instant.fromEpochMilliseconds(Math.min(after ?? now, now))
			).epochMilliseconds;
		} catch {
			return null;
		}
		if (before !== undefined && t < before) return null;
		if (moment === 0) return { ...d, left: t };
		if (moment === all.length - 1) return { ...d, back: t };
		const i = Math.floor((moment - 1) / 2);
		const field = moment % 2 ? 'arrived' : 'departed';
		return { ...d, stops: d.stops.map((s, k) => (k === i ? { ...s, [field]: t } : s)) };
	});
}

/** Lets the trip go once it is saved: it is on the capture queue now, as a trip. */
export function finish(id: string) {
	const owner = currentOwner();
	write(readAll().filter((d) => !(d.id === id && d.owner === owner)));
}

/**
 * The trip as the trip form takes it: dated the day it left, in the zone it was
 * driven in, each time as the clock read it there, to the second.
 */
export function toDraft(d: Driving): TripDraft {
	const read = (t: number | undefined) =>
		t === undefined
			? ''
			: readingOf(Temporal.Instant.fromEpochMilliseconds(t).toZonedDateTimeISO(d.zone));
	return {
		clientUuid: d.id,
		day: todayIn(d.zone, d.left),
		driver: d.driver,
		riders: [...d.riders],
		vehicleId: d.vehicleId,
		serviceId: null,
		startAddress: d.startAddress,
		endAddress: d.endAddress,
		stops: d.stops.map((s): StopDraft => ({
			key: s.key,
			siteId: s.siteId,
			address: s.address,
			visits: s.visits.map((v) => ({ ...v })),
			arrived: read(s.arrived),
			departed: read(s.departed)
		})),
		typed: {},
		given: {},
		odometerStart: '',
		odometerEnd: '',
		note: '',
		left: read(d.left),
		back: read(d.back),
		zone: d.zone
	};
}
