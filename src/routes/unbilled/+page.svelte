<script lang="ts">
	import Label from '#lib/primer/Label.svelte';
	import LabelGroup from '#lib/primer/LabelGroup.svelte';
	import Button from '#lib/primer/Button.svelte';
	import Banner from '#lib/primer/Banner.svelte';
	import Top from '#lib/Top.svelte';
	import Segmented from '#lib/Segmented.svelte';
	import { page } from '$app/state';
	import { count, day, hours, miles, names, periodSaid, radius } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import { readProblem } from '#lib/json.ts';
	import { refreshAll } from '$app/navigation';
	import type { PageProps } from './$types';
	import { resolve } from '$app/paths';

	let { data }: PageProps = $props();
	// What is to be billed, or what was counted and not billed (#lib/Segmented).
	const given = $derived(page.url.searchParams.get('view') === 'given');

	// Who was there: the person a one-person entry names, or a team entry's crew.
	const worked = (crew: string, by: string | null, crewNames: string[] = []) =>
		crew === 'team' ? names(crewNames) : (by ?? 'nobody recorded');

	type Row = {
		key: string;
		/** Where its row opens: the hour, the trip, or the agreement's Charged tab. */
		to: {
			route: '/timesheet/[id]' | '/trips/[id]' | '/catalogue/agreements/[id]/charged';
			id: string;
		};
		title: string;
		aside: string;
		detail: string;
		state: string | null;
		/** Where work taken off goes back on, and the draft it goes on. */
		putOn: { url: string; body?: object; onto: string | null } | null;
		worth: string | null;
		measure: string;
		days: number;
	};

	let working = $state<string | null>(null);
	let problem = $state('');
	/** Why work put back on waits all the same, by row. */
	let waits = $state<Record<string, string>>({});

	async function putOn(r: Row) {
		if (!r.putOn) return;
		problem = '';
		working = r.key;
		const res = await fetch(r.putOn.url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(r.putOn.body ?? {})
		}).catch(() => null);
		working = null;
		if (!res) {
			problem = 'Not put on — no connection.';
			return;
		}
		if (!res.ok) {
			const b = await readProblem(res);
			problem = b.detail ?? b.title ?? 'That was not put on.';
			return;
		}
		const done = (await res.json()) as { why: string | null };
		if (done.why) waits = { ...waits, [r.key]: done.why };
		await refreshAll();
	}

	// Time, travel and agreements' charges in one list, oldest first, because
	// age is the only thing that decides which to chase and it does not care
	// which kind it is. Work taken off a draft is put back on here; a charge,
	// from its agreement.
	const rows = $derived<Row[]>(
		[
			...data.work.map((w) => ({
				key: `t${w.id}`,
				to: { route: '/timesheet/[id]' as const, id: w.id },
				title: w.who,
				aside: w.service,
				detail: [
					worked(w.crew, w.worked_by, w.crew_names),
					day(w.worked_on),
					w.site ?? 'no address on file'
				]
					.filter(Boolean)
					.join(' · '),
				state: w.state,
				putOn: w.kept_off
					? { url: `/api/time/${w.id}/put-on`, onto: data.draftOf[w.entity_id] ?? null }
					: null,
				worth: w.worth,
				measure: `${hours(w.hours)}${w.heads > 1 ? ` ×${w.heads}` : ''}`,
				days: w.days
			})),
			...data.travel.map((t) => ({
				key: `m${t.id}`,
				to: { route: '/trips/[id]' as const, id: t.trip_id },
				title: t.who ?? 'Travel',
				aside: Number(t.hours) > 0 ? 'Mileage and drive time' : 'Mileage',
				detail: [t.driver, day(t.travelled_on), t.site].filter(Boolean).join(' · '),
				state: t.state,
				putOn: t.kept_off
					? {
							url: `/api/trips/${t.trip_id}/put-on`,
							body: { entity_id: t.entity_id },
							onto: data.draftOf[t.entity_id] ?? null
						}
					: null,
				worth: t.worth,
				measure: Number(t.hours) > 0 ? `${miles(t.miles)} · ${hours(t.hours)}` : miles(t.miles),
				days: t.days
			})),
			...data.charges.map((c) => ({
				key: `c${c.id}`,
				to: { route: '/catalogue/agreements/[id]/charged' as const, id: c.agreement_id },
				title: c.who,
				aside: `${c.kind} agreement${c.site ? ` · ${c.site}` : ''}`,
				detail: periodSaid({ start: c.period_start, end: c.period_end }),
				state: 'Taken off a draft: it goes back on from its agreement.',
				putOn: null,
				worth: c.amount,
				measure: 'charged',
				days: c.days
			}))
		].sort((a, b) => b.days - a.days)
	);

	// Not billable, newest first: hours given away, and travel inside the free
	// radius, which bills nothing.
	const givenRows = $derived(
		[
			...data.given.map((g) => ({
				key: `g${g.id}`,
				href: null,
				title: `${g.service}${g.who ? ` · ${g.who}` : ''}`,
				detail: [worked('one', g.worked_by), day(g.worked_on), g.site].filter(Boolean).join(' · '),
				measure: hours(g.hours),
				on: g.worked_on
			})),
			...data.free.map((f) => ({
				key: `f${f.id}`,
				href: resolve('/trips/[id]', { id: f.trip_id }),
				title: `${Number(f.hours) > 0 ? 'Mileage and drive time' : 'Mileage'}${f.who ? ` · ${f.who}` : ''}`,
				detail: [f.driver, day(f.travelled_on), f.site, `free within ${radius(f.radius)}`]
					.filter(Boolean)
					.join(' · '),
				measure: Number(f.hours) > 0 ? `${miles(f.miles)} · ${hours(f.hours)}` : miles(f.miles),
				on: f.travelled_on
			}))
		].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))
	);

	const sub = $derived(`${money(data.total)} not yet sent`);
