<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import { dated, day } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import { paymentSaid } from '#lib/payment-fields.ts';
	import { PERIOD_WORD } from '#lib/agreement-periods.ts';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	/**
	 * A client's Overview, Full's alone (#lib/access): each agreement running
	 * for them, the client's own or a site's, with what its period under way
	 * has used of what it covers (#lib/agreement-periods); their latest
	 * invoices, and recording a payment of them; and the credit they have,
	 * which goes on their next invoice as it is sent, with each payment and
	 * credit note that left some -- each a box of its own.
	 */
	let { data }: PageProps = $props();
	const c = $derived(data.client);
</script>

<section class="box" aria-labelledby="ret-h">
	<div class="box-h">
		<h2 class="box-t" id="ret-h">Retainers</h2>
		<LinkButton size="small" href="{resolve('/catalogue/agreements/new')}?client={c.slug}">
			New agreement
		</LinkButton>
	</div>
	{#each data.agreements as ag (ag.id)}
		<a class="box-row" href={resolve('/catalogue/agreements/[id]', { id: ag.id })}>
			<span class="what">
				<span class="n">{ag.site ?? 'The whole client'}</span>
				<span class="sub">
					{!ag.covers
						? 'Covers no service yet'
						: ag.started
							? `This ${PERIOD_WORD[ag.interval]}: ${ag.covers}`
							: `From ${dated(ag.starts_on)}: ${ag.covers}`}
				</span>
			</span>
			{#if ag.given}<Label variant="success">
					Given freely this {PERIOD_WORD[ag.interval]}
				</Label>{/if}
			<span class="fig">
				<span class="v">{money(ag.price)}</span>
				<span class="sub">a {PERIOD_WORD[ag.interval]}</span>
			</span>
		</a>
	{:else}
		<p class="box-row muted">No agreement is running.</p>
	{/each}
</section>

<section class="box" aria-labelledby="inv-h">
	<div class="box-h">
		<h2 class="box-t" id="inv-h">Latest invoices</h2>
		<LinkButton size="small" href={resolve('/clients/[id]/payments/new', { id: c.slug })}>
			Record a payment
		</LinkButton>
	</div>
	{#each data.recent as i (i.id)}
		<a class="box-row" href={resolve('/invoices/[id]', { id: i.id })}>
			<span class="what">
				<span class="n">{i.number}</span>
				<span class="sub">{i.status === 'draft' ? 'Draft, begun' : 'Sent'} {day(i.on)}</span>
			</span>
			<span class="fig"><span class="v">{money(i.gross)}</span></span>
		</a>
	{:else}
		<p class="box-row muted">Never invoiced.</p>
	{/each}
</section>

<section class="box" aria-labelledby="credit-h">
	<div class="box-h"><h2 class="box-t" id="credit-h">Credit</h2></div>
	{#each data.credits as p (p.id)}
		<a
			class="box-row"
			href={resolve('/clients/[id]/payments/[payment]', { id: c.slug, payment: p.id })}
		>
			<span class="what">
				<span class="n">{paymentSaid(p.method, p.reference)}</span>
				<span class="sub">Received {day(p.received_on)} · not all placed</span>
			</span>
			<span class="fig"><span class="v">{money(p.left)}</span></span>
		</a>
	{/each}
	{#each data.notesLeft as n (n.id)}
		<a class="box-row" href={resolve('/credit-notes/[id]', { id: n.id })}>
			<span class="what">
				<span class="n">Credit note {n.number}</span>
				<span class="sub">Issued {day(n.issued_on)} · not all placed</span>
			</span>
			<span class="fig"><span class="v">{money(n.left)}</span></span>
		</a>
	{/each}
	<div class={['box-row', { tot: data.credits.length + data.notesLeft.length > 0 }]}>
		<span class="what">
			<span class="n">Unapplied credit</span>
			<span class="sub">Goes on their next invoice as it’s sent</span>
		</span>
		<span class="fig">
			<span class={['v', { muted: Number(data.credit) === 0 }]}>{money(data.credit)}</span>
		</span>
	</div>
</section>

<style>
	.box-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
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
	.fig {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
		text-align: right;
	}
	.v {
		font-family: var(--fontStack-monospace);
		font-weight: 600;
	}
	.tot {
		background: var(--bgColor-muted);
	}
</style>
