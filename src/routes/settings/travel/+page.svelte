<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import IconButton from '#lib/primer/IconButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Top from '#lib/Top.svelte';
	import Detail from '#lib/Detail.svelte';
	import Day from '#lib/Day.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import PriceForm from '#lib/service/PriceForm.svelte';
	import RadiusForm from '#lib/trip/RadiusForm.svelte';
	import { names, radius } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { unitPrice } from '#lib/money.svelte.ts';
	import { parseField } from '#lib/settings-fields.ts';
	import type { PageProps } from './$types';

	/**
	 * Where trips start and end -- the business's address, changed on Business
	 * -- what a mile is charged at and what an hour of driving is, Mileage's and
	 * Drive time's dated prices, each set here in a dialog
	 * (#lib/service/PriceForm), and how a trip's legs are put to the clients
	 * they were driven for, changed in place (#lib/Detail). The free radius,
	 * how near the base travel bills nothing, is set in a dialog too
	 * (#lib/trip/RadiusForm).
	 */
	let { data }: PageProps = $props();
	const o = $derived(data.operator);
	/** Which rate the dialog is setting: Mileage's or Drive time's. */
	let pricing = $state<'mile' | 'hour' | null>(null);
	let form = $state<PriceForm>();
	let saving = $state(false);
	let radiusing = $state(false);
	let radiusForm = $state<RadiusForm>();
	let radiusSaving = $state(false);
	/** How far a radius reaches: "15 miles", or "None". */
	const reach = (miles: string | null) => (miles === null ? 'None' : radius(miles));
	/** The vehicles that bill as a service: "Transit van’s own", a retired one said so. */
	const whose = (vehicles: readonly { name: string; retired_on: string | null }[]) =>
		`${names(vehicles.map((v) => (v.retired_on ? `${v.name} (retired)` : v.name)))}’s own`;
	// A radius can be taken back until the day it starts has passed: a
	// scheduled one at a tap, one started today -- which already frees today's
	// trips -- once asked (api/settings/radius/[id]).
	type Radius = { id: string; effective_from: string; miles: string | null };
	let takingRadius = $state<Radius | null>(null);
	let takingBack = $state(false);
	let problem = $state('');
	async function takeBack(r: Radius) {
		problem = '';
		takingBack = true;
		const res = await fetch(`/api/settings/radius/${r.id}`, { method: 'DELETE' }).catch(() => null);
		takingBack = false;
		takingRadius = null;
		if (!res?.ok)
			problem = res
				? ((await readProblem(res)).detail ?? 'That was not taken back.')
				: 'Not taken back — no connection.';
		else await refreshAll();
	}
	const priced = $derived(
		pricing === 'hour'
			? { id: data.drive.id, name: data.drive.name, current: data.drive.current }
			: { id: data.mileage.id, name: data.mileage.name, current: data.current }
	);
</script>

<Top
	title="Travel"
	sub="Where trips start, how near is free, and what a mile and an hour of driving are charged at"
	back={resolve('/settings')}
	backLabel="Settings"
/>