</script>

<Top title="Unbilled work" {sub} back={resolve('/')} backLabel="Today" />

<div class="pad">
	{#if givenRows.length}
		<Segmented
			label="Unbilled work, seen"
			items={[
				{ href: resolve('/unbilled'), label: 'To bill', current: !given },
				{ href: resolve('/unbilled?view=given'), label: 'Not billable', current: given }
			]}
		/>
	{/if}

	{#if problem}
		<Banner variant="critical" title={problem} />
	{/if}

	{#if !given || !givenRows.length}
		<section class="box" aria-labelledby="bill-h">
			<div class="box-h">
				<h2 class="box-t" id="bill-h">To bill, oldest first</h2>
				{#if data.overdue}
					<Label variant="attention">{data.overdue} past {count(data.alertDays, 'day')}</Label>
				{:else}
					<Label variant="secondary">Nothing past {count(data.alertDays, 'day')}</Label>
				{/if}
			</div>
			{#each rows as r (r.key)}
				<div class="box-row item">
					<div class="line">
						<span class="what">
							<a class="n" href={resolve(r.to.route, { id: r.to.id })}>
								{r.title}{r.aside ? ` · ${r.aside}` : ''}
							</a>
							<span class="sub">{r.detail}</span>
							{#if r.state}<span class="sub why">{waits[r.key] ?? r.state}</span>{/if}
							{#if r.days > data.alertDays}
								<LabelGroup as="span" class="labs">
									<Label variant="attention">Past {count(data.alertDays, 'day')}</Label>
								</LabelGroup>
							{/if}
						</span>
						<span class="fig">
							<span class="v">{money(r.worth)}</span>
							<span class="sub">{r.measure} · {count(r.days, 'day', 'narrow')}</span>
						</span>
					</div>
					{#if r.putOn}
						<div class="acts">
							<Button
								type="button"
								size="small"
								variant="primary"
								disabled={working !== null}
								onclick={() => putOn(r)}
							>
								{working === r.key
									? 'Putting it on…'
									: r.putOn.onto
										? `Put on ${r.putOn.onto}`
										: 'Put on a new draft'}
							</Button>
						</div>
					{/if}
				</div>
			{:else}
				<p class="box-row muted">Nothing waiting: everything worked or charged is on an invoice.</p>
			{/each}
			{#if rows.length}
				<div class="box-row line tot">
					<span class="what"><span class="n">Not yet billed</span></span>
					<span class="v">{money(data.total)}</span>
				</div>
			{/if}
		</section>
	{:else}
		<section class="box" aria-labelledby="given-h">
			<div class="box-h"><h2 class="box-t" id="given-h">Not billable, and counted anyway</h2></div>
			{#each givenRows as g (g.key)}
				<svelte:element this={g.href ? 'a' : 'div'} class="box-row line" href={g.href}>
					<span class="what">
						<span class="n">{g.title}</span>
						<span class="sub">{g.detail}</span>
					</span>
					<span class="fig">
						<span class="v muted">—</span>
						<span class="sub">{g.measure}</span>
					</span>
				</svelte:element>
			{/each}
		</section>
	{/if}
</div>

<style>
	.item {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
	}
	.item .line {
		padding: 0;
	}
	a.n {
		color: inherit;
		text-decoration: none;
	}
	a.n:hover {
		text-decoration: underline;
	}
	.why {
		color: var(--fgColor-attention);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: flex-end;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		box-sizing: border-box;
		margin: 0;
		color: inherit;
		text-decoration: none;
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
</style>
