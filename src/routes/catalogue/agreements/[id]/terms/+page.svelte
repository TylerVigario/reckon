<script lang="ts">
	import Detail from '#lib/Detail.svelte';
	import { dated } from '#lib/format.ts';
	import { money } from '#lib/money.svelte.ts';
	import { forInput } from '#lib/currency.ts';
	import { needsTaxedAt, parseAgreementField } from '#lib/agreement-fields.ts';
	import { refreshAll } from '$app/navigation';
	import type { PageProps } from './$types';

	/**
	 * An agreement's Terms tab: what it charges, what kind of sale that is and
	 * where it is taxed, how often, on which day, from when, what happens to a
	 * part period at its end, and whom it was agreed with -- each changed in
	 * place (#lib/Detail). Its charges not gone out follow what is saved
	 * (#lib/server/charges).
	 *
	 * Where its charge is taxed is said of one for the whole client, where some
	 * kind is taxed where the business collects; a site's is taxed at its site.
	 * A kind taxed there needs the site first, which its choice says.
	 */
	let { data }: PageProps = $props();
	const a = $derived(data.agreement);
	const endpoint = $derived(`/api/agreements/${data.agreement.id}`);
	const INTERVALS = [
		{ value: 'weekly', label: 'Week' },
		{ value: 'monthly', label: 'Month' },
		{ value: 'quarterly', label: 'Quarter' },
		{ value: 'annually', label: 'Year' }
	];
	const forWhole = $derived(a.site_id === null && data.taxed.length > 0);
	const needsWhere = $derived(needsTaxedAt(a, data.taxed));
	const siteName = (id: string | null) =>
		id ? (data.sites.find((s) => s.id === id)?.display ?? 'A site since taken off') : 'No site';
	const kindOrWhere = (name: string, raw: string) => {
		const parsed = parseAgreementField(name, raw);
		if (parsed.ok && !a.taxed_at_site_id && needsTaxedAt({ ...a, sale_kind_id: raw }, data.taxed))
			return {
				ok: false as const,
				why: 'It is taxed where the business collects: choose the site its charge is taxed at first.'
			};
		return parsed;
	};
	const PRORATIONS = [
		{ value: 'daily', label: 'Charge the days it ran' },
		{ value: 'none', label: 'Charge the whole period' }
	];
</script>

<section class="box" aria-labelledby="terms-h">
	<div class="box-h"><h2 class="box-t" id="terms-h">What it charges</h2></div>
	<Detail
		name="price"
		label="Price"
		value={forInput(a.price)}
		shown={money(a.price)}
		inputmode="decimal"
		required
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
	<Detail
		name="sale_kind_id"
		label="Kind of sale"
		value={a.sale_kind_id}
		shown={data.kinds.find((k) => k.id === a.sale_kind_id)?.name ?? 'A kind since removed'}
		options={data.kinds.map((k) => ({ value: k.id, label: k.name }))}
		hint="What its charge is sold as, which each state the business collects in taxes or not."
		{endpoint}
		validate={kindOrWhere}
		onsaved={() => refreshAll()}
	/>
	{#if forWhole}
		<Detail
			name="taxed_at_site_id"
			label="Taxed at"
			value={a.taxed_at_site_id ?? ''}
			shown={siteName(a.taxed_at_site_id)}
			options={[
				...(needsWhere ? [] : [{ value: '', label: 'No site' }]),
				...data.sites.map((s) => ({ value: s.id, label: s.display ?? 'A site' }))
			]}
			hint={needsWhere
				? 'Its kind is taxed where the business collects, so its charge is taxed at this site.'
				: 'Needed only where its kind is taxed where the business collects.'}
			{endpoint}
			validate={parseAgreementField}
			onsaved={() => refreshAll()}
		/>
	{/if}
	<Detail
		name="billing_interval"
		label="Every"
		value={a.billing_interval}
		options={INTERVALS}
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
	<Detail
		name="billing_anchor_day"
		label="Charged on day"
		value={String(a.billing_anchor_day)}
		inputmode="numeric"
		hint="Of each period. A 31st charges on the last day of a shorter month."
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
	<Detail
		name="starts_on"
		label="Starts"
		type="date"
		value={a.starts_on}
		shown={dated(a.starts_on)}
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
	<Detail
		name="final_period_proration"
		label="If it ends part way through a period"
		value={a.final_period_proration}
		options={PRORATIONS}
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
	<Detail
		name="contact_id"
		label="Agreed with"
		value={a.contact_id ?? ''}
		options={[
			{ value: '', label: 'Nobody in particular' },
			...data.contacts.map((c) => ({ value: c.id, label: c.name }))
		]}
		{endpoint}
		validate={parseAgreementField}
		onsaved={() => refreshAll()}
	/>
</section>
