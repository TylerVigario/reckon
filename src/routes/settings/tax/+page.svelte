<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LinkButton from '#lib/primer/LinkButton.svelte';
	import Button from '#lib/primer/Button.svelte';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Top from '#lib/Top.svelte';
	import Detail from '#lib/Detail.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { parseField } from '#lib/settings-fields.ts';
	import { parseRegistrationField } from '#lib/registration-fields.ts';
	import { AUTHORITY, COLLECTABLE, stateName, typesAreas, type State } from '#lib/us-states.ts';
	import { AGENCY } from '#lib/state-agencies.ts';
	import { readProblem } from '#lib/json.ts';
	import { names } from '#lib/format.ts';
	import type { PageProps } from './$types';

	/**
	 * WHERE THE BUSINESS COLLECTS TAX: each state it is registered in, as a box
	 * of its own -- what it holds and from whom, how often it files, and in
	 * California the Reg 1701 election -- each changed in place (#lib/Detail),
	 * and a way to what it taxes and, where a person types its areas, to them.
	 * Collecting in another state answers, for each kind of sale, whether it
	 * taxes it. Then the business's kinds of sale, and the year a return is cut
	 * to, which is the business's own. The rate is no setting: a site's is its
	 * area's, and the note under them says so.
	 */
	let { data }: PageProps = $props();
	const o = $derived(data.operator);
	const again = () => refreshAll();
	const MONTHS = [
		'January',
		'February',
		'March',
		'April',
		'May',
		'June',
		'July',
		'August',
		'September',
		'October',
		'November',
		'December'
	].map((m, i) => ({ value: String(i + 1), label: m }));

	// The states it could collect in and does not yet.
	const open = $derived(COLLECTABLE.filter((s) => !data.registrations.some((r) => r.state === s)));
	let adding = $state<State | ''>('');
	$effect(() => {
		if (!adding || !open.includes(adding)) adding = open[0] ?? '';
	});
	let working = $state<string | null>(null);
	let why = $state('');

	// Whether the state taxes each kind, said as it is collected in: none assumed.
	let answers = $state<Record<string, string>>({});
	let wrong = $state<Record<string, string>>({});
	async function collect() {
		if (!adding) return;
		wrong = Object.fromEntries(
			data.kinds
				.filter((k) => !answers[k.id])
				.map((k) => [`taxed.${k.id}`, `Whether ${stateName(adding)} taxes it.`])
		);
		if (Object.keys(wrong).length) return;
		working = adding;
		why = '';
		const r = await fetch(`/api/settings/tax/${adding}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ taxed: answers })
		}).catch(() => null);
		working = null;
		if (!r?.ok) {
			const p = r ? await readProblem(r) : null;
			wrong = p?.errors ?? {};
			why = Object.keys(wrong).length
				? ''
				: r
					? (p?.detail ?? 'Not saved.')
					: 'Not saved — no connection.';
			return;
		}
		answers = {};
		await refreshAll();
	}

	/** The kinds a state taxes, as its row says them. */
	const taxedIn = (state: string) =>
		names(data.kinds.filter((k) => k.taxed_in.includes(state)).map((k) => k.name)) ||
		'None of its kinds of sale';
	/** Where a kind is taxed, of the states the business collects in. */
	const taxedWhere = (taxedIn: string[]) =>
		!data.registrations.length
			? 'Collected nowhere yet'
			: taxedIn.length
				? `Taxed in ${names(taxedIn.map(stateName))}`
				: 'Not taxed where the business collects';
	/** What is sold as a kind: its materials and services. */
	const soldAs = (k: { materials: number; services: number }) =>
		[
			k.materials ? `${k.materials} ${k.materials === 1 ? 'material' : 'materials'}` : '',
			k.services ? `${k.services} ${k.services === 1 ? 'service' : 'services'}` : ''
		]
			.filter(Boolean)
			.join(' · ') || 'Nothing is this kind yet';

	// Stopping is said before it is done: a second tap stops it.
	let stopping = $state<string | null>(null);
	async function stop(state: string) {
		if (stopping !== state) {
			stopping = state;
			setTimeout(() => {
				if (stopping === state) stopping = null;
			}, 4000);
			return;
		}
		stopping = null;
		working = state;
		why = '';
		const r = await fetch(`/api/settings/tax/${state}`, { method: 'DELETE' }).catch(() => null);
		working = null;
		if (!r?.ok) {
			why = r ? ((await readProblem(r))?.detail ?? 'Not saved.') : 'Not saved — no connection.';
			return;
		}
		await refreshAll();
	}
</script>

<Top
	title="Tax"
	sub="Where it is collected, and how it is filed"
	back={resolve('/settings')}
	backLabel="Settings"
/>

<div class="pad">
	{#each data.registrations as r (r.state)}
		{const endpoint = $derived(`/api/settings/tax/${r.state}`)}
		<section class="box" aria-labelledby="reg-{r.state}-h">
			<div class="box-h">
				<h2 class="box-t" id="reg-{r.state}-h">{stateName(r.state)}</h2>
				<Button
					type="button"
					size="small"
					onclick={() => stop(r.state)}
					loading={working === r.state}
					loadingAnnouncement="Stopping"
				>
					{stopping === r.state ? 'Tap again to stop' : 'Stop collecting'}
				</Button>
			</div>
			{#if stopping === r.state}
				<p class="box-row im warn" role="status">
					<Octicon name="alert" />Nothing billed in {stateName(r.state)} is taxed from then on. What was
					taxed there already keeps its tax.
				</p>
			{/if}
			<Detail
				name="held"
				label="Registration"
				value={r.held}
				placeholder="Seller's permit"
				{endpoint}
				validate={parseRegistrationField}
				onsaved={again}
			/>
			<Detail
				name="agency"
				label="Agency"
				value={r.agency}
				placeholder={AUTHORITY[r.state as State]?.short ?? 'Who the return goes to'}
				{endpoint}
				validate={parseRegistrationField}
				onsaved={again}
			/>
			<Detail
				name="filing_basis"
				label="Filed"
				value={r.filing_basis ?? ''}
				options={[
					{ value: '', label: 'Not set' },
					{ value: 'annual', label: 'Yearly' },
					{ value: 'quarterly', label: 'Quarterly' },
					{ value: 'monthly', label: 'Monthly' }
				]}
				{endpoint}
				validate={parseRegistrationField}
				onsaved={again}
			/>
			{#if r.state === 'CA'}
				<Detail
					name="claims_tax_paid_purchases_resold"
					label="Tax-paid purchases resold"
					value={r.claims_tax_paid_purchases_resold ? 'true' : 'false'}
					options={[
						{ value: 'true', label: 'Claimed: tax already paid comes off the measure' },
						{ value: 'false', label: 'Not claimed' }
					]}
					{endpoint}
					validate={parseRegistrationField}
					onsaved={again}
				>
					{#snippet caption()}An election, so it is recorded rather than worked out.{/snippet}
				</Detail>
			{/if}
			<a class="box-row kv" href={resolve('/settings/tax/[state]', { state: r.state })}>
				<span class="kv-l">What it taxes</span>
				<span class="kv-v">
					<span>{taxedIn(r.state)}</span>
					<span class="kv-s">Each kind of sale, as {stateName(r.state)} answers it</span>
				</span>
			</a>
			{#if typesAreas(r.state)}
				<a class="box-row kv" href={resolve('/settings/tax/[state]', { state: r.state })}>
					<span class="kv-l">Tax areas</span>
					<span class="kv-v">
						<span>{r.areas ? `${r.areas} typed` : 'None typed yet'}</span>
						{#if r.unconfirmed}
							<span class="im warn">
								<Octicon name="alert" />{r.unconfirmed === 1
									? 'One not confirmed this quarter'
									: `${r.unconfirmed} not confirmed this quarter`}
							</span>
						{:else}
							<span class="kv-s">
								As {AGENCY[r.state as State]?.short ?? 'the state'}’s table has them
							</span>
						{/if}
					</span>
				</a>
			{/if}
		</section>
	{/each}

	{#if !data.registrations.length || open.length}
		<section class="box" aria-labelledby="collect-h">
			<div class="box-h">
				<h2 class="box-t" id="collect-h">
					{data.registrations.length ? 'Collect in another state' : 'Where it is collected'}
				</h2>
			</div>
			{#if !data.registrations.length}
				<p class="box-row none">Nowhere, so nothing is taxed.</p>
			{/if}
			{#if open.length}
				<form
					class="box-row add"
					onsubmit={(e) => {
						e.preventDefault();
						void collect();
					}}
				>
					<label class="fc-l" for="collect-in">State</label>
					<select id="collect-in" class="ti" bind:value={adding}>
						{#each open as s (s)}<option value={s}>{stateName(s)}</option>{/each}
					</select>
					<fieldset class="answers">
						<legend class="fc-l">What {adding ? stateName(adding) : 'it'} taxes</legend>
						<p class="fc-c">
							Each kind of sale, from its own rules. Nothing is assumed: none is taxed or untaxed
							until it is said.
						</p>
						{#each data.kinds as k (k.id)}
							{const e = $derived(wrong[`taxed.${k.id}`])}
							<div class="answer">
								<label class="fc-l" for="ans-{k.id}">
									{k.name}{#if !k.active}<span class="kv-s"> · retired</span>{/if}
								</label>
								<select
									id="ans-{k.id}"
									class="ti"
									bind:value={answers[k.id]}
									aria-invalid={e ? 'true' : undefined}
									aria-describedby={e ? `ans-${k.id}-e` : undefined}
								>
									<option value="" disabled selected>Choose</option>
									<option value="true">Taxed</option>
									<option value="false">Not taxed</option>
								</select>
								{#if e}<p class="fc-e" id="ans-{k.id}-e"><Octicon name="alert" />{e}</p>{/if}
							</div>
						{/each}
					</fieldset>
					<div>
						<Button
							type="submit"
							loading={working !== null && working === adding}
							loadingAnnouncement="Saving"
						>
							Collect tax there
						</Button>
					</div>
				</form>
			{/if}
		</section>
	{/if}
	{#if why}<p class="fc-e" role="alert"><Octicon name="alert" />{why}</p>{/if}

	<section class="box" aria-labelledby="kinds-h">
		<div class="box-h">
			<h2 class="box-t" id="kinds-h">Kinds of sale</h2>
			<LinkButton size="small" href={resolve('/settings/tax/kinds/new')}>New kind</LinkButton>
		</div>
		{#each data.kinds as k (k.id)}
			<a class="box-row kind" href={resolve('/settings/tax/kinds/[kind]', { kind: k.id })}>
				<span class="what">
					<span class="n">{k.name}</span>
					<span class="sub">{taxedWhere(k.taxed_in)} · {soldAs(k)}</span>
				</span>
				{#if !k.active}<Label variant="secondary">Retired</Label>{/if}
			</a>
		{/each}
	</section>

	<section class="box" aria-labelledby="year-h">
		<div class="box-h"><h2 class="box-t" id="year-h">Filing year</h2></div>
		<Detail
			name="fiscal_year_end_month"
			label="Year ends"
			value={o?.fiscal_year_end_month ? String(o.fiscal_year_end_month) : ''}
			options={[{ value: '', label: 'Not set' }, ...MONTHS]}
			shown={o?.fiscal_year_end_month
				? `The last day of ${MONTHS[o.fiscal_year_end_month - 1].label}`
				: 'Not set'}
			endpoint="/api/settings"
			validate={parseField}
			onsaved={again}
		/>
	</section>

	<p class="note">
		Every material and service is one kind of sale, and whether a line is taxed is its kind’s answer
		in its site’s state. A line already on a draft keeps its tax until it is changed.
	</p>
	{#if data.registrations.some((r) => r.state === 'CA')}
		<p class="note">
			No rate is set here. Every California site’s rate is what CDTFA says for its address, asked as
			the site is made and kept in sync by the server.
		</p>
	{/if}
	{#if data.registrations.some((r) => typesAreas(r.state))}
		<p class="note">
			Anywhere else a site’s rate is its tax area’s, typed in from the state’s own table and
			confirmed each quarter, when rates and boundaries change. A person chooses which area a site
			is in, on its Tax tab.
		</p>
	{/if}
</div>

<style>
	.none {
		margin: 0;
		color: var(--fgColor-muted);
	}
	.add {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
	}
	.answers {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 6px 0 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.answers .fc-c {
		margin: 0;
	}
	.answer {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.kind {
		display: flex;
		align-items: center;
		gap: 8px 12px;
		color: inherit;
		text-decoration: none;
	}
	.what {
		flex: 1 1 12rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.n {
		font-weight: 600;
	}
	a.kind:hover .n {
		color: var(--fgColor-accent);
		text-decoration: underline;
	}
	.sub {
		font-size: 12px;
		color: var(--fgColor-muted);
	}
	/* A detail that opens a page of its own: laid out as the details above it. */
	a.kv {
		display: grid;
	}
	/* Primer's inline message: an icon and a line, in the colour of what happened. */
	.im {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin: 0;
		font-size: 14px;
		line-height: 20px;
	}
	.im :global(svg) {
		margin-top: 2px;
	}
	.im.warn {
		color: var(--fgColor-attention);
	}
</style>
