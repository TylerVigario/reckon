<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Top from '#lib/Top.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { Decimal } from '#lib/decimal.ts';
	import { forInput } from '#lib/currency.ts';
	import { day } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import { readProblem } from '#lib/json.ts';
	import {
		creditOn,
		creditTotals,
		creditsOf,
		parseCreditNote,
		type Credit
	} from '#lib/credit-note-fields.ts';
	import type { PageProps } from './$types';

	/**
	 * WRITING A CREDIT NOTE against a sent invoice (#lib/credit-note-fields):
	 * how much of each line's price it gives back, with the tax on that, then
	 * why. As it is typed the page says what it gives back, of the price and of
	 * the tax, what the invoice then owes, and where the rest of it goes.
	 *
	 * There is no draft: it is issued as it is saved, numbered and fixed, and
	 * its link handed on as an invoice's is, to the phone's share sheet or the
	 * clipboard; its own screen has the link to share again. Online only. The
	 * id it is made with keeps a save sent twice from issuing it twice.
	 */
	let { data }: PageProps = $props();
	const i = $derived(data.invoice);
	const clientUuid = crypto.randomUUID();

	let reason = $state('');
	let typed = $state<Record<string, string>>({});
	let errors = $state<Record<string, string>>({});
	let why = $state('');
	let issuing = $state(false);
	/** Which of the two was pressed: it spins, and the other waits. */
	let issuingBy = $state<'share' | 'copy' | null>(null);

	// The lines with something of their price left to give back.
	const shown = $derived(data.lines.filter((l) => Decimal.from(l.price_left).gt('0')));
	const isMoney = (v: string) => /^\d+(\.\d+)?$/.test(v);

	// What it gives back as typed: each amount that reads as one, and is no
	// more than is left of its line. The endpoint works it out again.
	const credits = $derived.by((): Credit[] => {
		const parts = shown.flatMap((line) => {
			const v = (typed[line.id] ?? '').trim();
			return isMoney(v) && Decimal.from(v).gt('0') && !Decimal.from(v).gt(line.price_left)
				? [{ line, amount: v }]
				: [];
		});
		return creditsOf(parts, data.rounding, data.places);
	});
	const taxOf = $derived(new Map(credits.map((c) => [c.invoice_line_id, c.tax])));
	const totals = $derived(creditTotals(credits, data.places));
	// First on what this invoice owes; the rest is their credit.
	const here = $derived(Decimal.min(Decimal.from(totals.total), Decimal.from(i.owed)));
	const thenOwes = $derived(Decimal.from(i.owed).sub(here).toFixed(data.places));
	const rest = $derived(Decimal.from(totals.total).sub(here));

	/**
	 * Issues it, then hands the link on: to the phone's share sheet, or to the
	 * clipboard. Either can be refused by the browser once issuing has taken a
	 * moment, and then the credit note's own screen has the link to share.
	 */
	async function issue(hand: 'share' | 'copy') {
		why = '';
		const lines = shown.map((l) => ({ invoice_line_id: l.id, amount: typed[l.id] ?? '' }));
		const fields = { reason, lines };
		const asked = parseCreditNote(fields, data.lines, data.room, data.rounding, data.places);
		errors = asked.errors;
		if (!asked.value) return;
		issuing = true;
		issuingBy = hand;
		const r = await fetch(`/api/invoices/${i.id}/credit-notes`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...fields, client_uuid: clientUuid })
		}).catch(() => null);
		if (!r) {
			issuing = false;
			why = 'Not issued — no connection.';
			return;
		}
		if (!r.ok) {
			issuing = false;
			const p = await readProblem(r);
			if (p.errors) errors = p.errors;
			else why = p.detail ?? 'It wasn’t issued.';
			return;
		}
		const made = (await r.json()) as { id: string; link: string };
		let handed = '';
		try {
			if (hand === 'share' && navigator.share) {
				await navigator.share({ title: `Credit note for ${i.number}`, url: made.link });
				handed = 'shared';
			} else {
				await navigator.clipboard.writeText(made.link);
				handed = 'copied';
			}
		} catch {
			// Cancelled, or not allowed: it is issued either way.
		}
		await goto(resolve(`/credit-notes/[id]?link=${handed || 'issued'}`, { id: made.id }), {
			refreshAll: true
		});
	}
</script>

