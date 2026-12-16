<script lang="ts">
	import Top from '#lib/Top.svelte';
	import ActionMenu, { type ActionMenuItem } from '#lib/primer/ActionMenu.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { clock, dated, datedAt, names } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { money } from '#lib/money.svelte.ts';
	import { paymentSaid } from '#lib/payment-fields.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	/**
	 * A PAYMENT FROM A CLIENT, as recorded, which stands: called by how it came
	 * and its reference, the day it came in under that; the invoices it was
	 * placed on and what is left of it as their credit, which goes on their
	 * next invoice as it is sent (#lib/server/client-credit); then what came
	 * in, a note, and who entered it.
	 *
	 * One recorded by mistake is taken off from its menu, asking first: the
	 * invoices it was placed on are owed it again, less what else they have of
	 * credit, and its history keeps what it was.
	 */
	let { data }: PageProps = $props();
	const c = $derived(data.client);
	const p = $derived(data.payment);
	const list = $derived(resolve('/clients/[id]', { id: c.slug }));
	const credit = $derived(Number(p.left) > 0);

	let problem = $state('');

	// TAKING IT OFF, asked first.
	let asking = $state(false);
	let working = $state(false);
	async function takeOff() {
		working = true;
		problem = '';
		const r = await fetch(`/api/clients/${c.slug}/payments/${p.id}`, { method: 'DELETE' }).catch(
			() => null
		);
		working = false;
		asking = false;
		if (!r?.ok) {
			const b = r ? await readProblem(r) : null;
			problem = b ? (b.detail ?? 'It wasn’t taken off.') : 'Not taken off — no connection.';
			return;
		}
		await goto(list);
	}
	const menu = $derived<ActionMenuItem[]>([
		{ label: 'Take it off', variant: 'danger', onselect: (): void => void (asking = true) }
	]);
</script>

{#snippet actions()}
	<ActionMenu label="Actions for this payment" items={menu} />
{/snippet}

<Top
	title={paymentSaid(p.method, p.reference)}
	sub="{c.name} · {dated(p.received_on)}"
	back={list}
	backLabel={c.name}
	{actions}
/>

<div class="pad">
	{#if problem}
		<div class="banner crit" role="alert">
			<Octicon name="alert" />
			<div class="banner-m"><p class="banner-t">{problem}</p></div>
		</div>
	{/if}

	<section class="box" aria-labelledby="placed-h">
		<div class="box-h"><h2 class="box-t" id="placed-h">Placed on</h2></div>
		{#each data.placed as x (x.invoice_id)}
			<a class="box-row line" href={resolve('/invoices/[id]', { id: x.invoice_id })}>
				<span class="what"><span class="n">{x.number}</span></span>
				<span class="v">{money(x.amount)}</span>
			</a>
		{:else}
			<p class="box-row muted">No invoice yet.</p>
		{/each}
		{#if credit}
			<div class="box-row line tot">
				<span class="what">
					<span class="n">Left as their credit</span>
					<span class="sub">Goes on their next invoice as it’s sent</span>
				</span>
				<span class="v">{money(p.left)}</span>
			</div>
		{/if}
	</section>

	<section class="box" aria-labelledby="pay-h">
		<div class="box-h"><h2 class="box-t" id="pay-h">Payment</h2></div>
		<div class="box-row kv">
			<span class="kv-l">Received</span>
			<span class="kv-v"><span class="fig">{money(p.gross)}</span></span>
		</div>
		{#if p.note}
			<div class="box-row kv">
				<span class="kv-l">Note</span>
				<span class="kv-v"><span>{p.note}</span></span>
			</div>
		{/if}
		<div class="box-row kv">
			<span class="kv-l">Entered</span>
			<span class="kv-v">
				<span>
					{p.entered_by} · {datedAt(p.entered_at, personalZone())}, {clock(
						p.entered_at,
						personalZone()
					)}
				</span>
			</span>
		</div>
	</section>

	<p class="note">
		A payment is not changed once it is recorded. One recorded by mistake is taken off, and entered
		again.
	</p>
</div>

<Dialog
	open={asking}
	title="Take the payment off?"
	go="Take it off"
	going="Taking it off"
	tone="danger"
	{working}
	ongo={takeOff}
	onclose={() => (asking = false)}
>
	<p>
		Recorded by mistake, it goes, as if it never was{data.placed.length
			? `, and ${names(data.placed.map((x) => x.number))} ${data.placed.length === 1 ? 'is' : 'are'} owed what it paid on ${data.placed.length === 1 ? 'it' : 'them'} again, less any credit of theirs`
			: ''}. Its history keeps what it was.
	</p>
</Dialog>

<style>
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
	}
	.what {
		flex: 1 1 0;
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
	.v,
	.fig {
		flex: 0 0 auto;
		font-family: var(--fontStack-monospace);
		font-weight: 600;
		color: var(--fgColor-default);
	}
	.tot {
		background: var(--bgColor-muted);
	}
</style>
