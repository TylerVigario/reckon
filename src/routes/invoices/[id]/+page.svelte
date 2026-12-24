<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LabelGroup from '#lib/primer/LabelGroup.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { Decimal, sum } from '#lib/decimal.ts';
	import { currencyPlaces } from '#lib/currency.ts';
	import Top from '#lib/Top.svelte';
	import OfflineBanner from '#lib/OfflineBanner.svelte';
	import {
		changesHeld,
		discardChange,
		discardLine,
		enqueueChange,
		flush,
		linesHeld,
		notKept,
		waitingCount,
		type QueuedChange,
		type QueuedLine
	} from '#lib/queue.ts';
	import { draftTotals } from '#lib/draft-totals.ts';
	import { warm } from '#lib/warm.ts';
	import { clock, datedAt, day, levied, monthOf, pct, quantity } from '#lib/format.ts';
	import type { TaxPiece } from '#lib/server/db/tax-pieces.ts';
	import { personalZone } from '#lib/zone.svelte.ts';
	import { money } from '#lib/money.svelte.ts';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { opens } from '#lib/access.ts';
	import { paymentSaid } from '#lib/payment-fields.ts';

	let { data }: PageProps = $props();

	// Someone with Field adds lines and changes the ones they added (#lib/access).
	const field = $derived(data.user?.access === 'field');

	const i = $derived(data.invoice);
	/** The kinds of line added by hand, which open on a screen of their own. */
	const BY_HAND: string[] = ['material', 'bought', 'paid_for'];

	// LINES ON THIS PHONE: added here and waiting to send, or sent and refused.
	// Read from the queue on mount -- the server cannot know them yet -- and
	// again whenever the queue sends, when what it took comes back as the
	// server's own lines.
	let onPhone = $state<QueuedLine[]>([]);
	// Changes made on this phone to lines the server has, by line.
	let changes = $state<QueuedChange[]>([]);
	const changeOf = $derived(new Map(changes.map((q) => [q.change.line_id, q])));
	// A change to a line someone took off while this phone was offline: put it
	// back with the change, or let the change go.
	const putBack = $derived(changes.filter((q) => q.refused?.conflict?.what === 'removed'));
	let stored = $state('');
	async function restore(q: QueuedChange) {
		// A plain copy: what is kept in state is a proxy, which the phone's
		// database cannot store.
		try {
			await enqueueChange({ ...$state.snapshot(q.change), act: 'restore' }, true);
		} catch (e) {
			stored = notKept(e, 'This phone would not save that, so the line is not put back yet.');
			return;
		}
		await send();
		await refreshAll();
	}
	async function letChangeGo(q: QueuedChange) {
		await discardChange(q.change.line_id).catch(() => {});
		await read();
	}
	let waiting = $state(0);
	async function read() {
		try {
			const [all, count, mine] = await Promise.all([
				linesHeld(),
				waitingCount(),
				changesHeld(i.id)
			]);
			// Its own, by its id or by the uuid it was started with on a phone.
			onPhone = all.filter((q) => [i.id, i.client_uuid].includes(q.line.invoice_id));
			changes = mine;
			waiting = count;
		} catch {
			/* a phone that will not open its queue shows the server's lines alone */
		}
	}
	async function send() {
		const sent = await flush().catch(() => null);
		await read();
		if (sent && sent.sent + sent.refused > 0) {
			await refreshAll();
			warm();
		}
	}
	onMount(() => {
		void read().then(send);
		const back = () => void send();
		addEventListener('online', back);
		return () => removeEventListener('online', back);
	});
	const pending = $derived(onPhone.filter((q) => !q.refused));
	const kept = $derived(onPhone.filter((q) => q.refused));
	// A refused line is fixed on the draft's Add a line while it is one, and,
	// once it has gone out, on the phone's own screen for it, from which it goes
	// on the client's next draft.
	const fixAt = (uuid: string) =>
		i.status === 'draft'
			? resolve(`/invoices/[id]/add?fix=${encodeURIComponent(uuid)}`, { id: i.id })
			: resolve(`/invoices/on-phone/add?fix=${encodeURIComponent(uuid)}`);

	// Letting go of a refused line is it gone for good, so it takes a second
	// tap, and the first one says so.
	let confirming = $state<string | null>(null);
	async function letGo(id: string) {
		if (confirming !== id) {
			confirming = id;
			setTimeout(() => {
				if (confirming === id) confirming = null;
			}, 4000);
			return;
		}
		confirming = null;
		await discardLine(id).catch(() => {});
		await read();
	}

	// THE TOTALS, with what is on this phone in them (#lib/draft-totals).
	// Nothing waiting, and they are the server's own figures.
	// A change waiting on this phone counts as made; a line taken off here, as
	// gone.
	const waitingChanges = $derived(changes.filter((q) => !q.refused));
	const t = $derived(
		pending.length === 0 && waitingChanges.length === 0
			? data.totals
			: {
					...data.totals,
					...draftTotals(
						[
							...data.lines.flatMap((l) => {
								const c = changeOf.get(l.id);
								if (c && !c.refused && c.change.act === 'remove') return [];
								const shown = c && !c.refused && c.change.act === 'change' ? c.change.shown : null;
								return [
									{
										kind: l.kind,
										amount: shown?.amount ?? l.amount,
										taxable: shown?.taxable ?? l.taxable,
										rate: shown?.tax_rate_pct ?? l.tax_rate_pct
									}
								];
							}),
							...pending.map((q) => ({
								kind: q.line.shown.kind,
								amount: q.line.shown.amount,
								taxable: q.line.shown.taxable,
								rate: q.line.shown.tax_rate_pct
							}))
						],
						data.rounding,
						data.places
					)
				}
	);

	// Reg 1701: the measure is what was sold taxable, less what was already
	// taxed when it was bought. What is left is the markup. The server's
	// figures, which take in a line once it arrives.
	const r = $derived(data.totals);
	const netTaxable = $derived(
		r.resold === null
			? null
			: Decimal.from(r.taxable_measure).sub(r.resold).toFixed(currencyPlaces())
	);
	// What credit notes that stand gave back of its tax, each on the return for
	// the period it was issued in (#lib/server/sales-tax).
	const givenBack = $derived(data.notes.filter((n) => !n.voided_on && Number(n.tax) > 0));
	const dueOnReturn = $derived(
		r.due_on_return === null
			? null
			: Decimal.from(r.due_on_return)
					.sub(sum(givenBack.map((n) => n.tax)))
					.toFixed(currencyPlaces())
	);

	// The rate and who levied each piece of it: a return allocates each
	// separately, so the invoice that charged them says which is which.
	const made = (x: { rate_pct: string | null; pieces: TaxPiece[] | null }) =>
		x.pieces ? `${pct(x.rate_pct)} (${levied(x.pieces, data.kinds)})` : pct(x.rate_pct);
	// The one rate its taxed lines were charged, where there is one; otherwise each.
	const oneRate = $derived(data.rates.length === 1 ? data.rates[0] : null);

	// The schema's own words for what a line is. A label that says "goods" over
	// a taxed labour line is the page asserting something the data did not.
	const KIND: Record<string, string> = {
		service: 'services',
		material: 'goods',
		recurring: 'agreements',
		adjustment: 'adjustments',
		bought: 'goods',
		paid_for: 'expenses'
	};
	const listed = (kinds: string[]) => {
		const words = [...new Set(kinds.map((k) => KIND[k] ?? k))];
		if (words.length === 0) return '';
		if (words.length === 1) return words[0];
		return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
	};

	// THE CLIENT'S LINK, once it is sent: copied, or handed to the phone's share
	// sheet. What sending did with it arrives as ?link=, and is said once.
	let handed = $state(page.url.searchParams.get('link'));
	let canShare = $state(false);
	onMount(() => (canShare = typeof navigator.share === 'function'));
	async function copyLink() {
		if (!i.link) return;
		await navigator.clipboard
			.writeText(i.link)
			.then(() => (handed = 'copied'))
			.catch(() => {});
	}
	async function shareLink() {
		if (!i.link) return;
		await navigator
			.share({ title: `Invoice ${i.number}`, url: i.link })
			.then(() => (handed = 'shared'))
			.catch(() => {});
	}

	const period = $derived(i.period_start ? monthOf(i.period_start) : null);
	const sub = $derived([i.who, period].filter(Boolean).join(' · '));
	const title = $derived(i.status === 'draft' ? `Draft ${i.number}` : i.number);