{#snippet wrong(key: string, id: string)}
	{#if errors[key]}
		<p class="fc-e row-e" id="{id}-e"><Octicon name="alert" />{errors[key]}</p>
	{/if}
{/snippet}

<Top
	title="Credit note"
	sub="{i.number} · {i.who}"
	back={resolve('/invoices/[id]', { id: i.id })}
	backLabel={i.number}
/>

<div class="pad">
	<form class="stack" onsubmit={(e) => e.preventDefault()} novalidate>
		<section class="box" aria-labelledby="lines-h">
			<div class="box-h">
				<h2 class="box-t" id="lines-h">{i.number}’s lines</h2>
				<Label variant="secondary">Sent {day(i.issued_on)}</Label>
			</div>
			{#each shown as l (l.id)}
				{const key = $derived(creditOn(l.id))}
				<div class="box-row place">
					<label class="what" for="c-{l.id}">
						<span class="n">{l.description}</span>
						<span class="sub">
							Billed {money(l.amount)}{l.price_left !== l.amount
								? ` · ${money(l.price_left)} left`
								: ''}{Number(taxOf.get(l.id) ?? 0) > 0
								? ` · gives back ${money(taxOf.get(l.id) ?? '0')} tax`
								: ''}
						</span>
					</label>
					<input
						id="c-{l.id}"
						class="ti amt"
						inputmode="decimal"
						autocomplete="off"
						placeholder="0"
						bind:value={typed[l.id]}
						aria-invalid={errors[key] ? 'true' : undefined}
						aria-describedby={errors[key] ? `c-${l.id}-e` : undefined}
					/>
					<Button
						type="button"
						size="small"
						aria-label="All of {l.description}"
						onclick={() => (typed[l.id] = forInput(l.price_left))}
					>
						All
					</Button>
					{@render wrong(key, `c-${l.id}`)}
				</div>
			{:else}
				<p class="box-row muted">Every line is given back.</p>
			{/each}
			{#if errors.credited}
				<p class="box-row fc-e"><Octicon name="alert" />{errors.credited}</p>
			{/if}
		</section>

		<section class="box" aria-labelledby="sum-h">
			<div class="box-h"><h2 class="box-t" id="sum-h">What it comes to</h2></div>
			<div class="box-row line">
				<span class="what"><span class="n">Price</span></span>
				<span class="v">{money(totals.price)}</span>
			</div>
			<div class="box-row line">
				<span class="what"><span class="n">Tax</span></span>
				<span class="v">{money(totals.tax)}</span>
			</div>
			<div class="box-row line tot">
				<span class="what"><span class="n">Gives back</span></span>
				<span class="v">{money(totals.total)}</span>
			</div>
			<div class="box-row line">
				<span class="what">
					<span class="n">{i.number} then owes</span>
					<span class="sub">It owes {money(i.owed)} now</span>
				</span>
				<span class="v">{money(thenOwes)}</span>
			</div>
			{#if rest.gt('0')}
				<div class="box-row line">
					<span class="what">
						<span class="n">Their credit</span>
						<span class="sub">
							{Number(data.othersOwe) > 0
								? 'Goes on what else they owe, the oldest first'
								: 'Goes on their next invoice as it’s sent'}
						</span>
					</span>
					<span class="v">{money(rest.toFixed(data.places))}</span>
				</div>
			{/if}
		</section>

		<section class="box" aria-labelledby="why-h">
			<div class="box-h"><h2 class="box-t" id="why-h">Why</h2></div>
			<div class="box-row form">
				<div class="fc">
					<label class="fc-l" for="c-why">Reason<span aria-hidden="true"> *</span></label>
					<textarea
						id="c-why"
						class="ti"
						rows="3"
						maxlength="500"
						required
						bind:value={reason}
						aria-invalid={errors.reason ? 'true' : undefined}
						aria-describedby="c-why-s{errors.reason ? ' c-why-e' : ''}"></textarea>
					<p class="fc-s" id="c-why-s">The client sees it.</p>
					{@render wrong('reason', 'c-why')}
				</div>
			</div>
		</section>

		{#if why}
			<Banner variant="critical" title={why} />
		{/if}
		<div class="acts">
			<Button
				variant="primary"
				type="button"
				disabled={!shown.length || (issuing && issuingBy !== 'share')}
				onclick={() => issue('share')}
				loading={issuing && issuingBy === 'share'}
				loadingAnnouncement="Issuing the credit note"
			>
				Issue — share the link
			</Button>
			<Button
				type="button"
				disabled={!shown.length || (issuing && issuingBy !== 'copy')}
				onclick={() => issue('copy')}
				loading={issuing && issuingBy === 'copy'}
				loadingAnnouncement="Issuing the credit note"
			>
				Issue — copy the link
			</Button>
		</div>
		<p class="note">
			It’s issued as it’s saved, with the next number, and can’t be changed after. One issued by
			mistake is voided.
		</p>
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
	.place,
	.line {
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
		width: 7.5em;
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
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
</style>
