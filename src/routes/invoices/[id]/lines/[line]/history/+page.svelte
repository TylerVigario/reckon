<script lang="ts">
	import Top from '#lib/Top.svelte';
	import { eventsOf, FIELDS, type Change } from '#lib/line-history.ts';
	import { clock, datedAt, pct, quantity, todayIn } from '#lib/format.ts';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';

	let { data }: PageProps = $props();
	const events = $derived(eventsOf(data.rows));
	// What it is called and counted in: as it is, or as it was when it was
	// taken off.
	const whole = $derived(events.flatMap((e) => (e.what === 'changed' ? [] : [e.was])));
	/** A value the line was written down with: text, or a number as JSON keeps one. */
	const text = (v: unknown) =>
		typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
	const name = $derived(data.line?.description ?? text(whole.at(-1)?.description) ?? 'A line');
	const unit = $derived(data.line?.unit ?? text(whole.at(-1)?.unit) ?? '');
	const of = $derived(`${data.draft.status === 'draft' ? 'Draft ' : ''}${data.draft.number}`);

	// Nobody named is reckon itself, as an agreement's charge is put on (#lib/server/charges).
	const who = (id: string | null) => (id ? (data.people[id] ?? 'Someone') : 'reckon');
	/** "9:50 AM", or "Oct 2, 2026, 9:50 AM" on another day. */
	const when = (at: string) => {
		const zone = personalZone();
		const ms = Date.parse(at);
		return todayIn(zone, ms) === todayIn(zone)
			? clock(ms, zone)
			: `${datedAt(ms, zone)}, ${clock(ms, zone)}`;
	};
	/** Made on a phone well before it arrived: a minute is the trip, and a clock a little off. */
	const madeHere = (made: string | null, at: string) =>
		made !== null && Date.parse(at) - Date.parse(made) > 60_000;
	/** A value as the line's own screen writes it. */
	function said(field: Change['field'], v: string | null): string {
		const is = FIELDS[field].is;
		if (is === 'person') return v ? who(v) : 'the business';
		if (is === 'flag') return v === 'true' ? 'yes' : 'no';
		if (v === null || v === '') return 'nothing';
		if (is === 'money') return money(v);
		if (is === 'price') return unitPrice(v);
		if (is === 'quantity') return `${quantity(v)}${unit ? ` ${unit}` : ''}`;
		if (is === 'rate') return pct(v);
		if (is === 'site') return data.sites[v] ?? 'a site since removed';
		if (is === 'receipt') return 'a receipt';
		return `“${v}”`;
	}
	/** What it was when it was added, in a few words. */
	const summary = (was: Record<string, unknown>) => {
		const qty = text(was.qty);
		const price = text(was.unit_price);
		const amount = text(was.amount);
		const site = text(was.site_id);
		const counted = text(was.unit);
		// Its tax, where it was set by hand, and why.
		const why = text(was.tax_override_reason);
		return [
			text(was.description),
			qty !== null && price !== null
				? `${quantity(qty)}${counted ? ` ${counted}` : ''} × ${unitPrice(price)}`
				: null,
			amount !== null ? money(amount) : null,
			site !== null ? (data.sites[site] ?? null) : null,
			why !== null ? `${was.taxable === true ? 'taxed' : 'not taxed'} by hand: “${why}”` : null
		]
			.filter(Boolean)
			.join(' · ');
	};
</script>

<Top
	title="History"
	sub={`${name} · ${of}`}
	back={data.line
		? resolve('/invoices/[id]/lines/[line]', { id: data.draft.id, line: data.line.id })
		: resolve('/invoices/[id]', { id: data.draft.id })}
	backLabel={data.line ? 'The line' : data.draft.number}
/>

<div class="pad">
	<section class="box" aria-labelledby="hist-h">
		<div class="box-h">
			<h2 class="box-t" id="hist-h">History</h2>
			<span class="sub">oldest first</span>
		</div>
		{#if events.length === 0 || events[0].what !== 'added'}
			<p class="box-row muted">Added before lines kept their history.</p>
		{/if}
		{#each events as e, i (i)}
			<div class="box-row ev">
				{#if e.what === 'added'}
					<span class="n">{e.again ? 'Put back on the draft' : 'Added'}</span>
					<span class="sub">{summary(e.was)}</span>
				{:else if e.what === 'removed'}
					<span class="n gone">Taken off the draft</span>
					<span class="sub">{summary(e.was)}</span>
				{:else}
					{#each e.changes as c (c.field)}
						<span class="n">
							{FIELDS[c.field].label}:
							<span class="was">{said(c.field, c.from)} → {said(c.field, c.to)}</span>
						</span>
					{/each}
				{/if}
				<span class="sub who">
					{who(e.who)} · {madeHere(e.made_at, e.at)
						? `made ${when(e.made_at!)} on a phone · arrived ${when(e.at)}`
						: when(e.at)}
				</span>
			</div>
		{/each}
	</section>
</div>

<style>
	.ev {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0;
	}
	.n {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.n.gone {
		color: var(--fgColor-danger);
	}
	.was {
		font-weight: 400;
		color: var(--fgColor-muted);
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
	}
	.who {
		margin-top: 4px;
	}
</style>
