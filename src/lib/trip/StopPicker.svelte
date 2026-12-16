<script lang="ts">
	import Button from '#lib/primer/Button.svelte';
	import { tick, untrack } from 'svelte';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { focusFirstInvalid } from '#lib/work-fields.ts';
	import { miles as milesOf } from '#lib/format.ts';
	import type { DrivingChoices } from '#lib/server/trip-choices.ts';
	import type { StopPlace } from './draft.ts';

	/**
	 * The next place on a trip: one of a client's sites -- with any other
	 * client's at the same address, one stop and one drive -- or an address,
	 * for a client or the business's own errand. The trip form adds it to the
	 * trip being written down (#lib/trip/TripForm), and the Driving screen to
	 * the one being driven (#routes/trips/driving).
	 */
	let {
		entities,
		sites,
		onadd,
		oncancel,
		backLabel = 'Back to the trip'
	}: {
		entities: DrivingChoices['entities'];
		sites: DrivingChoices['sites'];
		onadd: (stop: StopPlace) => void;
		oncancel: () => void;
		backLabel?: string;
	} = $props();

	const nameOf = (entityId: string) => entities.find((e) => e.id === entityId)?.name ?? '';
	const siteOf = (siteId: string | null) => sites.find((s) => s.id === siteId) ?? null;
	// One address, written one way, so two clients' sites in one building are one place.
	const addressOf = (s: { street: string; city: string; postcode: string }) =>
		`${s.street.trim()}, ${s.city.trim()} ${s.postcode.trim()}`.toLowerCase().replace(/\s+/g, ' ');
	const street = (s: { street: string; city: string }) => `${s.street}, ${s.city}`;

	const withSites = $derived(entities.filter((e) => sites.some((s) => s.entity_id === e.id)));
	let mode = $state<'site' | 'address'>('site');
	// Opens on the first client with a site, and the first of theirs.
	let pickClient = $state<string | null>(untrack(() => withSites[0]?.id ?? null));
	let pickSite = $state<string | null>(
		untrack(() => sites.find((s) => s.entity_id === pickClient)?.id ?? null)
	);
	let pickAddress = $state('');
	let pickFor = $state<string>('');
	let alsoAdded = $state<string[]>([]);
	/** Why the stop cannot be added, by the field to say it under. */
	let errors = $state<Record<string, string>>({});
	let stopForm = $state<HTMLFormElement | null>(null);
	const refuse = async (found: Record<string, string>) => {
		errors = found;
		await tick();
		focusFirstInvalid(stopForm);
	};
	const sitesOf = $derived(sites.filter((s) => s.entity_id === pickClient));
	/** Other clients' sites at the address of the one picked: one stop, one drive. */
	const alsoHere = $derived.by(() => {
		const picked = siteOf(pickSite);
		if (!picked) return [];
		const at = addressOf(picked);
		return sites.filter((s) => s.entity_id !== picked.entity_id && addressOf(s) === at);
	});
	function pickedClient() {
		pickSite = sites.find((s) => s.entity_id === pickClient)?.id ?? null;
		alsoAdded = [];
	}
	function addStop(e: SubmitEvent) {
		e.preventDefault();
		const key = crypto.randomUUID();
		if (mode === 'site') {
			const site = siteOf(pickSite);
			if (!site) return void refuse({ site: 'Which of their sites.' });
			const others = alsoHere.filter((s) => alsoAdded.includes(s.id));
			return onadd({
				key,
				siteId: site.id,
				address: null,
				visits: [site, ...others].map((s) => ({
					entityId: s.entity_id,
					siteId: s.id,
					askedThere: false
				}))
			});
		}
		if (!pickAddress.trim()) return void refuse({ address: 'Where it was.' });
		onadd({
			key,
			siteId: null,
			address: pickAddress.trim(),
			visits: pickFor ? [{ entityId: pickFor, siteId: null, askedThere: false }] : []
		});
	}
</script>

{#snippet wrong(key: string)}
	{#if errors[key]}<p class="fc-e" id="t-{key}-e"><Octicon name="alert" />{errors[key]}</p>{/if}
{/snippet}

<Top title="Add a stop" sub="The next place on this trip" />
<div class="pad">
	<form class="box form" novalidate onsubmit={addStop} bind:this={stopForm}>
		<div class="box-row fields">
			<fieldset class="fc">
				<legend class="fc-l">The stop</legend>
				<label class="rad">
					<input type="radio" name="s-mode" value="site" bind:group={mode} />
					<span class="rad-t">A client’s site</span>
				</label>
				<label class="rad">
					<input type="radio" name="s-mode" value="address" bind:group={mode} />
					<span class="rad-t">Somewhere else</span>
				</label>
			</fieldset>
			{#if mode === 'site'}
				<div class="fc">
					<label class="fc-l" for="s-client">Client</label>
					<select id="s-client" class="ti" bind:value={pickClient} onchange={pickedClient}>
						{#each withSites as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
					</select>
				</div>
				<div class="fc">
					<label class="fc-l" for="s-site">Site</label>
					<select
						id="s-site"
						class="ti"
						bind:value={pickSite}
						onchange={() => (alsoAdded = [])}
						aria-invalid={errors.site ? 'true' : undefined}
						aria-describedby={errors.site ? 't-site-e' : undefined}
					>
						{#each sitesOf as st (st.id)}<option value={st.id}>{st.label}</option>{/each}
					</select>
					{#if errors.site}
						{@render wrong('site')}
					{:else if siteOf(pickSite)?.round_trip_miles}
						<p class="fc-c">
							{milesOf(siteOf(pickSite)!.round_trip_miles, 'distance')} there and back from the base.
						</p>
					{/if}
				</div>
				{#if alsoHere.length}
					<fieldset class="fc">
						<legend class="fc-l">Here too</legend>
						<p class="fc-c">Working for more than one in a visit is one drive.</p>
						{#each alsoHere as st (st.id)}
							<label class="chk">
								<input
									type="checkbox"
									checked={alsoAdded.includes(st.id)}
									onchange={(e) =>
										(alsoAdded = e.currentTarget.checked
											? [...alsoAdded, st.id]
											: alsoAdded.filter((x) => x !== st.id))}
								/>
								<span>
									<span class="chk-t">{nameOf(st.entity_id)}</span>
									<span class="chk-c">Their {st.label}, at {street(st)}</span>
								</span>
							</label>
						{/each}
					</fieldset>
				{/if}
			{:else}
				<div class="fc">
					<label class="fc-l" for="s-address">Address</label>
					<input
						id="s-address"
						class="ti"
						autocomplete="off"
						placeholder="Home Depot, 1610 E Main St, Woodland"
						bind:value={pickAddress}
						aria-invalid={errors.address ? 'true' : undefined}
						aria-describedby={errors.address ? 't-address-e' : undefined}
					/>
					{@render wrong('address')}
				</div>
				<div class="fc">
					<label class="fc-l" for="s-for">For</label>
					<select id="s-for" class="ti" bind:value={pickFor} aria-describedby="s-for-c">
						<option value="">Nobody, the business’s own errand</option>
						{#each entities as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
					</select>
					<p class="fc-c" id="s-for-c">
						A stop for a client’s job is theirs, as their site would be. One for the business is
						nobody’s, and its miles are kept off every invoice.
					</p>
				</div>
			{/if}
		</div>
		<div class="box-row keep">
			<Button variant="primary">Add the stop</Button>
			<Button type="button" onclick={oncancel}>{backLabel}</Button>
		</div>
	</form>
</div>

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
</style>
