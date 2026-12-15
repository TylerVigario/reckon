<script lang="ts">
	import { dated } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import Octicon from '#lib/Octicon.svelte';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();

	const f = $derived(data.from);
	const n = $derived(data.note);
</script>

<svelte:head>
	<title>Credit note {n.number} from {f.name}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<!-- The client's, whoever opens it, as their invoice's page is: no shell, and
     nothing of how the work was done. -->
<main>
	<header class="from">
		{#if data.logo}<img class="logo" src="/operator/logo" alt="" />{/if}
		<div class="from-m">
			<strong>{f.name}</strong>
			{#if f.address}<span>{f.address}</span>{/if}
			{#if f.phone || f.email}<span>{[f.phone, f.email].filter(Boolean).join(' · ')}</span>{/if}
		</div>
	</header>

	<div class="head">
		<h1>Credit note {n.number}</h1>
		<p>To {n.to}</p>
		<p class="muted">
			Dated {dated(n.issued_on)} · For invoice
			{#if n.invoice_token}
				<a href={resolve('/invoice/[token]', { token: n.invoice_token })}>{n.invoice_number}</a>
			{:else}
				{n.invoice_number}
			{/if}
		</p>
	</div>

	{#if data.voided}
		<div class="banner warn">
			<Octicon name="alert" />
			<div class="banner-m">
				<p class="banner-t">This credit note was voided</p>
				<p class="banner-d">Nothing is credited by it.</p>
			</div>
		</div>
	{:else}
		<section class="box" aria-label="What it gives back">
			{#each data.lines as l, k (k)}
				<div class="box-row line">
					<span class="what">
						<span class="n">{l.description}</span>
					</span>
					<span class="v">{money(l.amount)}</span>
				</div>
			{/each}
			{#if Number(data.totals.tax) > 0}
				<div class="box-row line">
					<span class="what"><span class="sub">Sales tax on it</span></span>
					<span class="v muted">{money(data.totals.tax)}</span>
				</div>
			{/if}
			<div class="box-row line tot">
				<span class="what"><span class="n">Credited</span></span>
				<span class="v">{money(data.totals.total)}</span>
			</div>
		</section>

		<section class="box" aria-label="Why">
			<p class="box-row why">{n.reason}</p>
		</section>

		{#if data.placed.length || (data.left && Number(data.left) > 0)}
			<section class="box" aria-label="Where it went">
				{#each data.placed as x (x.number)}
					<div class="box-row line">
						<span class="what"><span class="sub">Off invoice {x.number}</span></span>
						<span class="v muted">{money(x.amount)}</span>
					</div>
				{/each}
				{#if data.left && Number(data.left) > 0}
					<div class="box-row line">
						<span class="what">
							<span class="n">Your credit</span>
							<span class="sub">Taken off your next invoice</span>
						</span>
						<span class="v">{money(data.left)}</span>
					</div>
				{/if}
			</section>
		{/if}
	{/if}
</main>

<style>
	main {
		box-sizing: border-box;
		max-width: 40rem;
		margin: 0 auto;
		padding: var(--base-size-24) var(--base-size-16) var(--base-size-40);
		display: flex;
		flex-direction: column;
		gap: var(--base-size-16);
	}
	.from {
		display: flex;
		align-items: center;
		gap: var(--base-size-12);
		padding-bottom: var(--base-size-16);
		border-bottom: var(--borderWidth-thin) solid var(--borderColor-default);
	}
	.logo {
		max-height: 48px;
		max-width: 120px;
	}
	.from-m {
		display: flex;
		flex-direction: column;
		gap: var(--base-size-2);
		min-width: 0;
		font-size: var(--text-body-size-small);
		color: var(--fgColor-muted);
		overflow-wrap: anywhere;
	}
	.from-m strong {
		font-size: var(--text-title-size-small);
		color: var(--fgColor-default);
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: var(--base-size-4);
	}
	.head h1 {
		margin: 0;
		font-size: var(--text-title-size-large);
		font-weight: var(--text-title-weight-large);
		line-height: var(--text-title-lineHeight-large);
	}
	.head p {
		margin: 0;
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--base-size-12);
		min-height: 56px;
		box-sizing: border-box;
	}
	.what {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--base-size-2);
		overflow-wrap: anywhere;
	}
	.n {
		font-weight: var(--base-text-weight-semibold);
	}
	.sub {
		font-size: var(--text-body-size-small);
		color: var(--fgColor-muted);
	}
	.v {
		flex: 0 0 auto;
		font-family: var(--fontStack-monospace);
		font-weight: var(--base-text-weight-semibold);
	}
	.tot {
		background: var(--bgColor-muted);
	}
	.why {
		margin: 0;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
</style>