</script>

<Top {title} {sub} back={resolve('/invoices')} backLabel="Invoices">
	{#snippet actions()}
		{#if i.status === 'draft'}
			<LinkButton size="small" href={resolve('/invoices/[id]/add', { id: i.id })}>
				Add a line
			</LinkButton>
			{#if opens(data.user?.access, '/invoices/[id]/send')}
				<LinkButton
					variant="primary"
					size="small"
					href={resolve('/invoices/[id]/send', { id: i.id })}
				>
					Send
				</LinkButton>
			{/if}
		{:else if i.status === 'sent' && Number(data.totals.owed) > 0 && opens(data.user?.access, '/clients/[id]/payments/new')}
			<LinkButton
				variant="primary"
				size="small"
				href="{resolve('/clients/[id]/payments/new', { id: i.client })}?invoice={i.id}"
			>
				Record a payment
			</LinkButton>
		{/if}
	{/snippet}
</Top>

<OfflineBanner asOf={data.as_of} {waiting} />

<div class="pad">
	{#each data.movedIn as m (m.number)}
		<Banner
			variant="warning"
			title="{m.number} went out{m.sent_at
				? ` at ${clock(m.sent_at, personalZone())} on ${datedAt(m.sent_at, personalZone())}`
				: ''} while {m.lines === 1
				? 'a line'
				: `${m.lines} lines`} added to it on a phone {m.lines === 1
				? 'was'
				: 'were'} on the way. {m.lines === 1
				? 'It'
				: 'They'} could not join it, so this draft was started for {i.who}, and took the next number when it reached the server."
		/>
	{/each}
	{#each data.movedOut as m (m.id)}
		<Banner variant="warning">
			{#snippet title()}
				{m.lines === 1 ? 'A line' : `${m.lines} lines`} added to this on a phone after it went out
				{m.lines === 1 ? 'is' : 'are'} on
				<a href={resolve('/invoices/[id]', { id: m.id })}>{m.number}</a>.
			{/snippet}
		</Banner>
	{/each}
	{#if stored}
		<Banner variant="critical" title={stored} />
	{/if}

	<div class="state">
		{#if i.status === 'draft'}
			<Label variant="attention">Draft</Label>
			{#if i.by_reckon}<Label variant="secondary">Started by reckon</Label>{/if}
			<span class="muted">
				{money(t.due)} due · {i.terms
					? `net ${i.terms}`
					: i.due_on
						? day(i.due_on)
						: 'no terms set'} · assembled {clock(i.assembled, personalZone())}
			</span>
		{:else}
			<!-- Paid is what is owed coming to nothing, not a status (0028). -->
			{#if i.status === 'void'}
				<Label variant="danger">Voided</Label>
			{:else if Number(data.totals.owed) === 0}
				<Label variant="success">Paid</Label>
			{:else}
				<Label variant="success">Sent</Label>
			{/if}
			<span class="muted">
				{Number(data.totals.owed) === 0
					? `${money(data.totals.due)} paid`
					: `${money(data.totals.owed)} owed of ${money(data.totals.due)}`} · {day(i.issued_on)} · due
				{day(i.due_on)}
			</span>
			<!-- It keeps the name it went to; the client's own may have moved on since. -->
			{#if i.who !== i.now}<span class="muted">Sent to {i.who}, now {i.now}</span>{/if}
		{/if}
	</div>

	{#if putBack.length}
		<section class="box" aria-labelledby="back-h">
			<div class="box-h">
				<h2 class="box-t" id="back-h">Taken off while this phone was offline</h2>
			</div>
			{#each putBack as q (q.change.line_id)}
				{const gone = $derived(q.refused?.conflict)}
				<div class="box-row held">
					<span class="n">{q.change.shown.description}</span>
					<p class="refusal">
						{gone?.what === 'removed' ? (gone.by ?? 'Someone') : 'Someone'} took it off{gone?.what ===
						'removed'
							? ` at ${clock(gone.at, personalZone())}`
							: ''}. Your change to it waits on this phone.
					</p>
					<div class="acts">
						<Button size="small" variant="primary" onclick={() => restore(q)}>
							Put it back, with your change
						</Button>
						<Button size="small" onclick={() => letChangeGo(q)}>Let your change go</Button>
					</div>
				</div>
			{/each}
		</section>
	{/if}
	{#if kept.length}
		<section class="box" aria-labelledby="kept-h">
			<div class="box-h"><h2 class="box-t" id="kept-h">Not added</h2></div>
			{#each kept as q (q.line.client_uuid)}
				{const l = $derived(q.line.shown)}
				<div class="box-row held">
					<span class="n">{l.description}</span>
					<span class="sub">{l.detail} · {money(l.amount)}</span>
					<p class="refusal">
						Refused: {q.refused?.detail} It is kept on this phone until it is fixed or let go.
					</p>
					<div class="acts">
						<LinkButton size="small" variant="primary" href={fixAt(q.line.client_uuid)}>
							Fix
						</LinkButton>
						<Button size="small" onclick={() => letGo(q.line.client_uuid)}>
							{confirming === q.line.client_uuid ? 'Tap again to discard' : 'Discard'}
						</Button>
					</div>
				</div>
			{/each}
		</section>
	{/if}

	{#if i.link}
		<section class="box" aria-labelledby="link-h">
			<div class="box-h"><h2 class="box-t" id="link-h">The client’s link</h2></div>
			<div class="box-row held">
				<span class="link-text">{i.link.replace(/^https?:\/\//, '')}</span>
				<span class="sub">
					{handed === 'copied'
						? 'Sent, and the link is copied.'
						: handed === 'shared'
							? 'Sent, and the link is shared.'
							: handed === 'sent'
								? 'Sent. Share the link from here.'
								: 'Opens without signing in. Anyone with it can see this invoice.'}
				</span>
				<div class="acts">
					<Button type="button" size="small" onclick={copyLink}>Copy</Button>
					{#if canShare}
						<Button type="button" size="small" onclick={shareLink}>Share</Button>
					{/if}
				</div>
			</div>
		</section>
	{/if}

	<section class="box" aria-labelledby="lines-h">
		<div class="box-h"><h2 class="box-t" id="lines-h">Lines</h2></div>
		{#each data.lines as l (l.id)}
			{#if l.trip_leg_id || l.time_entry_id}
				<!-- Drawn from work: its own screen says which, and takes it off to
				     wait on Unbilled. -->
				<a
					class="box-row line"
					href={resolve('/invoices/[id]/lines/[line]', { id: i.id, line: l.id })}
				>
					<span class="what">
						<span class="n">{l.description}</span>
						{#if l.detail}<span class="sub">{l.detail}</span>{/if}
					</span>
					<span class="fig">
						<span class="v">{money(l.amount)}</span>
						<span class="sub">{quantity(l.qty)} × {quantity(l.unit_price)}</span>
					</span>
				</a>
			{:else if l.kind === 'recurring'}
				<!-- An agreement's charge: its own screen gives the period, or takes it
				     off to wait on Unbilled. -->
				<a
					class="box-row line"
					href={resolve('/invoices/[id]/lines/[line]', { id: i.id, line: l.id })}
				>
					<span class="what">
						<span class="n">{l.description}</span>
						{#if l.detail}<span class="sub">{l.detail}{l.taxable ? ' · taxable' : ''}</span>{/if}
					</span>
					<span class="fig">
						<span class="v">{money(l.amount)}</span>
						<span class="sub">{quantity(l.qty)} × {quantity(l.unit_price)}</span>
					</span>
				</a>
			{:else if BY_HAND.includes(l.kind)}
				{const c = $derived(changeOf.get(l.id))}
				<!-- Added by hand: its own screen has its receipt, what it billed,
				     its history, and -- on a draft -- changing it or taking it off. -->
				<a
					class="box-row line"
					href={resolve('/invoices/[id]/lines/[line]', { id: i.id, line: l.id })}
				>
					<span class="what">
						<span class="n">{l.description}</span>
						{#if l.detail}<span class="sub">{l.detail}{l.taxable ? ' · taxable' : ''}</span>{/if}
						{#if l.receipt || l.moved_from || c || l.tax_by_hand || (field && l.mine)}
							<LabelGroup as="span" class="labs">
								{#if field && l.mine}<Label variant="secondary">Added by you</Label>{/if}
								{#if l.receipt}<Label variant="secondary">Receipt</Label>{/if}
								{#if l.tax_by_hand}<Label variant="secondary">Tax set by hand</Label>{/if}
								{#if l.moved_from}<Label variant="secondary">Moved from {l.moved_from}</Label>{/if}
								{#if c?.refused?.conflict?.what === 'collided'}
									<Label variant="attention">Changed in two places</Label>
								{:else if c?.refused?.conflict?.what === 'changed'}
									<Label variant="attention">Taken off here, changed since</Label>
								{:else if c?.refused}
									<Label variant="danger">Change refused</Label>
								{:else if c?.change.act === 'remove'}
									<Label variant="accent">Taken off on this phone</Label>
								{:else if c}
									<Label variant="accent">Changed on this phone</Label>
								{/if}
							</LabelGroup>
						{/if}
					</span>
					<span class="fig">
						<span class="v">{money(l.amount)}</span>
						<span class="sub">
							{quantity(l.qty)}{l.unit ? ` ${l.unit}` : ''} × {quantity(l.unit_price)}
						</span>
					</span>
				</a>
			{:else}
				<div class="box-row line">
					<span class="what">
						<span class="n">{l.description}</span>
						{#if l.detail}<span class="sub">{l.detail}{l.taxable ? ' · taxable' : ''}</span>{/if}
					</span>
					<span class="fig">
						<span class="v">{money(l.amount)}</span>
						<span class="sub">
							{quantity(l.qty)}{l.unit ? ` ${l.unit}` : ''} × {quantity(l.unit_price)}
						</span>
					</span>
				</div>
			{/if}
		{/each}

		{#each pending as q (q.line.client_uuid)}
			{const l = $derived(q.line.shown)}
			<div class="box-row line">
				<span class="what">
					<span class="n">{l.description}</span>
					<span class="sub">{l.detail}{l.taxable ? ' · taxable' : ''}</span>
					<LabelGroup as="span" class="labs">
						{#if q.line.receipt}<Label variant="secondary">Receipt</Label>{/if}
						{#if l.tax_by_hand}<Label variant="secondary">Tax set by hand</Label>{/if}
						<Label variant="accent">On this phone</Label>
					</LabelGroup>
				</span>
				<span class="fig">
					<span class="v">{money(l.amount)}</span>
					<span class="sub">{quantity(l.qty)} {l.unit} × {quantity(l.unit_price)}</span>
				</span>
			</div>
		{/each}

		{#if Number(t.untaxed) > 0}
			<div class="box-row line">
				<span class="what">
					<span class="sub">{listed(t.untaxed_kinds) || 'Untaxed'}, not taxable</span>
				</span>
				<span class="v muted">{money(t.untaxed)}</span>
			</div>
		{/if}

		{#if Number(t.tax) > 0}
			<div class="box-row line">
				<span class="what">
					<span class="sub">
						Sales tax{oneRate?.area ? ` · ${oneRate.area} ${made(oneRate)}` : ''}{listed(
							t.taxed_kinds
						)
							? ` on ${listed(t.taxed_kinds)}`
							: ''}
					</span>
					{#if !oneRate}
						{#each data.rates as x (`${x.area} ${x.rate_pct} ${JSON.stringify(x.pieces)}`)}
							<span class="sub">{x.area ? `${x.area} ` : ''}{made(x)}</span>
						{/each}
					{/if}
					{#if data.lines.find((l) => l.taxable && l.where_from)}
						<span class="sub">
							From {data.lines.find((l) => l.taxable && l.where_from)?.where_from}, where the work
							happened
						</span>
					{/if}
				</span>
				<span class="v muted">{money(t.tax)}</span>
			</div>
		{/if}

		<div class="box-row line tot">
			<span class="what"><span class="n">Due</span></span>
			<span class="v">{money(t.due)}</span>
		</div>
	</section>

	{#if data.payments.length || data.credited.length}
		<section class="box" aria-labelledby="paid-h">
			<div class="box-h">
				<h2 class="box-t" id="paid-h">
					{data.credited.length && !data.payments.length
						? 'Credited'
						: data.credited.length
							? 'Paid and credited'
							: 'Payments'}
				</h2>
			</div>
			{#each data.payments as x (x.id)}
				<a
					class="box-row line"
					href={resolve('/clients/[id]/payments/[payment]', { id: i.client, payment: x.id })}
				>
					<span class="what">
						<span class="n">{paymentSaid(x.method, x.reference)}</span>
						<span class="sub">{day(x.received_on)} · entered by {x.entered_by}</span>
					</span>
					<span class="v">{money(x.amount)}</span>
				</a>
			{/each}
			{#each data.credited as x (x.id)}
				<a class="box-row line" href={resolve('/credit-notes/[id]', { id: x.id })}>
					<span class="what">
						<span class="n">Credit note {x.number}</span>
						<span class="sub">
							{day(x.issued_on)} · {x.own ? 'corrects this invoice' : 'their credit, from another'}
						</span>
					</span>
					<span class="v">{money(x.amount)}</span>
				</a>
			{/each}
			<div class="box-row line tot">
				<span class="what"><span class="n">Owed</span></span>
				<span class="v">{money(data.totals.owed)}</span>
			</div>
		</section>
	{/if}

	{#if i.status === 'sent' && (data.notes.length || opens(data.user?.access, '/invoices/[id]/credit'))}
		<section class="box" aria-labelledby="notes-h">
			<div class="box-h"><h2 class="box-t" id="notes-h">Credit notes</h2></div>
			{#each data.notes as n (n.id)}
				<a class="box-row line" href={resolve('/credit-notes/[id]', { id: n.id })}>
					<span class="what">
						<span class="n">{n.number}</span>
						<span class="sub">
							{day(n.issued_on)}{n.voided_on ? ` · voided ${day(n.voided_on)}` : ''}
						</span>
					</span>
					<span class={['v', { muted: n.voided_on }]}>{money(n.total)}</span>
				</a>
			{:else}
				<p class="box-row muted">None written against it.</p>
			{/each}
			{#if opens(data.user?.access, '/invoices/[id]/credit')}
				<div class="box-row acts">
					<LinkButton size="small" href={resolve('/invoices/[id]/credit', { id: i.id })}>
						Write a credit note
					</LinkButton>
				</div>
			{/if}
		</section>
	{/if}

	{#if Number(r.taxable_measure) > 0 && r.due_on_return !== null}
		<section class="box" aria-labelledby="return-h">
			<div class="box-h"><h2 class="box-t" id="return-h">What this does to the return</h2></div>
			{#if pending.length}
				<p class="box-row sub">
					Without the {pending.length === 1 ? 'line' : `${pending.length} lines`} on this phone: worked
					out again when {pending.length === 1 ? 'it reaches' : 'they reach'} the server.
				</p>
			{/if}
			<div class="box-row line">
				<span class="what"><span class="n">Taxable measure</span></span>
				<span class="v">{money(r.taxable_measure)}</span>
			</div>
			{#if Number(r.resold) > 0}
				<div class="box-row line">
					<span class="what">
						<span class="n">Less tax-paid purchases resold</span>
						<span class="sub">The ex-tax cost, stored on the line</span>
					</span>
					<span class="v">−{money(r.resold)}</span>
				</div>
			{/if}
			<div class="box-row line">
				<span class="what"><span class="n">Net taxable: the markup</span></span>
				<span class="v">{money(netTaxable)}</span>
			</div>
			{#each givenBack as n (n.id)}
				<div class="box-row line">
					<span class="what">
						<span class="n">Given back by {n.number}</span>
						<span class="sub">On the return for the period of {day(n.issued_on)}</span>
					</span>
					<span class="v">−{money(n.tax)}</span>
				</div>
			{/each}
			<div class="box-row line tot">
				<span class="what"><span class="n">Due on the return</span></span>
				<span class="v">{money(dueOnReturn)}</span>
			</div>
		</section>
	{/if}

	{#if data.takenOff.length}
		<section class="box" aria-labelledby="off-h">
			<div class="box-h"><h2 class="box-t" id="off-h">Taken off</h2></div>
			{#each data.takenOff as g (g.id)}
				<a
					class="box-row line"
					href={resolve('/invoices/[id]/lines/[line]/history', { id: i.id, line: g.id })}
				>
					<span class="what">
						<span class="n">{g.description}</span>
						<span class="sub">
							{g.who ?? 'reckon'} · {datedAt(g.at, personalZone())}, {clock(g.at, personalZone())}
						</span>
					</span>
				</a>
			{/each}
		</section>
	{/if}
</div>

<style>
	.state {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
	}
	.held {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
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
	p.sub {
		margin: 0;
	}
	.what :global(.labs) {
		margin-top: 4px;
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
		flex: 0 0 auto;
		font-family: var(--fontStack-monospace);
		font-weight: 600;
	}
	.tot {
		background: var(--bgColor-muted);
	}
	/* Why the server would not take a line, in its words. */
	.refusal {
		margin: 0;
		color: var(--fgColor-danger);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 6px;
	}
	.link-text {
		font-family: var(--fontStack-monospace);
		font-size: 13px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
</style>
