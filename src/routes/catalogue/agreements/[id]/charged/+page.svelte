<script lang="ts">
	import Octicon from '#lib/Octicon.svelte';
	import { dated, periodSaid } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import { readProblem } from '#lib/json.ts';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	/**
	 * An agreement's Charged tab: each period it has charged, newest first, and
	 * where its charge is. One on a draft can be given, which takes it off; one
	 * waiting on Unbilled put on a draft, or given; one given charged again. One
	 * gone out is as it went: a credit note on its invoice corrects it. Under
	 * them, a period begun and not charged says why, and the next says when.
	 */
	let { data }: PageProps = $props();

	let working = $state<string | null>(null);
	let problem = $state('');
	/** The draft each waiting charge goes on: the client's oldest, unless one is chosen. */
	let onto = $state<Record<string, string>>({});

	async function act(period: string, what: 'give' | 'put-on', body?: object) {
		problem = '';
		working = `${period}:${what}`;
		const r = await fetch(
			`/api/agreements/${data.agreement.id}/charges/${period}/${what}`,
			body
				? {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(body)
					}
				: { method: 'POST' }
		).catch(() => null);
		working = null;
		if (!r) {
			problem = 'Not done — no connection.';
			return;
		}
		if (!r.ok) {
			const b = await readProblem(r);
			problem = b.detail ?? b.title ?? 'That was not done.';
			return;
		}
		await refreshAll();
	}
	const busy = (period: string, what: string) => working === `${period}:${what}`;
</script>

{#if data.why && data.due.length}
	<div class="banner warn" role="status">
		<Octicon name="alert" />
		<div class="banner-m">
			<p class="banner-t">
				{periodSaid(data.due[0])}{data.due.length > 1 ? ` and ${data.due.length - 1} more` : ''} began
				and {data.due.length > 1 ? 'are' : 'is'} not charged.
			</p>
			<p>{data.why}</p>
		</div>
	</div>
{/if}
{#if problem}
	<div class="banner crit" role="alert">
		<Octicon name="alert" />
		<div class="banner-m"><p class="banner-t">{problem}</p></div>
	</div>
{/if}

<section class="box" aria-labelledby="charged-h">
	<div class="box-h">
		<h2 class="box-t" id="charged-h">What it has charged</h2>
		<span class="count">{data.periods.length}</span>
	</div>
	{#each data.periods as p (p.id)}
		{@const said = periodSaid({ start: p.periodStart, end: p.periodEnd })}
		<div class="box-row charge">
			<div class="line">
				<span class="what">
					<span class="n">{said}</span>
					<span class="sub">
						{#if p.given}
							Given freely
						{:else if p.invoice && p.invoice.status !== 'draft'}
							Went out on
							<a href={resolve('/invoices/[id]', { id: p.invoice.id })}>{p.invoice.number}</a>
						{:else if p.invoice}
							On draft
							<a href={resolve('/invoices/[id]', { id: p.invoice.id })}>{p.invoice.number}</a>
						{:else}
							Waiting on <a href={resolve('/unbilled')}>Unbilled</a>
						{/if}
					</span>
				</span>
				{#if p.given}<span class="lab good">Given</span>{/if}
				<span class="v" class:muted={p.given}>{money(p.amount)}</span>
			</div>
			{#if !p.line?.sent}
				<div class="acts">
					{#if p.given}
						<button
							type="button"
							class="btn sm"
							disabled={working !== null}
							onclick={() => act(p.id, 'put-on')}
						>
							{busy(p.id, 'put-on') ? 'Charging…' : 'Charge it after all'}
						</button>
					{:else}
						{#if !p.line}
							{#if data.drafts.length > 1}
								<label class="sr-only" for="onto-{p.id}">The draft it goes on</label>
								<select
									id="onto-{p.id}"
									class="ti onto"
									value={onto[p.id] ?? data.drafts[0].id}
									onchange={(e) => (onto[p.id] = e.currentTarget.value)}
								>
									{#each data.drafts as d (d.id)}<option value={d.id}>{d.number}</option>{/each}
								</select>
							{/if}
							<button
								type="button"
								class="btn sm pri"
								disabled={working !== null}
								onclick={() =>
									act(p.id, 'put-on', { invoice_id: onto[p.id] ?? data.drafts[0]?.id ?? null })}
							>
								{busy(p.id, 'put-on')
									? 'Putting it on…'
									: data.drafts.length === 1
										? `Put on ${data.drafts[0].number}`
										: data.drafts.length
											? 'Put on the draft'
											: 'Put on a new draft'}
							</button>
						{/if}
						<button
							type="button"
							class="btn sm"
							disabled={working !== null}
							onclick={() => act(p.id, 'give')}
						>
							{busy(p.id, 'give') ? 'Giving…' : 'Give it'}
						</button>
					{/if}
				</div>
			{/if}
		</div>
	{:else}
		<p class="box-row muted">Nothing charged yet.</p>
	{/each}
	<p class="box-row muted next">
		{#if data.next}
			Next: {periodSaid(data.next)}, {money(data.next.amount)}, charged {dated(data.next.on)}.
		{:else if data.agreement.ends_on}
			It has ended: nothing more to charge.
		{:else}
			Nothing more to charge.
		{/if}
	</p>
</section>

<style>
	.box-row {
		margin: 0;
	}
	.charge {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 36px;
	}
	.what {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.n {
		font-weight: 600;
	}
	.sub {
		color: var(--fgColor-muted);
		font-size: var(--text-body-size-small);
	}
	.lab {
		flex: 0 0 auto;
	}
	.v {
		font-family: var(--fontStack-monospace);
		font-weight: 600;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.onto {
		width: auto;
		min-height: max(var(--control-small-size), var(--control-minTarget-auto, 0px));
		font-size: var(--text-body-size-small);
	}
	.next {
		font-size: var(--text-body-size-small);
	}
</style>
