<script lang="ts">
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { forInput } from '#lib/currency.ts';
	import { Decimal, sum } from '#lib/decimal.ts';
	import { day } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { money } from '#lib/money.svelte.ts';
	import { PAID_BY, parsePayment, parsePlacements, placedOn, spread } from '#lib/payment-fields.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';

	/**
	 * RECORDING A PAYMENT from a client, by hand: a cheque, cash or a transfer
	 * (#lib/payment-fields). The day it came in, how much, how -- the way they
	 * usually pay, chosen already -- its cheque number or the bank's reference,
	 * and a note; then where it is placed, on each of their sent invoices that
	 * are owed. As the amount is typed it is spread over them, the oldest first
	 * and the one it was entered from before them, each paid off before the
	 * next; any part can be changed. What is not placed is their credit, which
	 * goes on what else they owe, the oldest first, and then on each invoice as
	 * it is sent (#lib/server/client-credit).
	 *
	 * Online only: what an invoice owes is the server's to say as it is saved.
	 * The id it is made with keeps a save sent twice from recording it twice.
	 * It goes back to where it was entered from: the invoice, or the client.
	 */
	let { data }: PageProps = $props();
	const c = $derived(data.client);
	const back = $derived(
		data.from
			? resolve('/invoices/[id]', { id: data.from.id })
			: resolve('/clients/[id]', { id: c.slug })
	);
	const clientUuid = crypto.randomUUID();

	const owedOf = $derived(new Map(data.owed.map((i) => [i.id, i.owed])));
	const start = untrack(() =>
		data.from && data.owed[0]?.id === data.from.id ? forInput(data.owed[0].owed) : ''
	);

	let receivedOn = $state(untrack(() => data.today));
	let gross = $state(start);
	let method = $state(untrack(() => data.usual ?? ''));
	let reference = $state('');
	let note = $state('');
	let parts = $state<Record<string, string>>(untrack(() => spreadOver(start)));
	let errors = $state<Record<string, string>>({});
	let problem = $state('');
	let saving = $state(false);

	/** The amount, spread over the invoices in their order, as the fields show it. */
	function spreadOver(amount: string): Record<string, string> {
		const ok = /^\d+(\.\d+)?$/.test(amount.trim());
		const { placed } = spread(ok ? amount.trim() : '0', data.owed);
		return Object.fromEntries(data.owed.map((i) => [i.id, forInput(placed.get(i.id) ?? '')]));
	}
	const rows = $derived(data.owed.map((i) => ({ invoice_id: i.id, amount: parts[i.id] ?? '' })));
	const placedSoFar = $derived(
		sum(rows.map((r) => (/^\d+(\.\d+)?$/.test(r.amount.trim()) ? r.amount.trim() : '0')))
	);
	const left = $derived(
		/^\d+(\.\d+)?$/.test(gross.trim()) ? Decimal.from(gross.trim()).sub(placedSoFar) : null
	);
	const owedInAll = $derived(sum(data.owed.map((i) => i.owed)).toString());
	// Whether something they owe is not paid off by the parts typed: where what
	// is left goes first.
	const stillOwed = $derived(Decimal.from(owedInAll).gt(placedSoFar));

	async function record(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		const fields = { received_on: receivedOn, gross, method, reference, note };
		const asked = parsePayment(fields, data.today);
		const placed = asked.value ? parsePlacements(rows, asked.value.gross, owedOf) : null;
		errors = { ...asked.errors, ...(placed?.errors ?? {}) };
		problem = '';
		if (!placed?.value) return;
		saving = true;
		const r = await fetch(`/api/clients/${c.slug}/payments`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...fields, client_uuid: clientUuid, placements: placed.value })
		}).catch(() => null);
		if (!r?.ok) {
			saving = false;
			const p = r ? await readProblem(r) : null;
			if (p?.errors) errors = p.errors;
			else problem = p ? (p.detail ?? 'It wasn’t recorded.') : 'Not recorded — no connection.';
			return;
		}
		await goto(back);
	}
</script>

