<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LabelGroup from '#lib/primer/LabelGroup.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Top from '#lib/Top.svelte';
	import { clock, day, elapsed, miles, names } from '#lib/format.ts';
	import { doingOf, driving, lastTap, type Driving } from '#lib/trip/driving.ts';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import { discardTrip, flush, tripsHeld, waitingCount, type QueuedTrip } from '#lib/queue.ts';
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';

	let { data }: PageProps = $props();

	// Trips recorded or changed on this phone and not yet arrived (#lib/queue):
	// waiting for a signal, or refused, with the server's reason, to be fixed
	// or let go.
	let onPhone = $state<QueuedTrip[]>([]);
	let waiting = $state(0);
	const read = async () => {
		onPhone = await tripsHeld().catch(() => []);
		waiting = await waitingCount().catch(() => 0);
	};
	// The trip being driven is the phone's own (#lib/trip/driving): read on
	// mount, and each second after, as Time reads its timers.
	let trip = $state<Driving | null>(null);
	let ready = $state(false);
	let now = $state(Date.now());
	// Back in signal with the list open, what waits goes, and the list says so.
	onMount(() => {
		void read();
		trip = driving();
		ready = true;
		const tick = setInterval(() => {
			now = Date.now();
			trip = driving();
		}, 1000);
		const back = () => void flush().then(read, read);
		addEventListener('online', back);
		return () => {
			clearInterval(tick);
			removeEventListener('online', back);
		};
	});
	// One tap does not let a trip go; a second, within a few seconds, does.
	let confirming = $state<string | null>(null);
	async function letGo(key: string) {
		if (confirming !== key) {
			confirming = key;
			setTimeout(() => {
				if (confirming === key) confirming = null;
			}, 4000);
			return;
		}
		confirming = null;
		await discardTrip(key).catch(() => {});
		await read();
	}
	const fix = (key: string) => resolve(`/trips/new?fix=${encodeURIComponent(key)}`);
	const shown = (q: QueuedTrip) =>
		[
			day(q.trip.shown.day),
			q.trip.shown.driver,
			q.trip.shown.miles ? miles(q.trip.shown.miles) : null,
			q.trip.trip_id ? 'a change to a saved trip' : null
		]
			.filter(Boolean)
			.join(' · ');

	// Built here rather than in the markup: an {#if} inside a sentence eats the
	// space in front of its separator, which reads as "Avery Lind· Harbor Light Dental".
	const detail = (t: {
		travelled_on: string;
		driver: string | null;
		riders: string[];
		vehicle: string | null;
		clients: string | null;
	}) =>
		[
			day(t.travelled_on),
			`${t.driver ?? 'unassigned'}${t.riders.length ? `, with ${names(t.riders)}` : ''}`,
			t.vehicle,
			t.clients
		]
			.filter(Boolean)
			.join(' · ');

	const title = (t: { stops: string | null; stop_count: number }) =>
		[t.stops ?? 'No stops recorded', t.stop_count > 1 ? `${t.stop_count} stops` : null]
			.filter(Boolean)
			.join(' · ');

	// The copy kept for no signal is the person's own trips still to put right
	// (#lib/offline-copy).
	const sub = $derived(
		[
			data.offline ? 'Yours, not yet billed' : data.totals?.month,
			`${data.totals?.trips ?? 0} ${Number(data.totals?.trips) === 1 ? 'trip' : 'trips'}`,
			miles(data.totals?.miles ?? '0')
		].join(' · ')
	);
</script>

