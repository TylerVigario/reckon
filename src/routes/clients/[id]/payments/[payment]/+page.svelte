<script lang="ts">
	import Top from '#lib/Top.svelte';
	import ActionMenu from '#lib/ActionMenu.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { forInput } from '#lib/currency.ts';
	import { clock, dated, datedAt, day, names } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { money } from '#lib/money.svelte.ts';
	import { parsePlacements, paymentSaid, placedOn, spread } from '#lib/payment-fields.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import { goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	/**
	 * A PAYMENT FROM A CLIENT, as recorded, which stands: called by how it came
	 * and its reference, the day it came in under that; the invoices it was
	 * placed on and what is left of it as their credit; then what came in, a
	 * note, and who entered it.
	 *
	 * What is left is placed on their sent invoices that are owed, in a dialog
	 * holding each with what to place on it, spread already over the oldest
	 * first. One recorded by mistake is taken off from its menu, asking first:
	 * the invoices it was placed on are owed it again, and its history keeps
	 * what it was.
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
	const menu = $derived([
		{ label: 'Take it off', danger: true, onselect: (): void => void (asking = true) }
	]);

	// PLACING WHAT IS LEFT, on their invoices that are owed.
	let placing = $state(false);
	let parts = $state<Record<string, string>>({});
	let errors = $state<Record<string, string>>({});
	let saving = $state(false);
	function startPlacing() {
		const { placed } = spread(p.left, data.owed);
		parts = Object.fromEntries(data.owed.map((i) => [i.id, forInput(placed.get(i.id) ?? '')]));
		errors = {};
		placing = true;
	}
	async function place() {
		const rows = data.owed.map((i) => ({ invoice_id: i.id, amount: parts[i.id] ?? '' }));
		const parsed = parsePlacements(rows, p.left, new Map(data.owed.map((i) => [i.id, i.owed])));
		errors = parsed.errors;
		if (!parsed.value) return;
		if (!parsed.value.length) {
			errors = { placed: 'An amount on an invoice, to place it there.' };
			return;
		}
		saving = true;
		const r = await fetch(`/api/clients/${c.slug}/payments/${p.id}/placements`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ left: p.left, placements: parsed.value })
		}).catch(() => null);
		saving = false;
		if (!r?.ok) {
			const b = r ? await readProblem(r) : null;
			if (b?.errors) errors = b.errors;
			else
				errors = { placed: b ? (b.detail ?? 'It wasn’t placed.') : 'Not placed — no connection.' };
			return;
		}
		placing = false;
		await refreshAll();
	}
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
					<span class="sub">
						{data.owed.length
							? `${names(data.owed.map((i) => i.number))} ${data.owed.length === 1 ? 'is' : 'are'} owed`
							: 'Nothing of theirs is owed yet'}
					</span>
				</span>
				<span class="v">{money(p.left)}</span>
			</div>
			{#if data.owed.length}
				<div class="box-row acts">
					<button type="button" class="btn sm" onclick={startPlacing}>Place it</button>
				</div>
			{/if}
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
			<span class="kv-v"
				><span
					>{p.entered_by} · {datedAt(p.entered_at, personalZone())}, {clock(
						p.entered_at,
						personalZone()
					)}</span
				></span
			>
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
			? `, and ${names(data.placed.map((x) => x.number))} ${data.placed.length === 1 ? 'is' : 'are'} owed what it paid on ${data.placed.length === 1 ? 'it' : 'them'} again`
			: ''}. Its history keeps what it was.
	</p>
</Dialog>

<Dialog
	open={placing}
	title="Place {money(p.left)}"
	go="Place it"
	going="Placing it"
	working={saving}
	ongo={place}
	onclose={() => (placing = false)}
>
	<p>Spread over the oldest first. Change any; what is not placed stays their credit.</p>
	<div class="parts">
		{#each data.owed as i (i.id)}
			<div class="place">
				<label class="what" for="p-{i.id}">
					<span class="n">{i.number}</span>
					<span class="sub">Sent {day(i.issued_on)} · owes {money(i.owed)}</span>
				</label>
				<input
					id="p-{i.id}"
					class="ti amt"
					inputmode="decimal"
					autocomplete="off"
					placeholder="0"
					bind:value={parts[i.id]}
					aria-invalid={errors[placedOn(i.id)] ? 'true' : undefined}
					aria-describedby={errors[placedOn(i.id)] ? `p-${i.id}-e` : undefined}
				/>
				{#if errors[placedOn(i.id)]}
					<p class="fc-e row-e" id="p-{i.id}-e">
						<Octicon name="alert" />{errors[placedOn(i.id)]}
					</p>
				{/if}
			</div>
		{/each}
	</div>
	{#if errors.placed}<p class="fc-e"><Octicon name="alert" />{errors.placed}</p>{/if}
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
	.acts {
		display: flex;
		gap: 8px;
	}
	.parts {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.place {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}
	.amt {
		flex: 0 0 auto;
		width: 8.5em;
		text-align: right;
		font-family: var(--fontStack-monospace);
	}
	.row-e {
		flex: 1 0 100%;
		margin: 0;
	}
</style>
