<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import StopPicker from '#lib/trip/StopPicker.svelte';
	import { clock, elapsed, names } from '#lib/format.ts';
	import { clockOf } from '#lib/work-times.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import {
		addStop,
		doingOf,
		driving,
		endAt,
		lastTap,
		leave,
		momentsOf,
		moveTo,
		nextOf,
		takeOff,
		tap,
		type Driving
	} from '#lib/trip/driving.ts';
	import type { StopPlace } from '#lib/trip/draft.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/**
	 * A trip set going and driven, its times tapped as they happen: when it
	 * left, when it got to each stop and left it, and when it got back. One
	 * button, for whatever comes next. Getting back opens the trip form, to be
	 * checked over and saved. Until then the trip is the phone's alone
	 * (#lib/trip/driving): it works with no signal and survives a reload.
	 */
	const nameOf = (id: string) => data.entities.find((e) => e.id === id)?.name ?? '';
	const siteOf = (id: string | null) => data.sites.find((s) => s.id === id) ?? null;
	const street = (s: { street: string; city: string } | null) =>
		s ? `${s.street}, ${s.city}` : '';
	/** A stop in a few words: whose site, a building two share by its street, or the address. */
	const placeName = (s: StopPlace) =>
		s.visits.length > 1
			? street(siteOf(s.siteId))
			: s.siteId
				? `${nameOf(s.visits[0]?.entityId ?? '')} · ${siteOf(s.siteId)?.label ?? ''}`
				: (s.address ?? '');
	/** What a stop is, under its name: its street, who is there, or whose errand. */
	const placeSub = (s: StopPlace) =>
		s.visits.length > 1
			? s.visits.map((v) => `${nameOf(v.entityId)} · ${siteOf(v.siteId)?.label ?? ''}`)
			: s.siteId
				? [street(siteOf(s.siteId))]
				: [s.visits.length ? `For ${nameOf(s.visits[0].entityId)}` : 'The business’s own errand'];

	// The trip being driven is the phone's own: read on mount, and never drawn
	// on the server. Read again each second, as Time reads its timers, so the
	// clock moves and a tap in another tab shows here.
	let trip = $state<Driving | null>(null);
	let ready = $state(false);
	let now = $state(Date.now());
	onMount(() => {
		trip = driving();
		ready = true;
		const t = setInterval(() => {
			now = Date.now();
			trip = driving();
		}, 1000);
		return () => clearInterval(t);
	});
	let why = $state('');
	/** What the phone kept, after a change: and, when it kept nothing, says so. */
	function kept(changed: Driving | null, failed: string) {
		trip = driving();
		if (changed && JSON.stringify(trip) !== JSON.stringify(changed)) why = failed;
	}

	// ------------------------------------------------------------- setting off
	/** What a driver starts in: what they last drove, or the one vehicle they own. */
	const usual = (who: string) => {
		const last = data.last[who];
		if (last && data.vehicles.some((v) => v.id === last)) return last;
		const theirs = data.vehicles.filter((v) => v.owner_id === who);
		return theirs.length === 1 ? theirs[0].id : null;
	};
	let driver = $state(
		untrack(() =>
			data.people.some((p) => p.id === data.me) ? data.me : (data.people[0]?.id ?? '')
		)
	);
	let vehicleId = $state<string | null>(untrack(() => usual(driver)));
	/** Everyone else in it, from the team, as a team entry's crew is. */
	let riders = $state<string[]>([]);
	const others = $derived(data.team.filter((p) => p.id !== driver));
	let startAddress = $state<string | null>(null);
	/** Stops named before it leaves; more can be named on the way. */
	let planned = $state<StopPlace[]>([]);
	let picking = $state(false);

	function setOff(e: SubmitEvent) {
		e.preventDefault();
		why = '';
		try {
			const d = leave({
				zone: personalZone(),
				driver,
				riders,
				vehicleId,
				startAddress: startAddress?.trim() || null,
				stops: planned.map((s) => ({ ...s, name: placeName(s) }))
			});
			kept(d, 'This phone would not keep the trip, so it has not set off.');
			rest();
		} catch (err) {
			why = err instanceof Error ? err.message : 'This phone would not keep the trip.';
		}
	}

	// ----------------------------------------------------------------- driving
	const next = $derived(trip ? nextOf(trip) : null);
	const zone = $derived(trip?.zone ?? personalZone());
	const at = (t: number) => clock(t, zone);
	const vehicle = $derived(data.vehicles.find((v) => v.id === trip?.vehicleId) ?? null);
	const named = (id: string) =>
		data.team.find((p) => p.id === id)?.name ?? data.people.find((p) => p.id === id)?.name ?? '';
	// Who drove, and anyone with them.
	const driverName = $derived(
		trip
			? [
					named(trip.driver),
					...(trip.riders.length ? [`with ${names(trip.riders.map(named))}`] : [])
				].join(' ')
			: ''
	);
	const doing = $derived(trip ? doingOf(trip) : '');
	const since = $derived.by(() => {
		const s = trip ? Math.max(0, Math.floor((now - lastTap(trip)) / 1000)) : 0;
		return { hm: elapsed(s, false), ss: String(s % 60).padStart(2, '0') };
	});
	const TAP = { arrive: 'Got there', depart: 'Leaving', back: 'Got back' } as const;

	// A tap rests the button a moment, so a double tap does not record what
	// comes after it too: leaving and getting there, or reaching a stop and
	// leaving it, in one.
	let resting = $state(false);
	function rest() {
		resting = true;
		setTimeout(() => (resting = false), 1200);
	}
	const finishAt = (d: Driving) => resolve(`/trips/new?finish=${encodeURIComponent(d.id)}`);
	function tapNext() {
		if (resting || !next || next.what === 'done') return;
		why = '';
		const changed = tap();
		kept(changed, 'This phone would not keep the time.');
		rest();
		if (trip?.back !== undefined) void goto(finishAt(trip));
	}

	function added(stop: StopPlace) {
		picking = false;
		if (!trip) return void (planned = [...planned, stop]);
		kept(addStop({ ...stop, name: placeName(stop) }), 'This phone would not keep the stop.');
	}
	const off = (key: string) => {
		if (!trip) return void (planned = planned.filter((s) => s.key !== key));
		kept(takeOff(key), 'This phone would not take the stop off.');
	};
	const ends = (address: string | null) => kept(endAt(address), 'This phone would not keep it.');

	// A time tapped late -- the stop was reached, and only remembered later --
	// moved to when it was: as a timer's start is, the last time the clock read
	// it, and between the times either side.
	let moving = $state<number | null>(null);
	let movingTo = $state('');
	let moveWhy = $state('');
	function beginMove(k: number, t: number) {
		moving = k;
		movingTo = clockOf(Temporal.Instant.fromEpochMilliseconds(t).toZonedDateTimeISO(zone));
		moveWhy = '';
	}
	function setMove(k: number) {
		if (!movingTo) return void (moveWhy = 'When it was.');
		const moved = moveTo(k, movingTo);
		if (!moved) return void (moveWhy = 'After the time before it, and before the one after.');
		kept(moved, 'This phone would not keep the time.');
		moving = null;
	}
</script>

<!-- A time tapped, which a tap changes while the trip is being driven. -->
{#snippet time(k: number, label: string, t: number | undefined, d: Driving)}
	{#if t !== undefined}
		<span class="sub when">
			{label}
			{#if d.back === undefined}
				<button
					type="button"
					class="since"
					aria-label="{label} {at(t)}: change it"
					onclick={() => beginMove(k, t)}
				>
					{at(t)}
				</button>
			{:else}
				{at(t)}
			{/if}
		</span>
		{#if moving === k}
			<span class="move">
				<label class="fc-l" for="move-{k}">{label} at</label>
				<span class="move-row">
					<input
						id="move-{k}"
						class="ti"
						type="time"
						bind:value={movingTo}
						aria-invalid={moveWhy ? 'true' : undefined}
						aria-describedby={moveWhy ? `move-${k}-e` : undefined}
					/>
					<Button type="button" variant="primary" onclick={() => setMove(k)}>Set</Button>
					<Button type="button" onclick={() => (moving = null)}>Cancel</Button>
				</span>
				{#if moveWhy}<span class="fc-e" id="move-{k}-e">
						<Octicon name="alert" />{moveWhy}
					</span>{/if}
			</span>
		{/if}
	{/if}
{/snippet}

{#snippet timeline(d: Driving)}
	{const last = $derived(momentsOf(d).length - 1)}
	<ol class="tl" aria-label="Where, in order">
		<li class="tl-i">
			<span class="tl-b" aria-hidden="true"></span>
			<span class="tl-m">
				<span class="n">{d.startAddress ?? 'Base'}</span>
				{#if d.startAddress === null}<span class="sub">
						{data.base ?? 'Where trips start'}
					</span>{/if}
				{@render time(0, 'Left', d.left, d)}
			</span>
		</li>
		{#each d.stops as s, i (s.key)}
			<li class="tl-i">
				<span class="tl-b" aria-hidden="true"></span>
				<span class="tl-m">
					<span class="n">{placeName(s)}</span>
					{#each placeSub(s) as line, k (k)}<span class="sub">{line}</span>{/each}
					{@render time(1 + 2 * i, 'Got there', s.arrived, d)}
					{@render time(2 + 2 * i, 'Left', s.departed, d)}
					{#if s.arrived === undefined}
						<span class="ahead">
							{#if next?.what === 'arrive' && next.stop === i}<Label variant="accent">
									Next
								</Label>{/if}
							<button
								type="button"
								class="lk-b"
								aria-label="Take {placeName(s)} off"
								onclick={() => off(s.key)}
							>
								Take it off
							</button>
						</span>
					{/if}
				</span>
			</li>
		{/each}
		<li class="tl-i">
			<span class="tl-b" aria-hidden="true"></span>
			<span class="tl-m">
				{#if d.back !== undefined}
					<span class="n">{d.endAddress || 'Back to base'}</span>
					{@render time(last, 'Got back', d.back, d)}
				{:else if d.endAddress === null}
					<span class="n">Back to base</span>
					<button type="button" class="lk-b" onclick={() => ends('')}>Ending somewhere else</button>
				{:else}
					<label class="n" for="d-to">Ending at</label>
					<input
						id="d-to"
						class="ti"
						autocomplete="off"
						placeholder="Where it ends"
						value={d.endAddress}
						oninput={(e) => ends(e.currentTarget.value)}
					/>
					<button type="button" class="lk-b" onclick={() => ends(null)}>Back to base</button>
				{/if}
			</span>
		</li>
	</ol>
{/snippet}

{#if picking}
	<StopPicker
		entities={data.entities}
		sites={data.sites}
		onadd={added}
		oncancel={() => (picking = false)}
		backLabel={trip ? 'Back to driving' : 'Back'}
	/>
{:else}
	{#if !ready}
		<Top title="Driving" back={resolve('/trips')} backLabel="Trips" />
	{:else if !trip}
		<Top
			title="Start a trip"
			sub="The clock starts when you leave"
			back={resolve('/trips')}
			backLabel="Trips"
		/>
	{:else}
		<Top
			title={trip.back === undefined ? 'Driving' : 'Got back'}
			sub={trip.back === undefined
				? [driverName, vehicle ? `in the ${vehicle.name}` : null].filter(Boolean).join(', ')
				: `At ${at(trip.back)}, not saved yet`}
			back={resolve('/trips')}
			backLabel="Trips"
		/>
	{/if}
	<OfflineBanner asOf={data.as_of} />

	<div class="pad">
		{#if why}
			<Banner variant="critical" title={why} />
		{/if}

		{#if !ready}
			<!-- The trip is the phone's: nothing to draw until it has been read. -->
		{:else if !trip}
			<form class="box form" novalidate onsubmit={setOff}>
				<div class="box-row fields">
					<fieldset class="fc">
						<legend class="fc-l">Who’s driving</legend>
						{#each data.people as p (p.id)}
							<label class="rad">
								<input
									type="radio"
									name="d-driver"
									value={p.id}
									checked={driver === p.id}
									onchange={() => {
										driver = p.id;
										vehicleId = usual(p.id);
										riders = riders.filter((r) => r !== p.id);
									}}
								/>
								<span class="rad-t">{p.name}</span>
							</label>
						{/each}
					</fieldset>
					{#if others.length}
						<fieldset class="fc">
							<legend class="fc-l">Also in it</legend>
							{#each others as p (p.id)}
								<label class="chk">
									<input
										type="checkbox"
										name="d-riders"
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
					{#if data.vehicles.length}
						<div class="fc">
							<label class="fc-l" for="d-vehicle">In</label>
							<select id="d-vehicle" class="ti" bind:value={vehicleId}>
								<option value={null}>Not recorded</option>
								{#each data.vehicles as v (v.id)}
									<option value={v.id}>
										{v.name} · {v.owner ? `${v.owner}’s` : 'the business’s'}
									</option>
								{/each}
							</select>
						</div>
					{/if}
					<div class="fc">
						{#if startAddress === null}
							<span class="fc-l">From</span>
							<span class="n">Base</span>
							<span class="sub">{data.base ?? 'Where trips start'}</span>
							<button type="button" class="lk-b" onclick={() => (startAddress = '')}>
								Leaving from somewhere else
							</button>
						{:else}
							<label class="fc-l" for="d-from">From</label>
							<input
								id="d-from"
								class="ti"
								autocomplete="off"
								placeholder="Where it starts"
								bind:value={startAddress}
							/>
							<button type="button" class="lk-b" onclick={() => (startAddress = null)}>
								From the base
							</button>
						{/if}
					</div>
					<div class="fc">
						<span class="fc-l">Where to</span>
						{#each planned as s (s.key)}
							<span class="planned">
								<span class="what">
									<span class="n">{placeName(s)}</span>
									{#each placeSub(s) as line, k (k)}<span class="sub">{line}</span>{/each}
								</span>
								<button
									type="button"
									class="lk-b"
									aria-label="Take {placeName(s)} off"
									onclick={() => off(s.key)}
								>
									Take it off
								</button>
							</span>
						{/each}
						<Button type="button" class="add" onclick={() => (picking = true)}>
							{planned.length ? 'Add another stop' : 'Add a stop'}
						</Button>
						<p class="fc-c">Now, or on the way.</p>
					</div>
				</div>
				<div class="box-row keep">
					<Button variant="primary">Leave now</Button>
					<LinkButton href={resolve('/trips')}>Cancel</LinkButton>
				</div>
			</form>
			<p class="note">
				Kept on this phone, so it works with no signal and survives a reload. Nothing is written
				down until you get back and save it. Already driven? <a href={resolve('/trips/new')}>
					Record a past trip
				</a>.
			</p>
		{:else if trip.back !== undefined}
			<section class="box" aria-label="The trip">
				<div class="box-row">{@render timeline(trip)}</div>
				<div class="box-row keep">
					<LinkButton variant="primary" href={finishAt(trip)}>Check it and save</LinkButton>
				</div>
			</section>
			<p class="note">
				Its miles, who caused each drive and its times are checked over on the trip, and it is a
				trip once it is saved. Until then it stays on this phone.
			</p>
		{:else}
			<section class="box" aria-label="The trip">
				<div class="box-row clock">
					<span class="big" role="timer">{since.hm}<small>:{since.ss}</small></span>
					<span class="sub" id="d-doing">{doing}</span>
				</div>
				<div class="box-row">{@render timeline(trip)}</div>
				<div class="box-row keep">
					{#if next && next.what !== 'done'}
						<Button
							type="button"
							variant="primary"
							disabled={resting}
							aria-describedby="d-doing"
							onclick={tapNext}
						>
							{TAP[next.what]}
						</Button>
					{/if}
					<Button type="button" onclick={() => (picking = true)}>Add a stop</Button>
				</div>
			</section>
			<p class="note">
				Kept on this phone, signal or not. Getting back opens it as a trip, to check over and save.
			</p>
		{/if}
	</div>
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
	.fc > :global(.add) {
		align-self: flex-start;
	}
	.keep {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 16px;
		background: var(--bgColor-muted);
	}
	.n {
		font-weight: 600;
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
	}
	.what {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.planned {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		align-self: stretch;
		padding: 4px 0;
	}
	.planned .lk-b {
		flex: 0 0 auto;
		white-space: nowrap;
	}
	/* What can be done with a place: link-styled buttons. */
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
	.when {
		margin-top: 4px;
	}
	.ahead {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 4px;
	}
	.clock {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.big {
		font-family: var(--fontStack-monospace);
		font-size: 40px;
		font-weight: 600;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	.big small {
		font-size: 20px;
		color: var(--fgColor-muted);
	}
	.since {
		font: inherit;
		color: var(--fgColor-accent);
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
	}
	.since:hover {
		text-decoration: underline;
	}
	.move {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 8px;
	}
	.move-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.move-row .ti {
		flex: 1 1 8rem;
		width: auto;
	}
	.note {
		margin-top: 12px;
	}
</style>