<Top title="Trips" {sub}>
	{#snippet actions()}
		<LinkButton size="small" href={resolve('/trips/new')}>New</LinkButton>
	{/snippet}
</Top>

<OfflineBanner asOf={data.as_of} {waiting} />

<div class="pad">
	{#if ready && trip}
		<section class="box" aria-labelledby="drive-h">
			<div class="box-h">
				<h2 class="box-t" id="drive-h">Driving</h2>
				{#if trip.back !== undefined}<Label variant="attention">Not saved yet</Label>{/if}
			</div>
			<a class="box-row line" href={resolve('/trips/driving')}>
				<span class="what">
					<span class="n">{doingOf(trip)}</span>
					<span class="sub">Left {clock(trip.left, trip.zone)}</span>
				</span>
				{#if trip.back === undefined}
					<span class="fig">
						<span class="v">{elapsed(Math.max(0, Math.floor((now - lastTap(trip)) / 1000)))}</span>
					</span>
				{/if}
			</a>
		</section>
	{:else if ready}
		<section class="box" aria-labelledby="drive-h">
			<div class="blank">
				<h2 class="blank-h" id="drive-h">Not driving</h2>
				<p class="blank-d">
					A trip is kept on this phone as it is driven, signal or not, each time tapped as it
					happens.
				</p>
				<LinkButton variant="primary" href={resolve('/trips/driving')}>Start a trip</LinkButton>
			</div>
		</section>
	{/if}
	{#if onPhone.length}
		<section class="box" aria-labelledby="phone-h">
			<div class="box-h">
				<h2 class="box-t" id="phone-h">On this phone</h2>
				<span class="count">{onPhone.length}</span>
			</div>
			{#each onPhone as q (q.trip.key)}
				<div class={['box-row line', { held: q.refused }]}>
					<span class="what">
						<span class="n">{q.trip.shown.label || 'A trip'}</span>
						<span class="sub">{shown(q)}</span>
						{#if q.refused}
							<span class="sub bad">
								Not sent: {Object.values(q.refused.errors ?? {})[0] ?? q.refused.detail}
							</span>
						{/if}
					</span>
					{#if q.refused}
						<span class="acts">
							<LinkButton size="small" variant="primary" href={fix(q.trip.key)}>Fix</LinkButton>
							<Button type="button" size="small" variant="danger" onclick={() => letGo(q.trip.key)}>
								{confirming === q.trip.key ? 'Tap again to discard' : 'Discard'}
							</Button>
						</span>
					{:else}
						<Label variant="accent">Waiting to send</Label>
					{/if}
				</div>
			{/each}
		</section>
	{/if}
	{#each [{ key: 'unbilled', head: 'Unbilled', rows: data.unbilled }, { key: 'billed', head: 'Billed', rows: data.billed }] as group (group.key)}
		{#if group.rows.length}
			<section class="box" aria-labelledby="{group.key}-h">
				<div class="box-h">
					<h2 class="box-t" id="{group.key}-h">{group.head}</h2>
					<!-- The price opens the service it is the price of, for whoever may open it. -->
					{#if group.key === 'unbilled' && data.totals?.rate}
						{#if data.totals.rate_of && data.user?.access === 'full'}
							<a class="lk" href={resolve('/catalogue/services/[id]', { id: data.totals.rate_of })}>
								{unitPrice(data.totals.rate)} a mile
							</a>
						{:else}
							<span class="sub">{unitPrice(data.totals.rate)} a mile</span>
						{/if}
					{/if}
				</div>
				{#each group.rows as t (t.id)}
					<a class="box-row line" href={resolve('/trips/[id]', { id: t.id })}>
						<span class="what">
							<span class="n">{title(t)}</span>
							<span class="sub">{detail(t)}</span>
							{#if t.legs > 1}
								<span class="sub">One drive, {t.legs} legs</span>
								<LabelGroup as="span" class="labs">
									{#if t.balanced}
										<Label variant="success">Every mile assigned</Label>
									{:else}
										<Label variant="attention">Some miles assigned to nobody</Label>
									{/if}
								</LabelGroup>
							{/if}
						</span>
						<span class="fig">
							{#if t.value !== null}<span class="v">{money(t.value)}</span>{/if}
							<span class="sub">{miles(t.miles)}</span>
						</span>
					</a>
				{/each}
			</section>
		{/if}
	{/each}

	{#if data.offline}
		<p class="note">
			{data.user?.access === 'field'
				? 'Older trips, billed ones, and what any of them bill, need a connection.'
				: 'Older trips, billed ones, everyone else’s, and what any of them bill, need a connection.'}
		</p>
	{:else if data.unbilled.length === 0 && data.billed.length === 0}
		<section class="box" aria-labelledby="none-h">
			<div class="blank">
				<h2 class="blank-h" id="none-h">No trips this month</h2>
				<p class="blank-d">
					A trip is each drive for work: where it went, and whom each leg was for.
				</p>
				<LinkButton variant="primary" href={resolve('/trips/new')}>New trip</LinkButton>
			</div>
		</section>
	{/if}
</div>

<style>
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
	}
	.held {
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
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
	.sub.bad {
		color: var(--fgColor-danger);
	}
	.what :global(.labs) {
		margin-top: 4px;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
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
</style>
