<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Top from '#lib/Top.svelte';
	import ActionMenu, { type ActionMenuItem } from '#lib/primer/ActionMenu.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { day } from '#lib/format.ts';
	import { readProblem } from '#lib/json.ts';
	import { money } from '#lib/money.svelte.ts';
	import type { PageProps } from './$types';

	/**
	 * A CREDIT NOTE, as it was issued, which stands: the invoice it corrects,
	 * what it gave back of each line, of the price and of the tax, where its
	 * credit went and what is left of it, why, and who issued it. Its link,
	 * copied or shared again; what issuing did with it arrives as ?link=, and
	 * is said once.
	 *
	 * One issued by mistake is voided from its menu, saying why: it keeps its
	 * number, its page tells the client it is void, and where its credit was
	 * placed is owed again, less what else the client has of credit.
	 */
	let { data }: PageProps = $props();
	const n = $derived(data.note);
	const invoice = $derived(resolve('/invoices/[id]', { id: n.invoice_id }));

	// THE CLIENT'S LINK.
	let handed = $state(page.url.searchParams.get('link'));
	let canShare = $state(false);
	onMount(() => (canShare = typeof navigator.share === 'function'));
	async function copyLink() {
		await navigator.clipboard
			.writeText(n.link)
			.then(() => (handed = 'copied'))
			.catch(() => {});
	}
	async function shareLink() {
		await navigator
			.share({ title: `Credit note ${n.number}`, url: n.link })
			.then(() => (handed = 'shared'))
			.catch(() => {});
	}

	// VOIDING IT, saying why.
	let asking = $state(false);
	let working = $state(false);
	let reason = $state('');
	let error = $state('');
	async function voidIt() {
		error = '';
		if (!reason.trim()) {
			error = 'Why it is voided.';
			return;
		}
		working = true;
		const r = await fetch(`/api/credit-notes/${n.id}/void`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ reason })
		}).catch(() => null);
		working = false;
		if (!r?.ok) {
			const b = r ? await readProblem(r) : null;
			error = b
				? (Object.values(b.errors ?? {})[0] ?? b.detail ?? 'It wasn’t voided.')
				: 'Not voided — no connection.';
			return;
		}
		asking = false;
		await refreshAll();
	}
	const menu = $derived<ActionMenuItem[]>(
		n.voided_on
			? []
			: [{ label: 'Void it', variant: 'danger', onselect: (): void => void (asking = true) }]
	);
</script>

{#snippet actions()}
	{#if menu.length}<ActionMenu label="Actions for this credit note" items={menu} />{/if}
{/snippet}

<Top
	title={n.number}
	sub="{n.client_now} · {day(n.issued_on)}"
	back={invoice}
	backLabel={n.invoice_number}
	{actions}
/>

<div class="pad">
	{#if n.voided_on}
		<Banner
			variant="warning"
			title="Voided {day(n.voided_on)}{n.voided_by ? ` by ${n.voided_by}` : ''}"
			description="{n.void_reason} Nothing is credited by it."
		/>
	{/if}

	<section class="box" aria-labelledby="link-h">
		<div class="box-h"><h2 class="box-t" id="link-h">The client’s link</h2></div>
		<div class="box-row held">
			<span class="link-text">{n.link.replace(/^https?:\/\//, '')}</span>
			<span class="sub">
				{handed === 'copied'
					? 'Issued, and the link is copied.'
					: handed === 'shared'
						? 'Issued, and the link is shared.'
						: handed === 'issued'
							? 'Issued. Share the link from here.'
							: 'Opens without signing in. Anyone with it can see this credit note.'}
			</span>
			<div class="acts">
				<Button type="button" size="small" onclick={copyLink}>Copy</Button>
				{#if canShare}
					<Button type="button" size="small" onclick={shareLink}>Share</Button>
				{/if}
			</div>
		</div>
	</section>

	<section class="box" aria-labelledby="back-h">
		<div class="box-h">
			<h2 class="box-t" id="back-h">What it gives back</h2>
			<Label as="a" variant="secondary" href={invoice}>Of {n.invoice_number}</Label>
		</div>
		{#each data.lines as l, k (k)}
			<div class="box-row line">
				<span class="what">
					<span class="n">{l.description}</span>
					<span class="sub">
						Of {money(l.billed)} billed{Number(l.tax) > 0 ? `, with ${money(l.tax)} tax` : ''}
					</span>
				</span>
				<span class="v">{money(l.amount)}</span>
			</div>
		{/each}
		{#if Number(data.totals.tax) > 0}
			<div class="box-row line">
				<span class="what"><span class="sub">Tax on it</span></span>
				<span class="v muted">{money(data.totals.tax)}</span>
			</div>
		{/if}
		<div class="box-row line tot">
			<span class="what"><span class="n">Gives back</span></span>
			<span class="v">{money(data.totals.total)}</span>
		</div>
	</section>

	{#if !n.voided_on}
		<section class="box" aria-labelledby="went-h">
			<div class="box-h"><h2 class="box-t" id="went-h">Where it went</h2></div>
			{#each data.placed as x (x.invoice_id)}
				<a class="box-row line" href={resolve('/invoices/[id]', { id: x.invoice_id })}>
					<span class="what"><span class="n">{x.number}</span></span>
					<span class="v">{money(x.amount)}</span>
				</a>
			{/each}
			{#if data.left && Number(data.left) > 0}
				<div class="box-row line tot">
					<span class="what">
						<span class="n">Left as their credit</span>
						<span class="sub">Goes on their next invoice as it’s sent</span>
					</span>
					<span class="v">{money(data.left)}</span>
				</div>
			{/if}
		</section>
	{/if}

	<section class="box" aria-labelledby="why-h">
		<div class="box-h"><h2 class="box-t" id="why-h">Why</h2></div>
		<p class="box-row why">{n.reason}</p>
		<div class="box-row kv">
			<span class="kv-l">Issued</span>
			<span class="kv-v"><span>{n.issued_by} · {day(n.issued_on)}</span></span>
		</div>
	</section>

	<p class="note">
		A credit note is not changed once it is issued. One issued by mistake is voided, and another
		written.
	</p>
</div>

<Dialog
	open={asking}
	title="Void {n.number}?"
	go="Void it"
	going="Voiding it"
	tone="danger"
	{working}
	ongo={voidIt}
	onclose={() => (asking = false)}
>
	<p>
		It keeps its number, and its page tells {n.to} it is void. What it credited is owed again{data
			.placed.length
			? ` on ${data.placed.map((x) => x.number).join(', ')}`
			: ''}, less any credit of theirs.
	</p>
	<div class="fc">
		<label class="fc-l" for="v-why">Why<span aria-hidden="true"> *</span></label>
		<textarea
			id="v-why"
			class="ti"
			rows="3"
			maxlength="500"
			required
			bind:value={reason}
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={error ? 'v-why-e' : undefined}></textarea>
		{#if error}<p class="fc-e" id="v-why-e"><Octicon name="alert" />{error}</p>{/if}
	</div>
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
	.v {
		flex: 0 0 auto;
		font-family: var(--fontStack-monospace);
		font-weight: 600;
		color: var(--fgColor-default);
	}
	.tot {
		background: var(--bgColor-muted);
	}
	.held {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.link-text {
		font-family: var(--fontStack-monospace);
		font-size: 12px;
		overflow-wrap: anywhere;
	}
	.acts {
		display: flex;
		gap: 8px;
	}
	.why {
		margin: 0;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.fc {
		margin-top: 12px;
	}
</style>
