<script lang="ts">
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { NEW_CLIENT_FIELDS, PAYS_BY } from '#lib/client-fields.ts';
	import { parseAll } from '#lib/field-rules.ts';
	import { count } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { clientOpens } from '#lib/section-tabs.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	/**
	 * Adding a client, as Add contact adds a person: a Primer form, each label
	 * above its field, the one that must be filled in marked with an asterisk,
	 * and Add client at the bottom with Cancel beside it. A name is all a client
	 * needs; how long they have to pay and how they usually do can come now or
	 * later, from their Details. Adding them opens the client, where their sites
	 * and contacts are added.
	 */
	let { data }: PageProps = $props();
	const back = resolve('/clients');

	let name = $state('');
	let terms = $state('');
	let paysBy = $state('');
	let saving = $state(false);
	let errors = $state<Record<string, string>>({});
	let problem = $state('');

	async function add(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		const fields = { name, terms_days: terms, payment_method: paysBy };
		errors = parseAll(NEW_CLIENT_FIELDS, fields).errors;
		problem = '';
		if (Object.keys(errors).length) return;
		saving = true;
		const r = await fetch('/api/clients', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ fields })
		}).catch(() => null);
		if (!r?.ok) {
			saving = false;
			const p = r ? await readProblem(r) : null;
			if (p?.errors) errors = p.errors;
			else problem = p ? (p.detail ?? 'They weren’t added.') : 'Not added — no connection.';
			return;
		}
		const { slug } = (await r.json()) as { slug: string };
		await goto(clientOpens(slug, 'full'));
	}
</script>

{#snippet wrong(key: string)}
	{#if errors[key]}
		<p class="fc-e" id="n-{key}-e"><Octicon name="alert" />{errors[key]}</p>
	{/if}
{/snippet}

<Top title="Add client" {back} backLabel="Clients" />

<div class="pad">
	<form class="box" onsubmit={add} novalidate>
		<div class="box-row form">
			<div class="fc">
				<label class="fc-l" for="n-name">Name<span aria-hidden="true"> *</span></label>
				<input
					id="n-name"
					class="ti"
					autocomplete="off"
					required
					bind:value={name}
					aria-invalid={errors.name ? 'true' : undefined}
					aria-describedby={errors.name ? 'n-name-e' : undefined}
				/>
				{@render wrong('name')}
			</div>
			<div class="fc">
				<label class="fc-l" for="n-terms">Terms, in days</label>
				<input
					id="n-terms"
					class="ti"
					inputmode="numeric"
					autocomplete="off"
					bind:value={terms}
					aria-invalid={errors.terms_days ? 'true' : undefined}
					aria-describedby={errors.terms_days ? 'n-terms_days-e' : 'n-terms-c'}
				/>
				{#if errors.terms_days}
					{@render wrong('terms_days')}
				{:else}
					<p class="fc-c" id="n-terms-c">
						Days from the invoice date to when it is due. Empty follows the house default{data.defaultTerms ===
						null
							? ''
							: ` of ${count(data.defaultTerms, 'day')}`}.
					</p>
				{/if}
			</div>
			<div class="fc">
				<label class="fc-l" for="n-pays">Pays by</label>
				<select
					id="n-pays"
					class="ti"
					bind:value={paysBy}
					aria-invalid={errors.payment_method ? 'true' : undefined}
					aria-describedby={errors.payment_method ? 'n-payment_method-e' : 'n-pays-c'}
				>
					{#each PAYS_BY as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
				</select>
				{#if errors.payment_method}
					{@render wrong('payment_method')}
				{:else}
					<p class="fc-c" id="n-pays-c">How they usually settle.</p>
				{/if}
			</div>
		</div>
		<div class="box-row keep">
			<Button
				type="submit"
				variant="primary"
				loading={saving}
				loadingAnnouncement="Adding the client"
			>
				Add client
			</Button>
			<LinkButton href={back}>Cancel</LinkButton>
			{#if problem}
				<p class="fc-e"><Octicon name="alert" />{problem}</p>
			{/if}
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
</style>
