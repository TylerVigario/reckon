<script lang="ts">
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import { onMount } from 'svelte';
	import { enqueueDraft, flush, waitingCount } from '#lib/queue.ts';
	import { warm } from '#lib/warm.ts';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';

	let { data }: PageProps = $props();
	let client = $state(untrack(() => data.client ?? data.clients[0]?.id ?? ''));
	let saving = $state(false);
	let why = $state('');
	let waiting = $state(0);
	onMount(() => {
		void waitingCount().then(
			(n) => (waiting = n),
			() => {}
		);
	});

	/**
	 * Starts the draft on this phone, then sends what is waiting. With a signal
	 * it arrives at once, numbered, and its own screen opens; without one, the
	 * screen for a draft on this phone does, and it takes its number later.
	 */
	async function start(e: SubmitEvent) {
		e.preventDefault();
		const who = data.clients.find((c) => c.id === client);
		if (!who) {
			why = 'Which client.';
			return;
		}
		saving = true;
		why = '';
		const uuid = crypto.randomUUID();
		try {
			await enqueueDraft({ client_uuid: uuid, entity_id: who.id, who: who.name });
		} catch {
			why = 'This phone would not save the draft, so it is not started.';
			saving = false;
			return;
		}
		// A few seconds for the server to take it; no longer.
		await Promise.race([flush().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
		const r = await fetch(`/api/drafts?client_uuid=${encodeURIComponent(uuid)}`).catch(() => null);
		if (r?.ok) {
			const { id } = (await r.json()) as { id: string };
			// Started: the worker keeps it for no signal from now on.
			warm();
			await goto(resolve('/invoices/[id]', { id }));
		} else await goto(resolve(`/invoices/on-phone?draft=${encodeURIComponent(uuid)}`));
	}
</script>

<Top
	title="New draft"
	sub="An invoice to add lines to"
	back={resolve('/invoices')}
	backLabel="Invoices"
/>

<OfflineBanner asOf={data.as_of} {waiting} />

<div class="pad">
	<form class="box form" onsubmit={start}>
		<div class="box-row fields">
			<div class="fc">
				<label class="fc-l" for="n-client">For</label>
				<select id="n-client" name="entity_id" class="ti" bind:value={client}>
					{#each data.clients as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
				</select>
				{#if why}
					<p class="fc-e why"><Octicon name="alert" />{why}</p>
				{:else}
					<p class="fc-c">
						It takes the next invoice number when it reaches the server, and stays a draft until it
						is sent.
					</p>
				{/if}
			</div>
		</div>
		<div class="box-row keep">
			<Button
				variant="primary"
				disabled={!client}
				loading={saving}
				loadingAnnouncement="Starting the draft"
			>
				Start the draft
			</Button>
			<LinkButton href={resolve('/invoices')}>Cancel</LinkButton>
		</div>
	</form>
</div>

<style>
	.fields {
		padding: 16px;
	}
	.fc {
		max-width: 480px;
	}
	.keep {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
		padding: 16px;
		background: var(--bgColor-muted);
	}
</style>