{#snippet wrong(key: string, id: string)}
	{#if errors[key]}
		<p class="fc-e" id="{id}-e"><Octicon name="alert" />{errors[key]}</p>
	{/if}
{/snippet}

<Top
	title="Record a payment"
	sub={c.name}
	{back}
	backLabel={data.from ? data.from.number : c.name}
/>

<div class="pad">
	<form class="stack" onsubmit={record} novalidate>
		<div class="box">
			<div class="box-row form">
				<div class="pair">
					<div class="fc">
						<label class="fc-l" for="r-on">Received on<span aria-hidden="true"> *</span></label>
						<input
							id="r-on"
							class="ti"
							type="date"
							max={data.today}
							required
							bind:value={receivedOn}
							aria-invalid={errors.received_on ? 'true' : undefined}
							aria-describedby={errors.received_on ? 'r-on-e' : undefined}
						/>
						{@render wrong('received_on', 'r-on')}
					</div>
					<div class="fc">
						<label class="fc-l" for="r-gross">Amount<span aria-hidden="true"> *</span></label>
						<input
							id="r-gross"
							class="ti"
							inputmode="decimal"
							autocomplete="off"
							required
							bind:value={gross}
							oninput={() => (parts = spreadOver(gross))}
							aria-invalid={errors.gross ? 'true' : undefined}
							aria-describedby={errors.gross ? 'r-gross-e' : undefined}
						/>
						{@render wrong('gross', 'r-gross')}
					</div>
				</div>
				<div class="pair">
					<div class="fc">
						<label class="fc-l" for="r-how">How<span aria-hidden="true"> *</span></label>
						<select
							id="r-how"
							class="ti"
							required
							bind:value={method}
							aria-invalid={errors.method ? 'true' : undefined}
							aria-describedby={errors.method ? 'r-how-e' : undefined}
						>
							{#if !data.usual}<option value="">Choose…</option>{/if}
							{#each PAID_BY as p (p.value)}<option value={p.value}>{p.label}</option>{/each}
						</select>
						{@render wrong('method', 'r-how')}
					</div>
					<div class="fc">
						<label class="fc-l" for="r-ref">
							{method === 'cheque' ? 'Cheque number' : 'Reference'}
						</label>
						<input
							id="r-ref"
							class="ti"
							autocomplete="off"
							bind:value={reference}
							aria-invalid={errors.reference ? 'true' : undefined}
							aria-describedby={errors.reference ? 'r-ref-e' : undefined}
						/>
						{@render wrong('reference', 'r-ref')}
					</div>
				</div>
				<div class="fc">
					<label class="fc-l" for="r-note">Note</label>
					<input
						id="r-note"
						class="ti"
						autocomplete="off"
						bind:value={note}
						aria-invalid={errors.note ? 'true' : undefined}
						aria-describedby={errors.note ? 'r-note-e' : undefined}
					/>
					{@render wrong('note', 'r-note')}
				</div>
			</div>
		</div>

		<section class="box" aria-labelledby="placed-h">
			<div class="box-h">
				<h2 class="box-t" id="placed-h">Placed on</h2>
				<span class="sub" id="owed-c">
					{data.owed.length ? `${money(owedInAll)} owed` : 'Nothing owed'}
				</span>
			</div>
			{#each data.owed as i (i.id)}
				<div class="box-row place">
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
			{:else}
				<p class="box-row muted">No invoice of theirs is owed.</p>
			{/each}
			<div class="box-row place tot">
				<span class="what">
					<span class="n">Left as their credit</span>
					<span class="sub">
						{stillOwed
							? 'Goes on what else they owe, the oldest first'
							: 'Goes on their next invoice as it’s sent'}
					</span>
				</span>
				<span class="v">{left === null ? '—' : money(left.toString())}</span>
			</div>
			{#if errors.placed}
				<p class="box-row fc-e"><Octicon name="alert" />{errors.placed}</p>
			{/if}
			<div class="box-row keep">
				<Button
					type="submit"
					variant="primary"
					loading={saving}
					loadingAnnouncement="Recording the payment"
				>
					Record payment
				</Button>
				<LinkButton href={back}>Cancel</LinkButton>
				{#if problem}<p class="fc-e"><Octicon name="alert" />{problem}</p>{/if}
			</div>
		</section>
	</form>
</div>

<style>
	.stack {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.form {
		display: flex;
		flex-direction: column;
		gap: 20px;
		padding: 16px;
	}
	.fc {
		max-width: 440px;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 20px;
		max-width: 440px;
	}
	.place {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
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
	.v {
		flex: 0 0 auto;
		font-family: var(--fontStack-monospace);
		font-weight: 600;
	}
	.tot {
		background: var(--bgColor-muted);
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
