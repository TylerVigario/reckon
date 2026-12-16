<script lang="ts">
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { parseAll } from '#lib/field-rules.ts';
	import { VEHICLE_FIELDS } from '#lib/vehicle-fields.ts';
	import { vehicleWords } from '#lib/pay-words.ts';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import { readProblem } from '#lib/json.ts';
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';
	/**
	 * A vehicle, added: what it is called, whose it is, which decides who its
	 * miles pay, not who drives it, and never changes; and, where the business
	 * has more than Mileage, what its miles bill as.
	 */
	let { data }: PageProps = $props();

	let name = $state('');
	// Whoever is adding it, as most vehicles are somebody's own; null is the business's.
	let owner = $state<string | null>(
		untrack(() => (data.people.some((p) => p.id === data.me) ? data.me : null))
	);
	/** What its miles bill as: '' for Mileage, as naming none is. */
	let bills = $state('');
	const mileage = $derived(data.services.find((s) => s.reckons_own === 'mileage'));
	let saving = $state(false);
	let problem = $state('');
	/** Who each choice of owner its miles pay, on what they bill as, said under it. */
	const pays = (id: string | null, name: string | null) =>
		vehicleWords(
			name,
			id ? (data.terms[id] ?? []).filter((t) => t.id === (bills || mileage?.id)) : [],
			{ money, unitPrice }
		);
	const back = resolve('/settings/vehicles');

	async function add() {
		const fields = { name, owner_id: owner ?? '', mile_service_id: bills };
		const local = parseAll(VEHICLE_FIELDS, fields).errors;
		problem = local.name ?? local.owner_id ?? local.mile_service_id ?? '';
		if (problem) return;
		saving = true;
		const r = await fetch('/api/vehicles', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ fields })
		}).catch(() => null);
		saving = false;
		if (!r?.ok) {
			const p = r ? await readProblem(r) : null;
			problem = p
				? (p.errors?.name ??
					p.errors?.owner_id ??
					p.errors?.mile_service_id ??
					'That did not save.')
				: 'Not saved — no connection.';
			return;
		}
		await goto(back);
	}
</script>

<Top title="Add vehicle" {back} backLabel="Vehicles" />

<div class="pad">
	<form
		class="box"
		novalidate
		onsubmit={(e) => {
			e.preventDefault();
			void add();
		}}
	>
		<div class="box-row form">
			<div class="fc">
				<label class="fc-l" for="v-name">Name<span aria-hidden="true"> *</span></label>
				<input
					id="v-name"
					class="ti"
					autocomplete="off"
					required
					placeholder="What you call it"
					bind:value={name}
				/>
			</div>
			{#if data.services.length > 1}
				<div class="fc">
					<label class="fc-l" for="v-bills">Its miles bill as</label>
					<select id="v-bills" class="ti" bind:value={bills} aria-describedby="v-bills-c">
						{#each data.services as s (s.id)}
							<option value={s.reckons_own === 'mileage' ? '' : s.id}>{s.name}</option>
						{/each}
					</select>
					<p class="fc-c" id="v-bills-c">
						What its trips bill a mile at, unless a trip is given another, and what its owner is
						paid on.
					</p>
				</div>
			{/if}
			<fieldset class="fc">
				<legend class="fc-l">Whose</legend>
				{#each data.people as p (p.id)}
					<label class="rad">
						<input type="radio" name="owner" value={p.id} bind:group={owner} />
						<span>
							<span class="rad-t">{p.name}’s</span>
							<span class="rad-c">{pays(p.id, p.name)}</span>
						</span>
					</label>
				{/each}
				<label class="rad">
					<input type="radio" name="owner" value={null} bind:group={owner} />
					<span>
						<span class="rad-t">The business’s</span>
						<span class="rad-c">{pays(null, null)}</span>
					</span>
				</label>
				<p class="fc-c">It never changes: one that changes hands is retired and added again.</p>
			</fieldset>
		</div>
		<div class="box-row keep">
			<Button
				type="submit"
				variant="primary"
				loading={saving}
				loadingAnnouncement="Adding the vehicle"
			>
				Add vehicle
			</Button>
			<LinkButton href={back}>Cancel</LinkButton>
			{#if problem}<p class="fc-e"><Octicon name="alert" />{problem}</p>{/if}
		</div>
	</form>
</div>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 20px;
		padding: 16px;
	}
	.fc {
		max-width: 440px;
	}
	.keep {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 16px;
		background: var(--bgColor-muted);
	}
	.keep .fc-e {
		flex: 1 0 100%;
	}
</style>
