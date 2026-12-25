<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LabelGroup from '#lib/primer/LabelGroup.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import Top from '#lib/Top.svelte';
	import { tick, untrack } from 'svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { focusFirstInvalid } from '#lib/work-fields.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		day as dayOf,
		miles as milesOf,
		radius as radiusOf,
		secondsAsHours,
		took
	} from '#lib/format.ts';
	import { inOrder } from '#lib/work-times.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import { paysWhat } from '#lib/pay-words.ts';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import { enqueueTrip, findTrip, flush, notKept, waitingCount } from '#lib/queue.ts';
	import { warm } from '#lib/warm.ts';
	import { onMount } from 'svelte';
	import { sum } from '#lib/decimal.ts';
	import {
		driveKey,
		driveSeconds,
		estimate,
		legsOf,
		timeLegsOf,
		type Estimate,
		type Leg,
		type LegRule,
		type Place,
		type TimeLeg,
		type Times
	} from '#lib/trip-legs.ts';
	import type { TripChoices } from '#lib/server/trip-choices.ts';
	import type { StopDraft, StopPlace, TripDraft } from './draft.ts';
	import StopPicker from './StopPicker.svelte';
	import { finish } from './driving.ts';

	/**
	 * A trip being recorded, or -- given `start` and `tripId` -- a saved one being
	 * changed (#routes/trips/new, #routes/trips/[id]/change). Saving works its
	 * legs out by #lib/trip-legs either way; a change replaces the trip's stops
	 * and legs.
	 *
	 * `tapped`: the trip just driven, `start` with its times as they were tapped
	 * (#lib/trip/driving). Once it is saved here, the phone lets it go.
	 */
	let {
		data,
		start = null,
		tripId = null,
		tapped = false
	}: {
		data: TripChoices;
		start?: TripDraft | null;
		tripId?: string | null;
		tapped?: boolean;
	} = $props();
	const was = untrack(() => start);

	// Made once, so a save sent twice is one trip.
	const clientUuid = was?.clientUuid ?? crypto.randomUUID();

	const nameOf = (entityId: string) => data.entities.find((e) => e.id === entityId)?.name ?? '';
	const siteOf = (siteId: string | null) => data.sites.find((s) => s.id === siteId) ?? null;
	const street = (s: { street: string; city: string }) => `${s.street}, ${s.city}`;

	let day = $state(untrack(() => was?.day ?? data.today));
	let driver = $state(
		untrack(
			() =>
				was?.driver ??
				(data.people.some((p) => p.id === data.me) ? data.me : (data.people[0]?.id ?? ''))
		)
	);
	/** What a driver starts in: what they last drove, or the one vehicle they own. */
	const usual = (who: string) => {
		const last = data.last[who];
		if (last && data.vehicles.some((v) => v.id === last)) return last;
		const theirs = data.vehicles.filter((v) => v.owner_id === who);
		return theirs.length === 1 ? theirs[0].id : null;
	};
	let vehicleId = $state<string | null>(untrack(() => (was ? was.vehicleId : usual(driver))));
	/** What a vehicle's miles bill as: the service it names, or Mileage. */
	const milesAs = (vid: string | null) =>
		data.vehicles.find((v) => v.id === vid)?.mile_service_id ??
		(data.services.find((s) => s.reckons_own === 'mileage') ?? data.services[0])?.id ??
		null;
	/** Everyone else in the vehicle: its time bills for each of them, and pays each. */
	let riders = $state<string[]>(untrack(() => was?.riders ?? []));
	const others = $derived(data.team.filter((p) => p.id !== driver));
	const nameIn = (id: string) => data.team.find((p) => p.id === id)?.name ?? '';
	const lastOf = $derived(data.last[driver] === vehicleId && vehicleId !== null);
	// Its vehicle's unless the trip names another: a trip bills its miles as it.
	let serviceId = $state<string | null>(untrack(() => was?.serviceId ?? milesAs(vehicleId)));
	/** Another vehicle bills its miles as its own. */
	const driveIn = (vid: string | null) => {
		vehicleId = vid;
		serviceId = milesAs(vid);
	};

	let startAddress = $state<string | null>(was?.startAddress ?? null);
	let endAddress = $state<string | null>(was?.endAddress ?? null);
	let stops = $state<StopDraft[]>(was?.stops ?? []);
	/** Miles typed for a drive, and who it was given to by hand, by the two places it runs between. */
	let typed = $state<Record<string, string>>(was?.typed ?? {});
	let given = $state<Record<string, string[]>>(was?.given ?? {});
	let odometerStart = $state(was?.odometerStart ?? '');
	let odometerEnd = $state(was?.odometerEnd ?? '');
	let note = $state(was?.note ?? '');
	// When it left, reached and left each stop, and got back, as the clock read
	// where it was driven: typed afterwards, each read after the one before, so
	// one earlier than the last is the next day.
	let left = $state(was?.left ?? '');
	let back = $state(was?.back ?? '');
	const zone = untrack(() => was?.zone ?? personalZone());
	const timeAt = (key: string, which: 'arrived' | 'departed', value: string) =>
		(stops = stops.map((s) => (s.key === key ? { ...s, [which]: value } : s)));
	const moments = $derived(
		inOrder(
			day || data.today,
			[left, ...stops.flatMap((s) => [s.arrived ?? '', s.departed ?? '']), back],
			zone
		)
	);
	const iso = (t: Temporal.ZonedDateTime | null) => (t ? t.toInstant().toString() : null);
	const times = $derived<Times>({
		departed: iso(moments[0]),
		stops: stops.map((_, i) => ({
			arrived: iso(moments[1 + 2 * i]),
			departed: iso(moments[2 + 2 * i])
		})),
		arrived: iso(moments[moments.length - 1])
	});
	const timed = $derived(moments.some((m) => m !== null));
	const driveSecs = $derived(driveSeconds(times));

	const placeOf = (s: StopDraft): Place =>
		s.siteId ? { site: s.siteId } : { address: s.address ?? '' };
	const places = $derived<Place[]>([
		startAddress ? { address: startAddress } : 'base',
		...stops.map(placeOf),
		endAddress ? { address: endAddress } : 'base'
	]);
	const roundTrips = $derived(
		Object.fromEntries(data.sites.map((s) => [s.id, s.round_trip_miles]))
	);
	/** A place in a few words: the base, a site by its label, a shared stop by its street. */
	const short = (p: Place, at?: StopDraft) => {
		if (p === 'base') return 'Base';
		if ('address' in p) return p.address;
		if (at && at.visits.length > 1) return street(siteOf(p.site) ?? { street: '', city: '' });
		return siteOf(p.site)?.label ?? '';
	};
	const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
	const nth = (i: number) => ORDINAL[i] ?? `number ${i + 1}`;

	// Google's route for these places, asked of the server when they change
	// (#lib/server/routes): the first word on a drive's miles when it has one.
	const placesSent = $derived(
		JSON.stringify({
			start_address: startAddress || null,
			end_address: endAddress || null,
			stops: stops.map((s) => ({ site_id: s.siteId, address: s.address }))
		})
	);
	let route = $state<{
		for: string;
		miles: string[] | null;
		minutes: (number | null)[] | null;
	} | null>(null);
	let noSignal = $state(false);
	let waiting = $state(0);
	onMount(() => {
		void waitingCount().then(
			(n) => (waiting = n),
			() => {}
		);
	});
	$effect(() => {
		const sent = placesSent;
		if (!stops.length) return;
		const ask = async () => {
			const r = await fetch('/api/trips/route', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: sent
			}).catch(() => null);
			const answer = r?.ok
				? ((await r.json()) as { miles: string[] | null; minutes?: (number | null)[] | null })
				: null;
			route = { for: sent, miles: answer?.miles ?? null, minutes: answer?.minutes ?? null };
			// No answer at all is no signal: Google's figure comes when the trip arrives.
			noSignal = r === null;
		};
		const timer = setTimeout(() => void ask(), 400);
		return () => clearTimeout(timer);
	});

	type DriveRow = {
		key: string;
		from: string;
		to: string;
		miles: string;
		guess: Estimate | null;
		/** How long it took, from the times recorded; null where an end was not. */
		seconds: number | null;
		/** How long Google's road takes, in minutes: a check, never the time. */
		google: number | null;
	};
	const drives = $derived<DriveRow[]>(
		places.slice(1).map((to, i) => {
			const from = places[i];
			const key = driveKey(from, to);
			const google = route?.for === placesSent ? route.miles?.[i] : undefined;
			const guess: Estimate | null = google
				? { miles: google, from: 'google' }
				: estimate(from, to, data.known, roundTrips);
			return {
				key,
				from: short(from, stops[i - 1]),
				to: short(to, stops[i]),
				miles: typed[key] ?? guess?.miles ?? '',
				guess: typed[key] === undefined ? guess : null,
				seconds: driveSecs[i] ?? null,
				google: route?.for === placesSent ? (route.minutes?.[i] ?? null) : null
			};
		})
	);
	/** Where a drive's miles came from, before anyone typed them. */
	const guessed = (g: Estimate | null) =>
		!g
			? null
			: g.from === 'google'
				? "Google's route"
				: [
						g.from === 'site'
							? "half the site's round trip"
							: `as last driven, ${dayOf(g.on ?? '')}`,
						noSignal ? "Google's route when it arrives" : null
					]
						.filter(Boolean)
						.join(' · ');
	const complete = $derived(
		stops.length > 0 && drives.every((d) => /^\d{1,4}(\.\d{1,2})?$/.test(d.miles.trim()))
	);
	/** Who a drive is given to by hand, as the select holds it. */
	const givenTo = (key: string) => (given[key] ? (given[key][0] ?? 'nobody') : '');
	const legs = $derived<Leg[]>(
		complete
			? legsOf(
					stops,
					drives.map((d) => ({ miles: d.miles.trim(), to: given[d.key] ?? null }))
				)
			: []
	);
	const driven = $derived(complete ? sum(drives.map((d) => d.miles.trim())) : null);
	const timeLegs = $derived<TimeLeg[]>(complete ? timeLegsOf(legs, driveSecs) : []);
	const drove = $derived(timeLegs.reduce((n, l) => n + l.seconds, 0));
	/** A drive that took more than twice as long as Google's road: worth a second look. */
	const slow = (d: DriveRow) =>
		d.seconds !== null && d.google !== null && d.seconds > d.google * 120;

	/** Who a drive went to, and why, in words. */
	const RULE: Record<LegRule, (i: number) => string> = {
		round_trip: () => 'out and back for one client',
		house_to_a: (i) => `caused by the ${nth(i)} stop`,
		a_to_b: (i) => `caused by the ${nth(i)} stop`,
		b_to_house: () => 'the way back from the last stop',
		split: () => 'split between them',
		unassigned: () => 'nobody asked for it',
		chosen: () => 'given by hand'
	};
	const toWhom = (i: number) => {
		const mine = legs.filter((l) => l.drive === i);
		if (!mine.length) return { who: '—', why: '' };
		const named = mine.filter((l) => l.entityId);
		return {
			who: named.length ? named.map((l) => nameOf(l.entityId!)).join(' and ') : 'Nobody',
			why: RULE[mine[0].rule](Math.min(i, stops.length - 1))
		};
	};
	/** Everyone the trip was for, who a drive can be given to by hand. */
	const clients = $derived([...new Set(stops.flatMap((s) => s.visits.map((v) => v.entityId)))]);
	const giveTo = (key: string, value: string) => {
		const rest = { ...given };
		delete rest[key];
		given = value === '' ? rest : { ...rest, [key]: value === 'nobody' ? [] : [value] };
	};

	// ------------------------------------------------------------ adding a stop
	let adding = $state(false);
	/** Why the trip cannot be saved, by the field to say it under. */
	let errors = $state<Record<string, string>>({});
	let tripForm = $state<HTMLFormElement | null>(null);
	const refuse = async (form: HTMLFormElement | null, found: Record<string, string>) => {
		errors = found;
		await tick();
		focusFirstInvalid(form);
	};
	function startAdding() {
		errors = {};
		adding = true;
	}
	function added(stop: StopPlace) {
		stops = [...stops, stop];
		adding = false;
	}
	const removeStop = (key: string) => (stops = stops.filter((s) => s.key !== key));
	const askedThere = (stop: StopDraft, entityId: string, asked: boolean) =>
		(stops = stops.map((s) =>
			s.key === stop.key
				? {
						...s,
						visits: s.visits.map((v) => (v.entityId === entityId ? { ...v, askedThere: asked } : v))
					}
				: s
		));

	// -------------------------------------------------- what it comes to, and saving
	const body = $derived({
		client_uuid: clientUuid,
		travelled_on: day,
		driven_by: driver,
		riders: [...riders],
		vehicle_id: vehicleId,
		service_id: data.services.length > 1 ? serviceId : null,
		start_address: startAddress,
		end_address: endAddress,
		departed_at: times.departed,
		arrived_at: times.arrived,
		zone: timed ? zone : null,
		odometer_start: odometerStart.trim() || null,
		odometer_end: odometerEnd.trim() || null,
		note: note.trim() || null,
		stops: stops.map((s, i) => ({
			site_id: s.siteId,
			address: s.address,
			arrived_at: times.stops[i]?.arrived ?? null,
			departed_at: times.stops[i]?.departed ?? null,
			clients: s.visits.map((v) => ({
				entity_id: v.entityId,
				site_id: v.siteId,
				asked_there: v.askedThere
			}))
		})),
		// A drive whose miles were estimated says so, and Google's route takes their
		// place when the trip arrives, if Google answers.
		drives: drives.map((d) => ({
			miles: d.miles.trim(),
			to: given[d.key] ?? null,
			estimated: d.guess?.from === 'last' || d.guess?.from === 'site'
		}))
	});

	/**
	 * A leg's worth: what it bills and pays, and the free radius its client's
	 * site is inside, which makes it bill nothing.
	 */
	type LegWorth = { billed: string | null; paid: string | null; free: string | null };
	type Worth = {
		legs: LegWorth[];
		rate: string | null;
		rule: { pays_for: string; method: string; amount: string | null } | null;
		billed: string | null;
		paid: string | null;
		kept: string | null;
		/** Another person's vehicle pay, not told to someone with Field (#lib/access). */
		withheld: boolean;
		/**
		 * Its time, billed as Drive time at the head count and paid to each person
		 * in the vehicle, whoever drove first; null when none was recorded.
		 */
		time: {
			legs: LegWorth[];
			seconds: number;
			heads: number;
			rate: string | null;
			people: {
				id: string;
				paid: string | null;
				rule: { pays_for: string; method: string; amount: string | null } | null;
			}[];
			billed: string | null;
			paid: string | null;
		} | null;
	};
	let worth = $state<Worth | null>(null);
	let asked = 0;
	$effect(() => {
		// A change names its trip, whose miles keep their service though retired since.
		const draft = JSON.stringify(tripId ? { ...body, trip_id: tripId } : body);
		if (!complete) {
			worth = null;
			return;
		}
		const n = ++asked;
		const ask = async () => {
			const r = await fetch('/api/trips/worth', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: draft
			}).catch(() => null);
			const answer = r?.ok ? ((await r.json()) as Worth) : null;
			if (n === asked) worth = answer;
		};
		const timer = setTimeout(() => void ask(), 250);
		return () => clearTimeout(timer);
	});
	/** What a drive bills: its miles, and its time where it was recorded. */
	const billedFor = (i: number) => {
		if (!worth) return null;
		const mine = [
			...legs.flatMap((l, k) => (l.drive === i ? [worth!.legs[k]?.billed ?? null] : [])),
			...timeLegs.flatMap((l, k) => (l.drive === i ? [worth!.time?.legs[k]?.billed ?? null] : []))
		];
		return mine.some((x) => x === null) ? null : sum(mine).toFixed(2);
	};
	/**
	 * Whose share of a drive is free, inside the free radius: its radius, and
	 * who, where only some of those it was for are.
	 */
	const freeFor = (i: number) => {
		if (!worth) return null;
		const mine = legs.flatMap((l, k) =>
			l.drive === i && l.entityId ? [{ who: l.entityId, free: worth!.legs[k]?.free ?? null }] : []
		);
		const free = mine.filter((m) => m.free);
		if (!free.length) return null;
		return {
			miles: free[0].free!,
			only: free.length < mine.length ? free.map((m) => nameOf(m.who)).join(' and ') : null
		};
	};
	/** How much of what the trip drove, and of its time, is free: inside the free radius. */
	const freed = $derived.by(() => {
		if (!worth) return null;
		const miles = legs.filter((l, k) => worth!.legs[k]?.free);
		const time = timeLegs.filter((l, k) => worth!.time?.legs[k]?.free);
		const radius = [...worth.legs, ...(worth.time?.legs ?? [])].find((l) => l.free)?.free;
		if (!radius) return null;
		return {
			radius,
			miles: miles.length ? sum(miles.map((l) => l.miles)) : null,
			seconds: time.reduce((n, l) => n + l.seconds, 0)
		};
	});

	const vehicle = $derived(data.vehicles.find((v) => v.id === vehicleId) ?? null);
	/** Whether its miles bill as the service its vehicle names. */
	const ownService = $derived(!!vehicle?.mile_service_id && serviceId === vehicle.mile_service_id);
	/** The service a saved trip's miles bill as, retired since, which a change keeps. */
	const retired = $derived(data.services.some((s) => s.id === serviceId && !s.active));
	const serviceName = $derived(
		data.services.find(
			(s) => s.id === (data.services.length > 1 ? serviceId : data.services[0]?.id)
		)?.name ?? 'mileage'
	);
	const odometer = $derived.by(() => {
		const a = Number(odometerStart.replace(/,/g, ''));
		const b = Number(odometerEnd.replace(/,/g, ''));
		if (!odometerStart.trim() || !odometerEnd.trim() || Number.isNaN(a) || Number.isNaN(b))
			return null;
		return {
			read: b - a,
			agrees: driven !== null && Math.abs(b - a - Number(driven.toString())) < 1
		};
	});

	/** A plain copy of what the form holds, which the phone's store can keep. */
	function copy<T>(v: T): T {
		return JSON.parse(JSON.stringify(v)) as T;
	}

	let why = $state('');
	let saving = $state(false);
	/** Whether a drive's miles, as typed, are a number of miles. */
	const milesOk = (m: string) => /^\d{1,4}(\.\d{1,2})?$/.test(m.trim());

	async function save(e: SubmitEvent) {
		e.preventDefault();
		why = '';
		const found: Record<string, string> = {};
		// A day the trip already had stands: the server took it, on its own clock.
		if (!day || (day > data.today && day !== was?.day))
			found.day = 'Pick the day it was driven. It cannot be in the future.';
		if (!stops.length) found.stops = 'Where it went: a stop at least.';
		else if (!complete) found.miles = 'How many miles each drive was, up to two decimals.';
		if (!odometerStart.trim() !== !odometerEnd.trim())
			found.odometer = 'Both readings, or neither.';
		if (
			moments.some((m) => m && Temporal.Instant.compare(m.toInstant(), Temporal.Now.instant()) > 0)
		)
			found.times = 'A time still to come. A trip is recorded once it is driven.';
		if (Object.keys(found).length) return refuse(tripForm, found);
		errors = {};
		saving = true;
		// Written on the phone first, as time is, and sent when there is a signal:
		// a copy, because what the form holds cannot go into the phone's store.
		const key = tripId ?? clientUuid;
		try {
			await enqueueTrip({
				key,
				trip_id: tripId,
				body: copy(body),
				draft: copy({
					clientUuid,
					day,
					driver,
					riders,
					vehicleId,
					serviceId,
					startAddress,
					endAddress,
					stops,
					typed,
					given,
					odometerStart,
					odometerEnd,
					note,
					left,
					back,
					zone
				}),
				shown: {
					label: stops.map((s, i) => short(placeOf(s), s) || `Stop ${i + 1}`).join(', '),
					day,
					driver: data.people.find((p) => p.id === driver)?.name ?? '',
					miles: driven?.toString() ?? ''
				}
			});
		} catch (e) {
			saving = false;
			return (why = notKept(e, 'This phone would not save the trip, so it is not saved.'));
		}
		// On the queue now, as a trip: the one being driven is let go, and not before.
		if (tapped) finish(clientUuid);
		// A few seconds for the server to take it; no longer, so a phone with a
		// weak signal is not left waiting on a page that has done its part.
		await Promise.race([flush().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
		const still = await findTrip(key).catch(() => undefined);
		saving = false;
		if (still?.refused)
			return (why =
				Object.values(still.refused.errors ?? {})[0] ?? still.refused.detail ?? 'Not saved.');
		// Still on the phone: the trips list shows it waiting.
		if (still) return goto(resolve('/trips'), { refreshAll: true });
		const id =
			tripId ??
			(
				await fetch(`/api/trips?client_uuid=${encodeURIComponent(clientUuid)}`)
					.then((r) => (r.ok ? (r.json() as Promise<{ id: string }>) : null))
					.catch(() => null)
			)?.id;
		// Arrived: the worker keeps it, and its Change, for no signal from now on.
		warm();
		await goto(id ? resolve('/trips/[id]', { id }) : resolve('/trips'), { refreshAll: true });
	}
</script>

{#snippet wrong(key: string)}
	{#if errors[key]}<p class="fc-e" id="t-{key}-e"><Octicon name="alert" />{errors[key]}</p>{/if}
{/snippet}

{#if adding}
	<StopPicker
		entities={data.entities}
		sites={data.sites}
		onadd={added}
		oncancel={() => (adding = false)}
	/>
{:else}
	{#if tripId}
		<Top
			title="Change the trip"
			sub="Its legs are worked out again when it is saved"
			back={resolve('/trips/[id]', { id: tripId })}
			backLabel="The trip"
		/>
	{:else if tapped}
		<Top
			title="Check the trip"
			sub="As it was driven, each time as it was tapped"
			back={resolve('/trips/driving')}
			backLabel="Driving"
		/>
	{:else}
		<Top
			title="New trip"
			sub="Where it went, and who it was for"
			back={resolve('/trips')}
			backLabel="Trips"
		/>
	{/if}
	<OfflineBanner asOf={data.as_of} {waiting} />
	<form class="pad" novalidate onsubmit={save} bind:this={tripForm}>
		{#if why}
			<Banner variant="critical" title={why} />
		{/if}

		<section class="box" aria-label="The drive">
			<div class="box-row fields">
				<div class="fc">
					<label class="fc-l" for="t-day">Day</label>
					<input
						id="t-day"
						class="ti"
						type="date"
						max={data.today}
						bind:value={day}
						aria-invalid={errors.day ? 'true' : undefined}
						aria-describedby={errors.day ? 't-day-e' : undefined}
					/>
					{@render wrong('day')}
				</div>
				<fieldset class="fc">
					<legend class="fc-l">Who drove</legend>
					{#each data.people as p (p.id)}
						<label class="rad">
							<input
								type="radio"
								name="t-driver"
								value={p.id}
								checked={driver === p.id}
								onchange={() => {
									driver = p.id;
									driveIn(usual(p.id));
									riders = riders.filter((r) => r !== p.id);
								}}
							/>
							<span class="rad-t">{p.name}</span>
						</label>
					{/each}
				</fieldset>
				{#if others.length}
					<fieldset class="fc">
						<legend class="fc-l">Also in the vehicle</legend>
						<p class="fc-c">Its drive time bills for everyone in it, and pays each of them.</p>
						{#each others as p (p.id)}
							<label class="chk">
								<input
									type="checkbox"
									name="t-riders"
									value={p.id}
									checked={riders.includes(p.id)}
									onchange={(e) =>
										(riders = e.currentTarget.checked
											? [...riders, p.id]
											: riders.filter((r) => r !== p.id))}
								/>
								<span class="chk-t">{p.name}</span>
							</label>
						{/each}
					</fieldset>
				{/if}
				<div class="fc">
					<label class="fc-l" for="t-vehicle">In</label>
					{#if data.vehicles.length}
						<select
							id="t-vehicle"
							class="ti"
							bind:value={() => vehicleId, driveIn}
							aria-describedby={lastOf ? 't-vehicle-c' : undefined}
						>
							<option value={null}>Not recorded</option>
							{#each data.vehicles as v (v.id)}
								<option value={v.id}>
									{v.name} · {v.owner ? `${v.owner}’s` : 'the business’s'}
								</option>
							{/each}
						</select>
						{#if lastOf}<p class="fc-c" id="t-vehicle-c">What they drove last.</p>{/if}
					{:else}
						<p class="fc-c">
							{#if data.field}
								No vehicles yet. Someone with Full adds one in Settings, under Vehicles, and its
								miles pay its owner.
							{:else}
								No vehicles yet. <a href={resolve('/settings/vehicles/new')}>Add one</a>, and its
								miles pay its owner.
							{/if}
						</p>
					{/if}
				</div>
				{#if data.services.length > 1}
					<div class="fc">
						<label class="fc-l" for="t-service">Its miles bill as</label>
						<select
							id="t-service"
							class="ti"
							bind:value={serviceId}
							aria-describedby={ownService || retired ? 't-service-c' : undefined}
						>
							{#each data.services as sv (sv.id)}<option value={sv.id}>
									{sv.active ? sv.name : `${sv.name} (retired)`}
								</option>{/each}
						</select>
						{#if ownService && vehicle}<p class="fc-c" id="t-service-c">
								{vehicle.name}’s own.
							</p>{:else if retired}<p class="fc-c" id="t-service-c">
								Retired since: this trip keeps it.
							</p>{/if}
					</div>
				{/if}
			</div>
		</section>

		<section class="box" aria-labelledby="where-h">
			<div class="box-h"><h2 class="box-t" id="where-h">Where, in order</h2></div>
			<div class="box-row">
				<ol class="tl" aria-labelledby="where-h">
					<li class="tl-i">
						<span class="tl-b" aria-hidden="true"></span>
						<span class="tl-m">
							{#if startAddress === null}
								<span class="n">Base</span>
								<span class="sub">{data.base ?? 'Where trips start'}</span>
								<button type="button" class="lk-b" onclick={() => (startAddress = '')}>
									Started somewhere else
								</button>
							{:else}
								<label class="n" for="t-from">Started at</label>
								<input
									id="t-from"
									class="ti"
									autocomplete="off"
									placeholder="Where it started"
									bind:value={startAddress}
								/>
								<button type="button" class="lk-b" onclick={() => (startAddress = null)}>
									From the base
								</button>
							{/if}
							<span class="at">
								<label class="fc-l" for="t-left-at">Left at</label>
								<input
									id="t-left-at"
									class="ti"
									type="time"
									bind:value={left}
									aria-invalid={errors.times ? 'true' : undefined}
									aria-describedby={errors.times ? 't-times-e' : undefined}
								/>
							</span>
						</span>
					</li>
					{#each stops as st, i (st.key)}
						<li class="tl-i">
							<span class="tl-b" aria-hidden="true"></span>
							<span class="tl-m">
								{#if st.visits.length > 1}
									<span class="n">{street(siteOf(st.siteId) ?? { street: '', city: '' })}</span>
									{#each st.visits as v (v.entityId)}
										<span class="sub">{nameOf(v.entityId)} · {siteOf(v.siteId)?.label}</span>
									{/each}
								{:else if st.siteId}
									<span class="n">
										{nameOf(st.visits[0]?.entityId ?? '')} · {siteOf(st.siteId)?.label}
									</span>
									<span class="sub">{street(siteOf(st.siteId) ?? { street: '', city: '' })}</span>
								{:else}
									<span class="n">{st.address}</span>
									<span class="sub">
										{st.visits.length
											? `For ${nameOf(st.visits[0].entityId)}`
											: 'The business’s own errand'}
									</span>
								{/if}
								{#if st.visits.length === 2}
									{const second = $derived(st.visits[1])}
									<fieldset class="fc asked">
										<legend class="fc-l">Did both ask before it left?</legend>
										<label class="rad">
											<input
												type="radio"
												name="t-asked-{st.key}"
												checked={!second.askedThere}
												onchange={() => askedThere(st, second.entityId, false)}
											/>
											<span class="rad-t">Both asked first</span>
										</label>
										<label class="rad">
											<input
												type="radio"
												name="t-asked-{st.key}"
												checked={second.askedThere}
												onchange={() => askedThere(st, second.entityId, true)}
											/>
											<span class="rad-t">
												{nameOf(second.entityId).split(' ')[0]} asked once there
											</span>
										</label>
									</fieldset>
								{:else if st.visits.length > 2}
									<fieldset class="fc asked">
										<legend class="fc-l">Who asked once it was there?</legend>
										{#each st.visits as v (v.entityId)}
											<label class="chk">
												<input
													type="checkbox"
													checked={v.askedThere}
													onchange={(e) => askedThere(st, v.entityId, e.currentTarget.checked)}
												/>
												<span class="chk-t">{nameOf(v.entityId)}</span>
											</label>
										{/each}
									</fieldset>
								{/if}
								<span class="two at">
									<span class="fc">
										<label class="fc-l" for="t-got-{st.key}">Got there</label>
										<input
											id="t-got-{st.key}"
											class="ti"
											type="time"
											value={st.arrived ?? ''}
											oninput={(e) => timeAt(st.key, 'arrived', e.currentTarget.value)}
											aria-invalid={errors.times ? 'true' : undefined}
											aria-describedby={errors.times ? 't-times-e' : undefined}
										/>
									</span>
									<span class="fc">
										<label class="fc-l" for="t-left-{st.key}">Left</label>
										<input
											id="t-left-{st.key}"
											class="ti"
											type="time"
											value={st.departed ?? ''}
											oninput={(e) => timeAt(st.key, 'departed', e.currentTarget.value)}
											aria-invalid={errors.times ? 'true' : undefined}
											aria-describedby={errors.times ? 't-times-e' : undefined}
										/>
									</span>
								</span>
								<button
									type="button"
									class="lk-b"
									aria-label="Take the {nth(i)} stop off"
									onclick={() => removeStop(st.key)}
								>
									Take it off
								</button>
							</span>
						</li>
					{/each}
					<li class="tl-i">
						<span class="tl-b" aria-hidden="true"></span>
						<span class="tl-m">
							{#if endAddress === null}
								<span class="n">Back to base</span>
								<button type="button" class="lk-b" onclick={() => (endAddress = '')}>
									Ended somewhere else
								</button>
							{:else}
								<label class="n" for="t-to">Ended at</label>
								<input
									id="t-to"
									class="ti"
									autocomplete="off"
									placeholder="Where it ended"
									bind:value={endAddress}
								/>
								<button type="button" class="lk-b" onclick={() => (endAddress = null)}>
									Back to base
								</button>
							{/if}
							<span class="at">
								<label class="fc-l" for="t-back-at">Got back</label>
								<input
									id="t-back-at"
									class="ti"
									type="time"
									bind:value={back}
									aria-invalid={errors.times ? 'true' : undefined}
									aria-describedby={errors.times ? 't-times-e' : undefined}
								/>
							</span>
						</span>
					</li>
				</ol>
				<p class="sub when">
					Times as the clock read, each after the one before. A drive with both ends takes its time,
					which bills as Drive time and pays everyone in the vehicle.
				</p>
				{#if errors.stops}<div class="err">{@render wrong('stops')}</div>{/if}
				{#if errors.times}<div class="err">{@render wrong('times')}</div>{/if}
			</div>
			<div class="box-row">
				<Button
					type="button"
					onclick={startAdding}
					data-invalid={errors.stops ? '' : undefined}
					aria-describedby={errors.stops ? 't-stops-e' : undefined}
				>
					Add a stop
				</Button>
			</div>
		</section>

		{#if stops.length}
			<section class="box" aria-labelledby="legs-h">
				<div class="box-h"><h2 class="box-t" id="legs-h">Legs, to whoever caused them</h2></div>
				{#each drives as d, i (d.key + i)}
					{const w = $derived(toWhom(i))}
					{const billed = $derived(billedFor(i))}
					{const free = $derived(freeFor(i))}
					{const bad = $derived(!!errors.miles && !milesOk(d.miles))}
					<div class="box-row leg">
						<span class="line">
							<span class="what">
								<span class="n">{w.who}</span>
								<span class="sub">{d.from} → {d.to}{w.why ? `, ${w.why}` : ''}</span>
								{#if free}<span class="sub">
										Free{free.only ? ` for ${free.only}` : ''}: within {radiusOf(free.miles)}
									</span>{/if}
							</span>
							<span class="fig">
								<span class={['v', { mut: billed === null }]}>{money(billed)}</span>
							</span>
						</span>
						<span class={['mi', { give: clients.length > 0 }]}>
							<input
								class="ti"
								inputmode="decimal"
								autocomplete="off"
								aria-label="Miles from {d.from} to {d.to}"
								aria-invalid={bad ? 'true' : undefined}
								aria-describedby="t-mi-{i}-c{bad ? ' t-miles-e' : ''}"
								value={d.miles}
								oninput={(e) => (typed = { ...typed, [d.key]: e.currentTarget.value })}
							/>
							{#if clients.length}
								<select
									class="ti"
									aria-label="Who the drive from {d.from} to {d.to} is given to"
									value={givenTo(d.key)}
									onchange={(e) => giveTo(d.key, e.currentTarget.value)}
								>
									<option value="">To whoever caused it</option>
									{#each clients as c (c)}<option value={c}>To {nameOf(c)}</option>{/each}
									<option value="nobody">To nobody</option>
								</select>
							{/if}
						</span>
						<span class="sub" id="t-mi-{i}-c">
							{['Miles', guessed(d.guess)].filter(Boolean).join(', ')}
						</span>
						<span class="sub took">
							{d.seconds === null ? 'Time not recorded' : took(d.seconds)}{d.google !== null
								? ` · Google’s road ${took(d.google * 60)}`
								: ''}
							{#if slow(d)}<Label variant="attention">Over twice Google’s</Label>{/if}
						</span>
					</div>
				{/each}
				{#if errors.miles}<div class="box-row err">{@render wrong('miles')}</div>{/if}
			</section>

			<section class="box" aria-labelledby="odo-h">
				<div class="box-h">
					<h2 class="box-t" id="odo-h">Odometer</h2>
					<span class="sub">If it was read</span>
				</div>
				<div class="box-row fields">
					<div class="two">
						<div class="fc">
							<label class="fc-l" for="t-left">Left</label>
							<input
								id="t-left"
								class="ti"
								inputmode="decimal"
								autocomplete="off"
								bind:value={odometerStart}
								aria-invalid={errors.odometer && !odometerStart.trim() ? 'true' : undefined}
								aria-describedby={errors.odometer ? 't-odometer-e' : undefined}
							/>
						</div>
						<div class="fc">
							<label class="fc-l" for="t-back">Got back</label>
							<input
								id="t-back"
								class="ti"
								inputmode="decimal"
								autocomplete="off"
								bind:value={odometerEnd}
								aria-invalid={errors.odometer && !odometerEnd.trim() ? 'true' : undefined}
								aria-describedby={errors.odometer ? 't-odometer-e' : undefined}
							/>
						</div>
					</div>
					{#if errors.odometer}
						{@render wrong('odometer')}
					{:else if odometer}
						<LabelGroup as="span" class="labs">
							{#if odometer.agrees}
								<Label variant="success">
									{milesOf(String(odometer.read), 'distance')}, as the legs say
								</Label>
							{:else}
								<Label variant="attention">
									It says {milesOf(String(odometer.read), 'distance')}; the legs come to {driven
										? milesOf(driven.toString())
										: 'nothing yet'}
								</Label>
							{/if}
						</LabelGroup>
					{/if}
				</div>
			</section>

			<section class="box" aria-labelledby="comes-h">
				<div class="box-h"><h2 class="box-t" id="comes-h">What it comes to</h2></div>
				<div class="box-row line">
					<span class="what">
						<span class="n">Billed</span>
						<span class="sub">
							{driven ? milesOf(driven.toString()) : '—'} of {serviceName}{worth?.rate
								? ` at ${unitPrice(worth.rate)}`
								: ''}{freed?.miles
								? freed.miles.eq(driven ?? 0)
									? `, all of it free within ${radiusOf(freed.radius)}`
									: `, ${milesOf(freed.miles.toString())} of it free within ${radiusOf(freed.radius)}`
								: ''}
						</span>
					</span>
					<span class="fig"><span class="v">{money(worth?.billed ?? null)}</span></span>
				</div>
				{#if timeLegs.length}
					<div class="box-row line">
						<span class="what">
							<span class="n">Drive time</span>
							<span class="sub">
								{secondsAsHours(drove, 'allotted')}{worth?.time?.rate
									? ` at ${unitPrice(worth.time.rate)} an hour`
									: ''}{riders.length ? `, for ${riders.length + 1}` : ''}{freed?.seconds
									? freed.seconds === drove
										? `, all of it free`
										: `, ${secondsAsHours(freed.seconds, 'allotted')} of it free`
									: ''}
							</span>
						</span>
						<span class="fig"><span class="v">{money(worth?.time?.billed ?? null)}</span></span>
					</div>
					{#each [driver, ...riders] as id, k (id)}
						{const p = $derived(worth?.time?.people[k]?.id === id ? worth.time.people[k] : null)}
						{const theirs = $derived(!data.field || id === data.me)}
						<div class="box-row line">
							<span class="what">
								<span class="n">
									{nameIn(id) || 'Whoever drove'}, for {k === 0 ? 'driving' : 'riding along'}
								</span>
								<span class="sub">
									{#if !theirs}
										What it pays them is theirs to see
									{:else if p?.rule}
										{const r = $derived(paysWhat(p.rule, { money, unitPrice }))}
										{r.v}
										{r.x}
									{:else if p && p.paid === null}
										No time rule on Drive time reaches them
									{:else if p}
										By each leg’s own rule
									{/if}
								</span>
							</span>
							{#if theirs && p && p.paid === null}<Label variant="attention">No rule</Label>{/if}
							<span class="fig">
								<span class={['v', { mut: !theirs }]}>{theirs ? money(p?.paid ?? null) : '—'}</span>
							</span>
						</div>
					{/each}
				{:else if stops.length}
					<div class="box-row line">
						<span class="what">
							<span class="n">Drive time</span>
							<span class="sub">Not recorded: no drive has both its times</span>
						</span>
					</div>
				{/if}
				{#if vehicle}
					<div class="box-row line">
						<span class="what">
							<span class="n">{vehicle.owner ?? 'Nobody'}, for the {vehicle.name}</span>
							<span class="sub">
								{#if !vehicle.owner}
									It is the business’s, whoever drove it
								{:else if worth?.withheld}
									What it pays them is theirs to see
								{:else if worth?.rule}
									{const r = $derived(paysWhat(worth.rule, { money, unitPrice }))}
									{r.v}
									{r.x}, each leg
								{:else if worth && worth.paid === null}
									No vehicle rule reaches them
								{:else}
									By each leg’s own rule
								{/if}
							</span>
						</span>
						{#if vehicle.owner && worth && worth.paid === null && !worth.withheld}<Label
								variant="attention"
							>
								No rule
							</Label>{/if}
						<span class="fig">
							<span class={['v', { mut: !vehicle.owner || worth?.withheld }]}>
								{vehicle.owner && !worth?.withheld ? money(worth?.paid ?? null) : '—'}
							</span>
						</span>
					</div>
				{/if}
				<!-- What the business keeps is Full's to see (#lib/access). -->
				{#if !data.field}
					<div class="box-row line tot">
						<span class="what">
							<span class="n">Kept</span>
							{#if !vehicle && worth?.paid === null}
								<span class="sub">Not known until its vehicle is named</span>
							{/if}
						</span>
						<span class="fig"><span class="v">{money(worth?.kept ?? null)}</span></span>
					</div>
				{/if}
				{#if noSignal && !worth}
					<div class="box-row"><p class="sub none">Worked out when there is a signal.</p></div>
				{/if}
			</section>
		{/if}

		<section class="box" aria-label="Note, and saving">
			<div class="box-row fields">
				<div class="fc">
					<label class="fc-l" for="t-note">What it was for</label>
					<input
						id="t-note"
						class="ti"
						autocomplete="off"
						placeholder="Why it was driven"
						aria-describedby="t-note-c"
						bind:value={note}
					/>
					<p class="fc-c" id="t-note-c">Kept with the trip.</p>
				</div>
			</div>
			<div class="box-row keep">
				<Button variant="primary" loading={saving} loadingAnnouncement="Saving the trip">
					Save the trip
				</Button>
				<LinkButton href={tripId ? resolve('/trips/[id]', { id: tripId }) : resolve('/trips')}>
					Cancel
				</LinkButton>
			</div>
		</section>
	</form>
{/if}

<style>
	.fields {
		display: flex;
		flex-direction: column;
		gap: 20px;
		padding: 16px;
	}
	.fields > :global(*) {
		max-width: 480px;
	}
	.keep {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 16px;
		background: var(--bgColor-muted);
	}
	.two {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 12px;
	}
	.n {
		font-weight: 600;
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
	}
	.none {
		margin: 0;
	}
	/* A stop's place, and what can be done with it: link-styled buttons. */
	.lk-b {
		align-self: flex-start;
		padding: 2px 0;
		font: inherit;
		font-size: 12px;
		color: var(--fgColor-accent);
		background: none;
		border: 0;
		cursor: pointer;
	}
	.lk-b:hover {
		text-decoration: underline;
	}
	.tl-m .ti {
		margin: 4px 0;
	}
	.asked {
		margin-top: 8px;
	}
	.leg {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
	}
	.leg .line {
		min-height: 0;
	}
	.what {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		overflow-wrap: anywhere;
	}
	.fig {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
	}
	.v {
		font-family: var(--fontStack-monospace);
		font-weight: 600;
	}
	.v.mut {
		color: var(--fgColor-muted);
	}
	.tot {
		background: var(--bgColor-muted);
	}
	/* A drive's miles, and who it is given to, side by side. */
	.mi {
		display: grid;
		grid-template-columns: 6rem;
		gap: 8px;
	}
	.mi.give {
		grid-template-columns: 6rem minmax(0, 1fr);
	}
	.err {
		margin-top: 8px;
	}
	/* When it left, reached and left a place: beside where, in the timeline. */
	.at {
		display: flex;
		flex-direction: column;
		margin-top: 8px;
		max-width: 320px;
	}
	.two.at {
		display: grid;
	}
	.when {
		margin: 12px 0 0;
	}
	.took {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
	}
</style>
