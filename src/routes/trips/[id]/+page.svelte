<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import Top from '#lib/Top.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import {
		clock,
		dated,
		miles,
		names,
		quantity,
		radius,
		secondsAsHours,
		took
	} from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { goto, refreshAll } from '$app/navigation';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import { findTrip, waitingCount, type QueuedTrip } from '#lib/queue.ts';
	import { onMount } from 'svelte';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import { Decimal } from '#lib/decimal.ts';
	import { paysWhat } from '#lib/pay-words.ts';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';

	let { data }: PageProps = $props();

	// house_to_a and the rest say what a leg IS; this says it in words.
	const RULE: Record<string, string> = {
		house_to_a: 'base → A, caused by A',
		a_to_b: 'A → B, caused by B',
		b_to_house: 'B → base, caused by B',
		round_trip: 'out and back, one client',
		split: 'shared, split between them',
		chosen: 'given by hand',
		unassigned: 'nobody asked for it'
	};

	const saved = $derived(
		data.trip.round_trips && data.trip.billed
			? Decimal.from(data.trip.round_trips).sub(data.trip.billed)
			: null
	);

	const title = $derived(
		[data.trip.stops ?? 'Trip', data.stops.length > 1 ? `${data.stops.length} stops` : null]
			.filter(Boolean)
			.join(' · ')
	);
	// A stop is its site, or the address two clients share, or somewhere else;
	// under it, who it was for.
	type StopRow = (typeof data.stops)[number];
	const placeOf = (s: StopRow) =>
		s.clients.length > 1 ? (s.street ?? s.site) : (s.site ?? s.address ?? 'Unrecorded');
	const forWhom = (s: StopRow) =>
		s.clients.length === 0
			? s.address
				? "The business's own errand"
				: null
			: s.clients
					.map((c) =>
						[s.clients.length > 1 ? c.site : null, c.asked_there ? 'asked once there' : null]
							.filter(Boolean)
							.reduce((line, x) => `${line} · ${x}`, c.name)
					)
					.join('\n');
	const odometer = $derived(
		data.trip.odometer_start && data.trip.odometer_end
			? `odometer ${quantity(data.trip.odometer_start)} → ${quantity(data.trip.odometer_end)}`
			: null
	);
	let problem = $state('');
	// A change to this trip made on this phone and not yet arrived (#lib/queue).
	let changed = $state<QueuedTrip | null>(null);
	let waiting = $state(0);
	onMount(() => {
		void findTrip(data.trip.id).then(
			(q) => (changed = q ?? null),
			() => {}
		);
		void waitingCount().then(
			(n) => (waiting = n),
			() => {}
		);
	});
	// Removing asks first: it cannot be undone, and it takes with it what the
	// trip would bill the client and what it owes the vehicle's owner.
	let removing = $state(false);
	let working = $state(false);
	// Everyone in it, whoever drove first.
	const aboard = $derived(names([data.trip.driver ?? 'whoever drove', ...data.trip.riders]));
	const goesWith = $derived(
		[
			data.trip.billed === null || Decimal.from(data.trip.billed).isZero()
				? null
				: `${money(data.trip.billed)} not yet billed to the client`,
			data.trip.owner && data.trip.paid && !Decimal.from(data.trip.paid).isZero()
				? `${money(data.trip.paid)} owed to ${data.trip.owner} for the vehicle`
				: null,
			data.trip.drive?.billed && !Decimal.from(data.trip.drive.billed).isZero()
				? `${money(data.trip.drive.billed)} of drive time not yet billed`
				: null,
			data.trip.drive?.paid && !Decimal.from(data.trip.drive.paid).isZero()
				? `${money(data.trip.drive.paid)} owed to ${aboard} for the drive`
				: null
		].filter(Boolean)
	);

	async function remove() {
		problem = '';
		working = true;
		const r = await fetch(`/api/trips/${data.trip.id}`, { method: 'DELETE' }).catch(() => null);
		if (!r?.ok) {
			working = false;
			removing = false;
			problem = r
				? ((await readProblem(r)).detail ?? 'Not removed.')
				: 'Not removed — no connection.';
			return;
		}
		await goto(resolve('/trips'));
	}

	// What it was driven in, named or put right once the rest of it stands: the
	// server gives the vehicles only while it can be.
	let naming = $state(false);
	let vehicle = $state('');
	let why = $state('');
	function name() {
		vehicle = data.trip.vehicle_id ?? '';
		why = '';
		naming = true;
	}
	async function saveVehicle() {
		if (!vehicle) return void (why = 'Choose what it was driven in.');
		why = '';
		working = true;
		const r = await fetch(`/api/trips/${data.trip.id}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ fields: { vehicle_id: vehicle } })
		}).catch(() => null);
		if (r?.ok) {
			await refreshAll();
			naming = false;
		} else {
			const p = r ? await readProblem(r) : null;
			why = p
				? (Object.values(p.errors ?? {})[0] ?? p.detail ?? 'Not saved.')
				: 'Not saved — no connection.';
		}
		working = false;
	}

	// Each time as the clock read it where the trip was driven.
	const at = (t: Date | string | null) => (t ? clock(t, data.trip.zone ?? 'UTC') : null);
	const stay = (s: StopRow) =>
		[
			at(s.arrived_at) && `Got there ${at(s.arrived_at)}`,
			at(s.departed_at) && `left ${at(s.departed_at)}`
		]
			.filter(Boolean)
			.join(', ');
	// How each of them was paid for the drive.
	type Aboard = NonNullable<typeof data.trip.drive>['people'][number];
	const drove = (p: Aboard) => {
		if (p.withheld) return 'What it pays them is theirs to see';
		if (p.paid === null) return 'No time rule on Drive time reaches them';
		if (!p.rule) return "By each leg's own rule";
		const w = paysWhat(p.rule, { money, unitPrice });
		return `${w.v} ${w.x}`;
	};

	// Whose the vehicle is, and how its miles were paid.
	const whose = $derived(data.trip.owner ? `${data.trip.owner}'s` : "The business's");
	const how = $derived.by(() => {
		const t = data.trip;
		if (!t.owner) return "It is the business's, whoever drove it";
		if (t.withheld) return 'What it pays them is theirs to see';
		if (t.paid === null) return 'No vehicle rule reaches them';
		if (!t.rule) return "By each leg's own rule";
		const w = paysWhat(t.rule, { money, unitPrice });
		return `${w.v} ${w.x}, each leg`;
	});
	// What can still be said of a trip that otherwise stays as it was.
	const butVehicle = $derived(
		data.vehicles?.length ? ' Its vehicle can change until its miles are paid.' : ''
	);
	const sub = $derived(
		[
			dated(data.trip.travelled_on),
			aboard,
			`${miles(data.trip.miles)} driven`,
			data.trip.drive ? took(data.trip.drive.seconds) : null
		]
			.filter(Boolean)
			.join(' · ')
	);
</script>

<Top {title} {sub} back={resolve('/trips')} backLabel="Trips">
	{#snippet actions()}
		{#if data.trip.changeable && !data.trip.invoiced && !data.trip.paid_for}
			<LinkButton size="small" href={resolve('/trips/[id]/change', { id: data.trip.id })}>
				Change
			</LinkButton>
		{/if}
	{/snippet}
</Top>

<OfflineBanner asOf={data.as_of} {waiting} />

<div class="pad">
	{#if problem}
		<Banner variant="critical" title={problem} />
	{/if}
	{#if changed?.refused}
		<Banner
			variant="critical"
			title="A change made on this phone was not sent: {Object.values(
				changed.refused.errors ?? {}
			)[0] ?? changed.refused.detail}"
		/>
		<div class="acts">
			<LinkButton
				variant="primary"
				href={resolve(`/trips/new?fix=${encodeURIComponent(data.trip.id)}`)}
			>
				Fix it
			</LinkButton>
		</div>
	{:else if changed}
		<Banner
			title="Changed on this phone, and sent when there is a signal. This is the trip as it was before."
		/>
	{/if}

	{#if data.trip.billed !== null}
		<div class="state">
			<Label variant={data.trip.invoiced ? 'success' : 'secondary'}>
				{data.trip.invoiced ? 'Invoiced' : data.trip.on_draft ? 'On a draft' : 'Not yet billed'}
			</Label>
			<span class="muted">
				{money(data.trip.billed)} for {miles(data.trip.miles)}{data.trip.drive?.billed
					? `, and ${money(data.trip.drive.billed)} for ${secondsAsHours(data.trip.drive.seconds, 'allotted')} of driving${data.trip.drive.heads > 1 ? `, for ${data.trip.drive.heads}` : ''}`
					: ''}{data.trip.free
					? data.trip.free.all
						? ` · Free: within ${radius(data.trip.free.radius)}`
						: ` · ${miles(data.trip.free.miles)} of it free, within ${radius(data.trip.free.radius)}`
					: ''}{saved !== null && saved.gt(0)
					? ` · ${money(saved.toString())} less than a round trip to each`
					: ''}
			</span>
		</div>
	{/if}

	<section class="box" aria-labelledby="in-h">
		<div class="box-h">
			<h2 class="box-t" id="in-h">Driven in</h2>
			{#if data.vehicles?.length}
				<Button type="button" size="small" onclick={name}>
					{data.trip.vehicle ? 'Change vehicle' : 'Name vehicle'}
				</Button>
			{/if}
		</div>
		<div class="box-row line">
			<span class="what">
				{#if data.trip.vehicle}
					<span class="n">{data.trip.vehicle}</span>
					<span class="sub">{[whose, odometer].filter(Boolean).join(' · ')}</span>
				{:else}
					<span class="n">Not recorded</span>
					<span class="sub">Its miles pay back whoever owns it, once it is named</span>
					{#if data.vehicles?.length === 0}
						<span class="sub">
							{#if data.user?.access === 'full'}
								No vehicles yet. <a href={resolve('/settings/vehicles/new')}>Add one</a> to name it.
							{:else}
								No vehicles yet. Someone with Full adds one in Settings, under Vehicles.
							{/if}
						</span>
					{/if}
				{/if}
			</span>
			{#if data.trip.vehicle_retired_on}<Label variant="secondary">Retired</Label>{/if}
			{#if !data.trip.vehicle}<Label variant="attention">No vehicle</Label>{/if}
		</div>
		<div class="box-row line">
			<span class="what">
				<span class="n">{data.trip.driver ?? 'Whoever drove'}, driving</span>
				<span class="sub">
					{data.trip.riders.length ? `With ${names(data.trip.riders)}` : 'Nobody else in it'}
				</span>
			</span>
		</div>
	</section>

	<section class="box" aria-labelledby="stops-h">
		<div class="box-h"><h2 class="box-t" id="stops-h">Stops, in order</h2></div>
		<div class="box-row">
			<ol class="tl" aria-labelledby="stops-h">
				<li class="tl-i">
					<span class="tl-b" aria-hidden="true"></span>
					<span class="tl-m">
						<span class="n">{data.trip.start_address ?? 'Base'}</span>
						{#if at(data.trip.departed_at)}<span class="sub">
								Left {at(data.trip.departed_at)}
							</span>{/if}
					</span>
				</li>
				{#each data.stops as s (s.seq)}
					{const who = $derived(forWhom(s))}
					<li class="tl-i">
						<span class="tl-b" aria-hidden="true"></span>
						<span class="tl-m">
							<span class="n">{placeOf(s)}</span>
							{#if who}<span class="sub det">{who}</span>{/if}
							{#if stay(s)}<span class="sub">{stay(s)}</span>{/if}
						</span>
					</li>
				{/each}
				<li class="tl-i">
					<span class="tl-b" aria-hidden="true"></span>
					<span class="tl-m">
						<span class="n">{data.trip.end_address ?? 'Base'}</span>
						{#if at(data.trip.arrived_at)}<span class="sub">
								Got back {at(data.trip.arrived_at)}
							</span>{/if}
					</span>
				</li>
			</ol>
		</div>
	</section>

	<section class="box" aria-labelledby="legs-h">
		<div class="box-h"><h2 class="box-t" id="legs-h">Legs, to whoever caused them</h2></div>
		{#each data.legs as l (l.id)}
			<div class="box-row line">
				<span class="what">
					<span class="n">{l.who ?? 'Nobody'}</span>
					<span class="sub">{l.rule ? RULE[l.rule] : 'no rule recorded'}</span>
					{#if l.free}<span class="sub">Free: within {radius(l.free)}</span>{/if}
					{#if l.seconds !== null && l.who && !data.offline}
						<span class="sub">
							{money(l.value)} for {miles(l.miles)} · {money(l.timeValue)} for {took(l.seconds)}
						</span>
					{/if}
				</span>
				{#if !l.who}<Label variant="attention">Unassigned</Label>{/if}
				<span class="fig">
					{#if data.offline}
						<span class="v">{miles(l.miles)}</span>
					{:else}
						<span class={['v', { mut: !l.who }]}>
							{l.who
								? money(
										l.value === null || (l.seconds !== null && l.timeValue === null)
											? null
											: Decimal.from(l.value)
													.add(l.timeValue ?? '0')
													.toString()
									)
								: '—'}
						</span>
					{/if}
					<span class="sub">
						{miles(l.miles)}{l.seconds !== null ? ` · ${took(l.seconds)}` : ''}
					</span>
				</span>
			</div>
		{/each}
		<div class="box-row line tot">
			<span class="what">
				<span class="n">{data.offline ? 'Driven' : 'Driven, and billed'}</span>
			</span>
			<span class="fig">
				{#if data.offline}
					<span class="v">{miles(data.trip.miles)}</span>
				{:else}
					<span class="v">
						{money(
							Decimal.from(data.trip.billed ?? '0')
								.add(data.trip.drive?.billed ?? '0')
								.toString()
						)}
					</span>
				{/if}
				<span class="sub">
					{miles(data.trip.miles)}{data.trip.drive ? ` · ${took(data.trip.drive.seconds)}` : ''}
				</span>
			</span>
		</div>
		{#if !data.trip.drive}
			<p class="box-row sub none">
				Drive time not recorded: no drive has both its times, so its time bills and pays nothing.
			</p>
		{/if}
	</section>

	{#if (data.trip.vehicle || data.trip.drive) && !data.offline}
		<section class="box" aria-labelledby="paid-h">
			<div class="box-h"><h2 class="box-t" id="paid-h">What it pays</h2></div>
			{#each data.trip.drive?.people ?? [] as p (p.id)}
				<div class="box-row line">
					<span class="what">
						<span class="n">
							{p.name || 'Whoever drove'}, for {p.drove ? 'driving' : 'riding along'}
						</span>
						<span class="sub">{drove(p)}</span>
					</span>
					{#if p.paid === null && !p.withheld}<Label variant="attention">No rule</Label>{/if}
					<span class="fig">
						<span class={['v', { mut: p.withheld }]}>{p.withheld ? '—' : money(p.paid)}</span>
					</span>
				</div>
			{/each}
			{#if data.trip.vehicle}
				<div class="box-row line">
					<span class="what">
						<span class="n">{data.trip.owner ?? 'Nobody'}, for the {data.trip.vehicle}</span>
						<span class="sub">{how}</span>
					</span>
					{#if data.trip.paid === null && !data.trip.withheld && data.trip.owner}<Label
							variant="attention"
						>
							No rule
						</Label>{/if}
					<span class="fig">
						<span class={['v', { mut: !data.trip.owner || data.trip.withheld }]}>
							{data.trip.owner && !data.trip.withheld ? money(data.trip.paid) : '—'}
						</span>
					</span>
				</div>
			{/if}
			<!-- What the business kept is Full's to see (#lib/access). -->
			{#if data.user?.access === 'full'}
				<div class="box-row line tot">
					<span class="what">
						<span class="n">Kept</span>
						{#if !data.trip.vehicle && data.trip.paid === null}
							<span class="sub">Not known until its vehicle is named</span>
						{/if}
					</span>
					<span class="fig"><span class="v">{money(data.trip.kept)}</span></span>
				</div>
			{/if}
		</section>
	{/if}

	{#if data.trip.note}
		<section class="box" aria-labelledby="note-h">
			<div class="box-h"><h2 class="box-t" id="note-h">What it was for</h2></div>
			<div class="box-row">{data.trip.note}</div>
		</section>
	{/if}

	{#if data.offline}
		<p class="note">What it bills, and what it pays, needs a connection.</p>
	{/if}
	{#if data.trip.invoiced}
		<p class="note">It is on an invoice, so it stays as it was billed.{butVehicle}</p>
	{:else if data.trip.paid_for}
		<p class="note">It is in a payment, so it stays as it was paid.{butVehicle}</p>
	{:else if !data.trip.changeable}
		<p class="note">Someone else recorded it, so it is theirs to change.</p>
	{:else if !data.offline}
		<!-- Removing needs the server; a trip opened with no signal does not offer it. -->
		<div class="acts">
			<Button type="button" variant="danger" onclick={() => (removing = true)}>
				Remove this trip
			</Button>
		</div>
	{/if}
</div>

<Dialog
	open={removing}
	title="Remove this trip?"
	go="Remove it for good"
	going="Removing…"
	tone="danger"
	{working}
	ongo={remove}
	onclose={() => (removing = false)}
>
	<p>
		{miles(data.trip.miles)} driven on {dated(data.trip.travelled_on)}, with its stops and legs.{goesWith.length
			? ` It takes with it ${goesWith.join(' and ')}.`
			: ''} This cannot be undone.
	</p>
</Dialog>

<Dialog
	open={naming}
	title={data.trip.vehicle ? 'Change its vehicle' : 'Name its vehicle'}
	go="Save"
	going="Saving…"
	{working}
	ongo={saveVehicle}
	onclose={() => (naming = false)}
>
	<div class="fc">
		<label class="fc-l" for="t-vehicle">Driven in</label>
		<select
			id="t-vehicle"
			class="ti"
			bind:value={vehicle}
			aria-invalid={why ? 'true' : undefined}
			aria-describedby={why ? 't-vehicle-e t-vehicle-c' : 't-vehicle-c'}
		>
			{#if !data.trip.vehicle}<option value="">Not recorded</option>{/if}
			{#each data.vehicles ?? [] as v (v.id)}
				<option value={v.id}>
					{v.name} · {v.owner ? `${v.owner}’s` : 'the business’s'}{v.retired_on ? ' (retired)' : ''}
				</option>
			{/each}
		</select>
		{#if why}<p class="fc-e" id="t-vehicle-e"><Octicon name="alert" />{why}</p>{/if}
		<p class="fc-c" id="t-vehicle-c">
			Its miles pay back whoever owns it. What the client was billed stays as it is.
		</p>
	</div>
</Dialog>

<style>
	.state {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
	}
	.what {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		overflow-wrap: anywhere;
	}
	.n {
		font-weight: 600;
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
	}
	.det {
		white-space: pre-line;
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
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
</style>
