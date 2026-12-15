<script lang="ts">
	import { onMount } from 'svelte';
	import { goto, refreshAll } from '$app/navigation';
	import Top from '#lib/Top.svelte';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import {
		discardChange,
		enqueueChange,
		findChange,
		flush,
		notKept,
		waitingCount,
		type ChangeEntry,
		type QueuedChange
	} from '#lib/queue.ts';
	import { Ratio } from '#lib/decimal.ts';
	import { currencyPlaces } from '#lib/currency.ts';
	import { clock, datedAt, day, pct, periodSaid, quantity, todayIn } from '#lib/format.ts';
	import { PERIOD_WORD } from '#lib/agreement-periods.ts';
	import { readProblem } from '#lib/json.ts';
	import { money, unitPrice } from '#lib/money.svelte.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';
	import { opens } from '#lib/access.ts';
	import { reasonSaid } from '#lib/exemption-fields.ts';
	import { stateName } from '#lib/us-states.ts';
	import { busy } from '#lib/busy.svelte.ts';

	let { data }: PageProps = $props();
	// Its history is Full's to read (#lib/access).
	const history = $derived(opens(data.user?.access, '/invoices/[id]/lines/[line]/history'));
	const l = $derived(data.line);
	const draft = $derived(l.status === 'draft');
	const byHand = $derived(['material', 'bought', 'paid_for'].includes(l.kind));
	const KIND: Record<string, string> = {
		material: 'From stock',
		bought: 'Bought',
		paid_for: 'Paid for them',
		recurring: 'Agreement'
	};
	// DRAWN FROM WORK (#lib/server/work): the hour or the trip it follows until
	// its invoice goes out. On a draft, someone with Full takes it off to wait on
	// Unbilled; it changes as the work does.
	const work = $derived(
		l.time_entry_id && l.worked_on
			? {
					href: resolve('/timesheet/[id]', { id: l.time_entry_id }),
					what: 'The hour',
					said: `${l.crew === 'team' ? 'The team' : (l.worker ?? 'Nobody recorded')} · ${day(l.worked_on)}`
				}
			: l.trip_id && l.travelled_on
				? {
						href: resolve('/trips/[id]', { id: l.trip_id }),
						what: 'The trip',
						said: `${l.driver ?? 'Nobody recorded'} · ${day(l.travelled_on)}`
					}
				: null
	);
	// AN AGREEMENT'S CHARGE (#lib/server/charges): the period it is. On a draft,
	// someone with Full gives the period, or takes the charge off to wait on
	// Unbilled; gone out, a credit note on its invoice corrects it.
	const charge = $derived(
		l.kind === 'recurring' && l.period_id && l.agreement_id && l.period_start && l.period_end
			? {
					period: l.period_id,
					agreement: l.agreement_id,
					said: periodSaid({ start: l.period_start, end: l.period_end }),
					word: l.interval ? PERIOD_WORD[l.interval] : 'period'
				}
			: null
	);
	const agreements = $derived(opens(data.user?.access, '/catalogue/agreements/[id]/charged'));
	let doing = $state<'give' | 'off' | null>(null);
	let asked = $state<'give' | 'off' | null>(null);
	async function chargeAct(what: 'give' | 'off') {
		if (what === 'give' && !charge) return;
		if (asked !== what) {
			asked = what;
			setTimeout(() => (asked = asked === what ? null : asked), 4000);
			return;
		}
		why = '';
		doing = what;
		const r = await fetch(
			what === 'give'
				? `/api/agreements/${charge!.agreement}/charges/${charge!.period}/give`
				: `/api/lines/${l.id}`,
			{ method: what === 'give' ? 'POST' : 'DELETE' }
		).catch(() => null);
		doing = null;
		asked = null;
		if (!r) {
			why = 'Not done — no connection.';
			return;
		}
		if (!r.ok) {
			const b = await readProblem(r);
			why = b.detail ?? b.title ?? 'That was not done.';
			return;
		}
		await goto(back, { refreshAll: true });
	}
	const back = $derived(resolve('/invoices/[id]', { id: l.invoice_id }));
	const sub = $derived(
		[KIND[l.kind], `${draft ? 'Draft ' : ''}${l.number}`, l.where].filter(Boolean).join(' · ')
	);
	const tax = $derived(
		l.taxable
			? Ratio.of(l.amount).mul(l.tax_rate_pct).div(100).round(currencyPlaces()).toString()
			: null
	);
	/** "9:50 AM", or "Oct 2, 2026, 9:50 AM" on another day. */
	const when = (at: string | Date) => {
		const zone = personalZone();
		const ms = new Date(at).getTime();
		return todayIn(zone, ms) === todayIn(zone)
			? clock(ms, zone)
			: `${datedAt(ms, zone)}, ${clock(ms, zone)}`;
	};
	const owed = $derived(
		l.ex_tax_cost !== null
			? Ratio.of(l.ex_tax_cost)
					.add(l.tax_paid ?? '0')
					.round(currencyPlaces())
					.toString()
			: null
	);

	// WHAT THIS PHONE HAS FOR THE LINE: a change waiting to send, or one that ran
	// into something -- a field someone else changed too, or the line changed
	// after it was taken off here (#lib/line-conflict). The server cannot know
	// it yet, so it is read from the queue.
	let mine = $state<QueuedChange | null>(null);
	let waiting = $state(0);
	async function read() {
		try {
			mine = (await findChange(l.id)) ?? null;
			waiting = await waitingCount();
		} catch {
			mine = null;
		}
	}
	onMount(() => void read());
	const conflict = $derived(mine?.refused?.conflict ?? null);
	const collided = $derived(conflict?.what === 'collided' ? conflict : null);

	/** Made on a phone well before it arrived: a minute is the trip, and a clock a little off. */
	const madeHere = (made: string | null, at: string) =>
		made !== null && Date.parse(at) - Date.parse(made) > 60_000;
	/** A field's value, as the line's screen writes it. */
	function said(field: string, v: string): string {
		if (field === 'paid_by') return v ? (data.people[v] ?? 'Someone') : 'the business';
		if (field === 'taxable')
			return v === 'true' ? 'taxed' : v === 'false' ? 'not taxed' : 'as its kind is';
		if (field === 'tax_rate_pct') return v ? pct(v) : 'the site’s rate';
		if (v === '') return 'nothing';
		if (field === 'ex_tax_cost' || field === 'tax_paid') return money(v);
		if (field === 'qty') return `${quantity(v)}${l.unit ? ` ${l.unit}` : ''}`;
		if (field === 'site_id') return data.sites[v] ?? 'a site since removed';
		return `“${v}”`;
	}
	const LABEL: Record<string, string> = {
		description: 'Description',
		qty: 'How much',
		site_id: 'Where',
		bought_from: 'From',
		ex_tax_cost: 'Cost before tax',
		tax_paid: 'Tax paid',
		paid_by: 'Who paid',
		taxable: 'Its tax',
		tax_rate_pct: 'Taxed at',
		tax_override_reason: 'Why'
	};

	// A collision is settled field by field: each picks one of the values it has
	// held, the phone's own among them, and starts on the phone's.
	let picks = $state<Record<string, string>>({});
	$effect(() => {
		if (!collided || !mine) return;
		const start: Record<string, string> = {};
		for (const [f, c] of Object.entries(collided.fields)) start[f] = c?.mine ?? '';
		picks = start;
	});
	/** Every value a field has held, oldest first, and the phone's last. */
	const choices = (f: string) => {
		const c = collided?.fields[f as keyof typeof collided.fields];
		if (!c) return [];
		const held = c.chain.map((h) => ({ ...h, mine: false }));
		if (!c.chain.some((h) => h.value === c.mine))
			held.push({
				value: c.mine,
				who: null,
				at: mine?.change.made_at ?? '',
				made_at: null,
				mine: true
			});
		return held;
	};
	let deciding = $state(false);
	/**
	 * Saves a decision on this phone. What is kept in state is a proxy, which
	 * the phone's database cannot store, so a plain copy is.
	 */
	async function decide(change: ChangeEntry) {
		try {
			await enqueueChange($state.snapshot(change), true);
			return true;
		} catch (e) {
			why = notKept(e, 'This phone would not save that, so nothing is decided yet.');
			return false;
		}
	}
	async function keepPicks() {
		if (!collided || !mine) return;
		deciding = true;
		// The line as the server has it, with what merged from this phone, and the
		// picks: made against the save the server is at.
		const fields = { ...collided.server };
		for (const [f, side] of Object.entries(collided.from))
			if (side === 'phone') fields[f] = mine.change.fields[f] ?? '';
		Object.assign(fields, picks);
		if (
			await decide({
				...mine.change,
				version: collided.version,
				base: collided.server,
				fields
			})
		)
			await send();
		deciding = false;
	}
	/** Taken off here and changed since: off anyway, or kept. */
	async function offAnyway() {
		if (!mine) return;
		if (!(await decide({ ...mine.change, force: true }))) return;
		await send();
		await goto(back, { refreshAll: true });
	}
	async function letGo() {
		await discardChange(l.id).catch(() => {});
		await read();
	}
	async function send() {
		await Promise.race([flush().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
		await refreshAll();
		await read();
	}

	// Taking a line off is it gone from the draft, so it takes a second tap, and
	// the first one says so. It is saved on this phone first, as a change is.
	let confirming = $state(false);
	let why = $state('');
	async function takeOff() {
		if (!confirming) {
			confirming = true;
			setTimeout(() => (confirming = false), 4000);
			return;
		}
		why = '';
		try {
			await enqueueChange({
				line_id: l.id,
				invoice_id: l.invoice_id,
				draft: { number: l.number, who: l.who },
				act: 'remove',
				version: l.version,
				base: data.fields,
				fields: {},
				made_at: new Date().toISOString(),
				shown: {
					kind: l.kind as 'material' | 'bought' | 'paid_for',
					description: l.description,
					detail: '',
					qty: l.qty,
					unit: l.unit ?? '',
					unit_price: l.unit_price,
					amount: l.amount,
					taxable: l.taxable,
					tax_rate_pct: l.tax_rate_pct
				}
			});
		} catch (e) {
			why = notKept(e, 'This phone would not save that, so the line is still on.');
			confirming = false;
			return;
		}
		await Promise.race([flush().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
		await goto(back, { refreshAll: true });
	}
</script>

<Top title={l.description} {sub} {back} backLabel={l.number}>
	{#snippet actions()}
		{#if draft && byHand && !conflict && data.changeable}
			<a
				class="btn sm"
				href={resolve('/invoices/[id]/lines/[line]/change', { id: l.invoice_id, line: l.id })}
			>
				Change
			</a>
		{/if}
	{/snippet}
</Top>

<OfflineBanner asOf={data.as_of} {waiting} />

{#snippet note(tone: 'warn' | 'crit', text: string)}
	<div class="banner {tone}" role={tone === 'crit' ? 'alert' : 'status'}>
		<Octicon name="alert" />
		<div class="banner-m"><p class="banner-t why">{text}</p></div>
	</div>
{/snippet}

<div class="pad">
	{#if why}{@render note('crit', why)}{/if}

	{#if collided && mine}
		{@render note(
			'warn',
			`${collided.by ?? 'Someone'} changed this line${collided.at ? ` at ${when(collided.at)}` : ''} while this phone was offline. ${
				Object.keys(collided.from).length
					? `${Object.keys(collided.from).length === 1 ? 'One field' : `${Object.keys(collided.from).length} fields`} merged on ${Object.keys(collided.from).length === 1 ? 'its' : 'their'} own; `
					: ''
			}${Object.keys(collided.fields).length === 1 ? 'one needs a choice' : `${Object.keys(collided.fields).length} need a choice`}. Until it is made, your change waits on this phone.`
		)}
		{#each Object.entries(collided.from) as [f, side] (f)}
			<section class="box" aria-label={LABEL[f] ?? f}>
				<div class="box-h">
					<h2 class="box-t">{LABEL[f] ?? f}</h2>
					<span class="lab good">Merged</span>
				</div>
				<div class="box-row line">
					<span class="what">
						<span class="n">
							{said(
								f,
								side === 'phone' ? (mine.change.fields[f] ?? '') : (collided.server[f] ?? '')
							)}
						</span>
						<span class="sub">
							{side === 'phone'
								? 'Only you changed it, on this phone'
								: `Only ${collided.by ?? 'they'} changed it`}
						</span>
					</span>
				</div>
			</section>
		{/each}
		{#each Object.keys(collided.fields) as f (f)}
			<section class="box" aria-label="{LABEL[f] ?? f}, pick one">
				<div class="box-h">
					<h2 class="box-t">{LABEL[f] ?? f} — pick one</h2>
					<span class="lab warn">Both changed</span>
				</div>
				<div role="radiogroup" aria-label={LABEL[f] ?? f}>
					{#each choices(f) as c (c.value)}
						<button
							type="button"
							class="box-row line opt"
							role="radio"
							aria-checked={picks[f] === c.value}
							onclick={() => (picks = { ...picks, [f]: c.value })}
						>
							<span class="radio" aria-hidden="true"></span>
							<span class="what">
								<span class="n">{said(f, c.value)}</span>
								<span class="sub">
									{c.mine
										? 'You · on this phone'
										: `${c.who ?? 'Someone'} · ${madeHere(c.made_at, c.at) ? `made ${when(c.made_at!)} on a phone · arrived ${when(c.at)}` : when(c.at)}`}{c.value ===
									collided.fields[f as keyof typeof collided.fields]?.base
										? ' · where both started'
										: ''}
								</span>
							</span>
						</button>
					{/each}
				</div>
			</section>
		{/each}
		<div class="acts">
			<button class="btn pri" onclick={keepPicks} {@attach busy(deciding && 'Keeping these')}>
				Keep these
			</button>
			<a class="btn" href={back}>Later</a>
		</div>
	{:else if conflict?.what === 'changed' && mine}
		{@render note(
			'warn',
			`${conflict.by ?? 'Someone'} changed this line${conflict.at ? ` at ${when(conflict.at)}` : ''}, after it was taken off on this phone.`
		)}
		<div class="acts">
			<button class="btn danger" onclick={offAnyway}>Take it off anyway</button>
			<button class="btn" onclick={letGo}>Keep it</button>
		</div>
	{:else if mine?.refused}
		{@render note(
			'crit',
			`Refused: ${mine.refused.detail} Your change is kept on this phone until it is fixed or let go.`
		)}
		<div class="acts"><button class="btn" onclick={letGo}>Let the change go</button></div>
	{:else if mine}
		<div class="banner" role="status">
			<Octicon name="info" />
			<div class="banner-m">
				<p class="banner-t waits">
					{mine.change.act === 'remove'
						? 'Taken off on this phone: it goes from the draft when it reaches the server.'
						: 'A change made on this phone waits to send.'}
				</p>
			</div>
		</div>
	{/if}

	{#if l.receipt_type}
		{@const href = resolve('/invoices/[id]/lines/[line]/receipt', { id: l.invoice_id, line: l.id })}
		<section class="box" aria-labelledby="receipt-h">
			<div class="box-h"><h2 class="box-t" id="receipt-h">Receipt</h2></div>
			<div class="box-row receipt">
				{#if l.receipt_type.startsWith('image/')}
					<a {href}>
						<img src={href} alt={`The receipt${l.bought_from ? ` from ${l.bought_from}` : ''}`} />
					</a>
				{:else}
					<a class="btn" {href}>The receipt, a PDF</a>
				{/if}
			</div>
		</section>
	{/if}

	{#if byHand}
		<section class="box" aria-labelledby="kind-h">
			<div class="box-h"><h2 class="box-t" id="kind-h">{KIND[l.kind]}</h2></div>
			{#if l.kind === 'material'}
				<div class="box-row kv">
					<span class="kv-l">Item</span><span class="kv-v"><span>{l.item}</span></span>
				</div>
				<div class="box-row kv">
					<span class="kv-l">How much</span>
					<span class="kv-v"><span>{quantity(l.qty)} {l.unit}</span></span>
				</div>
			{:else}
				<div class="box-row kv">
					<span class="kv-l">{l.kind === 'bought' ? 'From' : 'To'}</span>
					<span class="kv-v"><span>{l.bought_from ?? '—'}</span></span>
				</div>
			{/if}
			<div class="box-row kv">
				<span class="kv-l">{l.kind === 'paid_for' ? 'Paid' : 'Cost before tax'}</span>
				<span class="kv-v"><span>{money(l.ex_tax_cost)}</span></span>
			</div>
			{#if l.kind !== 'paid_for'}
				<div class="box-row kv">
					<span class="kv-l">Tax paid</span><span class="kv-v">
						<span>{money(l.tax_paid)}</span>
					</span>
				</div>
			{/if}
			{#if l.kind !== 'material'}
				<div class="box-row kv">
					<span class="kv-l">Paid by</span>
					<span class="kv-v">
						<span>{l.paid_by ? `${l.paid_by} — owed back ${money(owed)}` : 'The business'}</span>
					</span>
				</div>
			{/if}
			{#if l.moved_from}
				<div class="box-row kv">
					<span class="kv-l">Meant for</span><span class="kv-v"><span>{l.moved_from}</span></span>
				</div>
			{/if}
		</section>
	{/if}

	{#if work}
		<section class="box" aria-labelledby="work-h">
			<div class="box-h"><h2 class="box-t" id="work-h">Drawn from</h2></div>
			{#snippet drawn()}
				<span class="what">
					<span class="n">{work.what}</span>
					<span class="sub">{work.said}</span>
				</span>
			{/snippet}
			<!-- With Field, the hour or trip opens only where it is their own. -->
			{#if data.workOpens}
				<a class="box-row line" href={work.href}>{@render drawn()}</a>
			{:else}
				<div class="box-row line">{@render drawn()}</div>
			{/if}
		</section>
	{/if}

	{#if charge}
		<section class="box" aria-labelledby="agreement-h">
			<div class="box-h"><h2 class="box-t" id="agreement-h">Agreement</h2></div>
			<div class="box-row kv">
				<span class="kv-l">Covers</span><span class="kv-v"><span>{charge.said}</span></span>
			</div>
			{#if agreements}
				<a
					class="box-row line"
					href={resolve('/catalogue/agreements/[id]/charged', { id: charge.agreement })}
				>
					<span class="what">
						<span class="n">What the agreement has charged</span>
						<span class="sub">Each {charge.word}, and where its charge is</span>
					</span>
				</a>
			{/if}
		</section>
	{/if}

	<section class="box" aria-labelledby="billed-h">
		<div class="box-h"><h2 class="box-t" id="billed-h">Billed</h2></div>
		<div class="box-row kv">
			<span class="kv-l">Charged</span>
			<span class="kv-v">
				<span>{money(l.amount)}</span>
				<span class="kv-s">
					{quantity(l.qty)}{l.unit ? ` ${l.unit}` : ''} × {unitPrice(l.unit_price)}
				</span>
			</span>
		</div>
		<div class="box-row kv">
			<span class="kv-l">{l.taxable ? `Tax at ${pct(l.tax_rate_pct)}` : 'Tax'}</span>
			<span class="kv-v"><span>{tax !== null ? money(tax) : 'None'}</span></span>
		</div>
		{#if l.exempt_in && l.exempt_for}
			<!-- Untaxed by its client's exemption, which the line keeps. -->
			<div class="box-row kv">
				<span class="kv-l">Exempt</span>
				<span class="kv-v">
					<span>{l.who} is exempt in {stateName(l.exempt_in)}</span>
					<span class="kv-s">{reasonSaid(l.exempt_for)}</span>
				</span>
			</div>
		{/if}
		{#if l.tax_override_reason}
			<!-- Its tax set by hand, by someone with Full: why, as its history keeps it. -->
			<div class="box-row kv">
				<span class="kv-l">Set by hand</span>
				<span class="kv-v">
					<span>
						{!l.taxable
							? 'Not taxed'
							: l.tax_source === 'override'
								? 'At another rate than the site’s'
								: 'At the site’s rate'}
					</span>
					<span class="kv-s">{l.tax_override_reason}</span>
				</span>
			</div>
		{/if}
		{#if l.taxable && data.claims && l.ex_tax_cost !== null}
			<div class="box-row kv">
				<span class="kv-l">Off the return</span>
				<span class="kv-v"><span>{money(l.ex_tax_cost)}, Reg 1701</span></span>
			</div>
		{/if}
	</section>

	{#snippet whoAdded()}
		<span class="what">
			<span class="n">History</span>
			<span class="sub">
				{data.added
					? `Added by ${data.added.who ?? 'reckon'}, ${when(data.added.at)}`
					: 'Added before lines kept their history'}{data.changes
					? ` · changed ${data.changes === 1 ? 'once' : `${data.changes} times`} since`
					: ''}
			</span>
		</span>
	{/snippet}
	<section class="box" aria-label="History">
		{#if history}
			<a
				class="box-row line"
				href={resolve('/invoices/[id]/lines/[line]/history', { id: l.invoice_id, line: l.id })}
			>
				{@render whoAdded()}
			</a>
		{:else}
			<div class="box-row line">{@render whoAdded()}</div>
		{/if}
	</section>

	{#if draft && charge && data.changeable && agreements}
		<div class="acts">
			<button
				class="btn"
				disabled={doing !== null}
				onclick={() => chargeAct('give')}
				{@attach busy(doing === 'give' && 'Giving it')}
			>
				{asked === 'give' ? `Tap again to give this ${charge.word}` : `Give this ${charge.word}`}
			</button>
			<button
				class="btn danger"
				disabled={doing !== null}
				onclick={() => chargeAct('off')}
				{@attach busy(doing === 'off' && 'Taking it off')}
			>
				{asked === 'off' ? 'Tap again to take it off' : 'Take it off the draft'}
			</button>
		</div>
		<p class="muted small">
			Given, it charges nothing and comes off. Taken off, it waits on Unbilled, still charged, until
			it is put on a draft.
		</p>
	{/if}

	{#if draft && work && data.changeable}
		<div class="acts">
			<button
				class="btn danger"
				disabled={doing !== null}
				onclick={() => chargeAct('off')}
				{@attach busy(doing === 'off' && 'Taking it off')}
			>
				{asked === 'off' ? 'Tap again to take it off' : 'Take it off the draft'}
			</button>
		</div>
		<p class="muted small">
			It changes as {work.what.toLowerCase()} does, until the invoice goes out. Taken off, it waits on
			Unbilled until someone puts it on a draft.
		</p>
	{/if}

	{#if draft && byHand && !conflict && mine?.change.act !== 'remove' && data.changeable}
		<div class="acts">
			<button class="btn danger" onclick={takeOff}>
				{confirming ? 'Tap again to take it off' : 'Take it off the draft'}
			</button>
		</div>
	{/if}
</div>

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
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.small {
		margin: 0;
		font-size: var(--text-body-size-small);
	}
	/* One of the values a field has held, to pick: Primer's radio, in a row. */
	.opt {
		width: 100%;
		font: inherit;
		color: inherit;
		text-align: left;
		background: var(--bgColor-default);
		border: 0;
		cursor: pointer;
	}
	.opt + .opt {
		border-top: 1px solid var(--borderColor-muted);
	}
	.opt[aria-checked='true'] {
		background: var(--bgColor-accent-muted);
	}
	.opt:focus-visible {
		outline: 2px solid var(--focus-outlineColor);
		outline-offset: -2px;
	}
	.radio {
		flex: 0 0 auto;
		width: 16px;
		height: 16px;
		box-sizing: border-box;
		border: 1px solid var(--borderColor-emphasis, var(--borderColor-default));
		border-radius: 50%;
	}
	.opt[aria-checked='true'] .radio {
		border: 5px solid var(--bgColor-accent-emphasis);
	}
	.receipt img {
		display: block;
		max-width: 100%;
		max-height: 360px;
		border-radius: var(--borderRadius-medium);
	}
</style>