<div class="pad">
	<section class="box" aria-labelledby="base-h">
		<div class="box-h"><h2 class="box-t" id="base-h">Base</h2></div>
		<div class="box-row kv">
			<span class="kv-l">Trips start and end at</span>
			<span class="kv-v">
				<span>
					{#if o?.address}{o.address}{:else}<span class="muted">No address yet</span>{/if}
				</span>
				<span class="kv-s">The business’s address</span>
			</span>
			<span class="kv-end">
				<IconButton
					as="a"
					icon="pencil"
					variant="invisible"
					href={resolve('/settings/business')}
					aria-label="Change it on Business"
				/>
			</span>
		</div>
	</section>

	<section class="box" aria-labelledby="radius-h">
		<div class="box-h">
			<h2 class="box-t" id="radius-h">Free radius</h2>
			<Button type="button" size="small" onclick={() => (radiusing = true)}>
				{data.radius.current || data.radius.scheduled.length ? 'Change' : 'Set a radius'}
			</Button>
		</div>
		{#if data.radius.current}
			<div class="box-row line">
				<span class="what">
					<span class="n">Current</span>
					<span class="sub">From <Day iso={data.radius.current.effective_from} /></span>
				</span>
				<span class="fig">
					<span class="v">{reach(data.radius.current.miles)}</span><span class="sub">
						{data.radius.current.miles === null ? 'every trip bills' : 'one way'}
					</span>
				</span>
				{#if data.radius.current.effective_from === data.today}
					<span class="acts">
						<Button type="button" size="small" onclick={() => (takingRadius = data.radius.current)}>
							Take back
						</Button>
					</span>
				{/if}
			</div>
		{/if}
		{#each data.radius.scheduled as r (r.id)}
			<div class="box-row line">
				<span class="what">
					<span class="n">Scheduled</span>
					<span class="sub">Takes over <Day iso={r.effective_from} /></span>
				</span>
				<Label variant="accent">Scheduled</Label>
				<span class="fig">
					<span class="v">{reach(r.miles)}</span><span class="sub">
						{r.miles === null ? 'every trip bills' : 'one way'}
					</span>
				</span>
				<span class="acts">
					<Button type="button" size="small" disabled={takingBack} onclick={() => takeBack(r)}>
						Take back
					</Button>
				</span>
			</div>
		{/each}
		{#if !data.radius.current && !data.radius.scheduled.length}
			<div class="box-row line">
				<span class="what">
					<span class="n">None</span>
					<span class="sub">Every trip bills all it drove, however near the base.</span>
				</span>
			</div>
		{:else}
			<p class="box-row sub">
				What a trip drives for a site within it, by half the site’s round trip, bills nothing:
				neither its miles nor its time.
			</p>
		{/if}
		{#each data.radius.earlier as r (r.id)}
			<div class="box-row line">
				<span class="what">
					<span class="n">Earlier</span>
					<span class="sub">
						From <Day iso={r.effective_from} />, still on every trip driven under it
					</span>
				</span>
				<span class="fig"><span class="v">{reach(r.miles)}</span></span>
			</div>
		{/each}
	</section>
	{#if problem}<p class="fc-e">{problem}</p>{/if}
	<Dialog
		open={takingRadius !== null}
		title="Take back {takingRadius ? reach(takingRadius.miles).toLowerCase() : ''}?"
		go="Take back"
		going="Taking back…"
		working={takingBack}
		tone="danger"
		ongo={() => takingRadius && takeBack(takingRadius)}
		onclose={() => (takingRadius = null)}
	>
		<p>
			It has been in force since today. Today’s trips not yet billed go back to the radius before
			it, if there was one. It isn’t kept anywhere: to have it again, it is entered again.
		</p>
	</Dialog>
	<Dialog
		open={radiusing}
		title={data.radius.current ? 'Change the free radius' : 'Set a free radius'}
		go="Save radius"
		going="Saving…"
		working={radiusSaving}
		ongo={() => void radiusForm?.save()}
		onclose={() => (radiusing = false)}
	>
		{#if radiusing}
			<RadiusForm
				bind:this={radiusForm}
				onsaving={(busy) => (radiusSaving = busy)}
				today={data.today}
				preset={data.radius.current}
				onsaved={async () => {
					radiusing = false;
					await refreshAll();
				}}
			/>
		{/if}
	</Dialog>
	<section class="box" aria-labelledby="rate-h">
		<div class="box-h">
			<h2 class="box-t" id="rate-h">{data.mileage.name}</h2>
			<Button type="button" size="small" onclick={() => (pricing = 'mile')}>
				{data.current ? 'Change' : 'Set a rate'}
			</Button>
		</div>
		{#each data.rates as r (r.id)}
			<div class="box-row line">
				<span class="what">
					<span class="n">{r.state === 'scheduled' ? 'Scheduled' : 'Current'}</span>
					<span class="sub">
						Every vehicle that names no service of its own · {r.state === 'scheduled'
							? 'takes over'
							: 'from'}
						<Day iso={r.effective_from} />
					</span>
				</span>
				{#if r.state === 'scheduled'}<Label variant="accent">Scheduled</Label>{/if}
				<span class="fig">
					<span class="v">{unitPrice(r.rate)}</span><span class="sub">a mile</span>
				</span>
			</div>
		{/each}
		{#if !data.rates.length}
			<div class="box-row line">
				<span class="what">
					<span class="n">Not priced</span>
					<span class="sub">
						Trips are recorded all the same, and their miles bill once {data.mileage.name} has a rate.
					</span>
				</span>
				<Label variant="attention">No rate</Label>
			</div>
		{/if}
		<a class="box-row line" href={resolve('/catalogue/services/[id]', { id: data.mileage.id })}>
			<span class="what">
				<span class="n">A client’s own rate</span>
				<span class="sub">On {data.mileage.name}’s Prices, with the rest of its prices</span>
			</span>
		</a>
		{#if data.earlier}
			<a
				class="box-row line"
				href={resolve('/catalogue/services/[id]/history', { id: data.mileage.id })}
			>
				<span class="what">
					<span class="n">Earlier rates</span>
					<span class="sub">
						{data.earlier} no longer in force, still priced on every line billed under them
					</span>
				</span>
			</a>
		{/if}
	</section>

	{#if data.others.length}
		<section class="box" aria-labelledby="others-h">
			<div class="box-h"><h2 class="box-t" id="others-h">Other rates a mile</h2></div>
			{#each data.others as o (o.id)}
				<a class="box-row line" href={resolve('/catalogue/services/[id]', { id: o.id })}>
					<span class="what">
						<span class="n">{o.name}</span>
						<span class="sub">
							{o.vehicles.length
								? whose(o.vehicles)
								: 'No vehicle names it: a trip bills as it when it is chosen'}{#if o.scheduled}
								· {unitPrice(o.scheduled.rate)} from <Day iso={o.scheduled.effective_from} />{/if}
						</span>
					</span>
					{#if o.current}
						<span class="fig">
							<span class="v">{unitPrice(o.current.rate)}</span><span class="sub">a mile</span>
						</span>
					{:else}
						<Label variant="attention">No rate</Label>
					{/if}
				</a>
			{/each}
			<a class="box-row line" href={resolve('/settings/vehicles')}>
				<span class="what">
					<span class="n">Which a vehicle bills as</span>
					<span class="sub">On the vehicle’s own page, in Vehicles</span>
				</span>
			</a>
		</section>
	{/if}

	<section class="box" aria-labelledby="drive-h">
		<div class="box-h">
			<h2 class="box-t" id="drive-h">Drive time</h2>
			<Button type="button" size="small" onclick={() => (pricing = 'hour')}>
				{data.drive.current ? 'Change' : 'Set a rate'}
			</Button>
		</div>
		{#each data.drive.rates as r (r.id)}
			<div class="box-row line">
				<span class="what">
					<span class="n">{r.state === 'scheduled' ? 'Scheduled' : 'Current'}</span>
					<span class="sub">
						{data.drive.name} · {r.state === 'scheduled' ? 'takes over' : 'from'}
						<Day iso={r.effective_from} />{Number(r.additional_rate) > 0
							? ` · +${unitPrice(r.additional_rate)} for each other person`
							: ''}
					</span>
				</span>
				{#if r.state === 'scheduled'}<Label variant="accent">Scheduled</Label>{/if}
				<span class="fig">
					<span class="v">{unitPrice(r.rate)}</span><span class="sub">an hour</span>
				</span>
			</div>
		{:else}
			<div class="box-row line">
				<span class="what">
					<span class="n">Not priced</span>
					<span class="sub">
						A trip’s recorded time is kept all the same, and pays everyone in it; it bills once {data
							.drive.name} has a rate.
					</span>
				</span>
				<Label variant="attention">No rate</Label>
			</div>
		{/each}
		<a class="box-row line" href={resolve('/catalogue/services/[id]', { id: data.drive.id })}>
			<span class="what">
				<span class="n">A client’s own rate, and what driving pays</span>
				<span class="sub">On {data.drive.name}’s Prices and Pay</span>
			</span>
		</a>
		{#if data.drive.earlier}
			<a
				class="box-row line"
				href={resolve('/catalogue/services/[id]/history', { id: data.drive.id })}
			>
				<span class="what">
					<span class="n">Earlier rates</span>
					<span class="sub">
						{data.drive.name} · {data.drive.earlier} no longer in force, still priced on every line billed
						under them
					</span>
				</span>
			</a>
		{/if}
	</section>

	<Dialog
		open={pricing !== null}
		title={priced.current ? `Change ${priced.name}’s rate` : `Set ${priced.name}’s rate`}
		go="Save rate"
		going="Saving…"
		working={saving}
		ongo={() => void form?.save()}
		onclose={() => (pricing = null)}
	>
		{#if pricing}
			{#key pricing}
				<PriceForm
					bind:this={form}
					onsaving={(busy) => (saving = busy)}
					serviceId={priced.id}
					unit={pricing}
					clients={data.clients}
					today={data.today}
					preset={priced.current}
					onsaved={async () => {
						pricing = null;
						await refreshAll();
					}}
				/>
			{/key}
		{/if}
	</Dialog>

	<section class="box" aria-labelledby="legs-h">
		<div class="box-h"><h2 class="box-t" id="legs-h">Legs</h2></div>
		<Detail
			name="mileage_assignment"
			label="Each leg"
			value={o?.mileage_assignment ?? 'actual'}
			options={[
				{ value: 'actual', label: 'Goes to whoever caused it' },
				{ value: 'round_trip_per_client', label: 'A full round trip for each client' }
			]}
			endpoint="/api/settings"
			validate={parseField}
			onsaved={() => refreshAll()}
		>
			{#snippet caption()}Never more miles are billed than were driven.{/snippet}
		</Detail>
	</section>
</div>

<style>
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		min-height: 56px;
		box-sizing: border-box;
	}
	.what {
		/* Narrow enough that a label and its figure stay beside it at phone width. */
		flex: 1 1 7rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.n {
		font-weight: 600;
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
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
	.acts {
		flex: 1 0 100%;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.fc-e {
		margin: 0;
	}
</style>
