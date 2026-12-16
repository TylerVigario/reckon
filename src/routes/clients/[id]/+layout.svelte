<script lang="ts">
	import Top from '#lib/Top.svelte';
	import RecordHead from '#lib/RecordHead.svelte';
	import ActionMenu, { type ActionMenuItem } from '#lib/primer/ActionMenu.svelte';
	import Dialog from '#lib/Dialog.svelte';
	import Octicon from '#lib/Octicon.svelte';
	import { money } from '#lib/money.svelte.ts';
	import { readProblem } from '#lib/json.ts';
	import type { Tab } from '#lib/section-tabs.ts';
	import { goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	/**
	 * One client, as a record: their name heading it, whether they are worked
	 * for and what they owe under it, then their tabs, each its own address --
	 * Overview, what they have agreed to, been invoiced and paid; Sites, where
	 * the work is; Contacts, whom to ask for and send the invoices to; Details,
	 * how they pay and are taxed. Someone with Field has Sites and Contacts, and
	 * nothing of what a client owes (#lib/access).
	 *
	 * A site, and the forms that add one or a contact, are screens of their
	 * own under the client, with their own heads.
	 *
	 * Someone with Full has the record's menu beside its name. A client nothing
	 * was recorded for -- added by mistake, or twice -- is removed; one with
	 * anything recorded is not, and says why, and is marked inactive instead: it
	 * stays with all of it, no longer offered for new work or trips
	 * (#lib/server/choices). Each asks first; marking one active again does not.
	 */
	let { data, children }: LayoutProps = $props();

	const c = $derived(data.client);
	const field = $derived(data.user?.access === 'field');
	const id = $derived({ id: c.slug });
	const TABBED = [
		'/clients/[id]',
		'/clients/[id]/sites',
		'/clients/[id]/contacts',
		'/clients/[id]/details'
	];
	const tabbed = $derived(TABBED.includes(page.route.id ?? ''));
	const tabs = $derived<Tab[]>([
		...(field
			? []
			: [
					{
						href: resolve('/clients/[id]', id),
						label: 'Overview',
						current: page.route.id === '/clients/[id]'
					}
				]),
		{
			href: resolve('/clients/[id]/sites', id),
			label: 'Sites',
			count: data.counts.sites,
			current: page.route.id === '/clients/[id]/sites'
		},
		{
			href: resolve('/clients/[id]/contacts', id),
			label: 'Contacts',
			count: data.counts.contacts,
			current: page.route.id === '/clients/[id]/contacts'
		},
		...(field
			? []
			: [
					{
						href: resolve('/clients/[id]/details', id),
						label: 'Details',
						current: page.route.id === '/clients/[id]/details'
					}
				])
	]);
	const endpoint = $derived(`/api/clients/${c.id}`);
	let asking = $state<'idle' | 'remove' | 'inactive'>('idle');
	let working = $state(false);
	let problem = $state('');

	async function send(init: RequestInit, failed: string) {
		problem = '';
		working = true;
		const r = await fetch(endpoint, init).catch(() => null);
		working = false;
		asking = 'idle';
		if (!r) {
			problem = `${failed} — no connection.`;
			return false;
		}
		if (!r.ok) {
			const b = await readProblem(r);
			problem = b.detail ?? Object.values(b.errors ?? {})[0] ?? b.title ?? `${failed}.`;
			return false;
		}
		return true;
	}
	async function setActive(active: boolean) {
		const ok = await send(
			{
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ fields: { active: String(active) } })
			},
			'Not saved'
		);
		if (ok) await refreshAll();
	}
	async function remove() {
		if (await send({ method: 'DELETE' }, 'Not removed')) await goto(resolve('/clients'));
	}

	const menu = $derived<ActionMenuItem[]>([
		c.active
			? { label: 'Mark inactive', onselect: (): void => void (asking = 'inactive') }
			: { label: 'Mark active', onselect: (): void => void setActive(true) },
		'divider' as const,
		{
			label: 'Remove',
			variant: 'danger',
			inactiveText: c.recorded ? 'Work has been recorded for them.' : undefined,
			onselect: (): void => void (asking = 'remove')
		}
	]);

	const owes = $derived(
		c.owed === null
			? null
			: Number(c.owed) > 0
				? `${money(c.owed)} owed · ${c.out} ${Number(c.out) === 1 ? 'invoice' : 'invoices'} out`
				: 'Nothing owed'
	);
</script>

{#if tabbed}
	{#snippet clientActions()}
		<ActionMenu label="Actions for {c.name}" items={menu} />
	{/snippet}
	<Top
		title={c.name}
		back={resolve('/clients')}
		backLabel="Entities"
		actions={field ? undefined : clientActions}
	/>

	<div class="pad">
		<RecordHead label="{c.name}’s record" {tabs}>
			{#snippet state()}
				<span class="lab {c.active ? 'good' : ''}">{c.active ? 'Active' : 'Inactive'}</span>
				{#if owes}<span class="muted">{owes}</span>{/if}
			{/snippet}
		</RecordHead>

		{#if problem}
			<div class="banner crit" role="alert">
				<Octicon name="alert" />
				<div class="banner-m"><p class="banner-t">{problem}</p></div>
			</div>
		{/if}

		{@render children()}
	</div>

	<Dialog
		open={asking === 'remove'}
		title="Remove {c.name}?"
		go="Remove"
		going="Removing…"
		{working}
		tone="danger"
		ongo={remove}
		onclose={() => (asking = 'idle')}
	>
		<p>
			Nothing has been recorded for them. Their sites go with them, and so do their contacts’ links
			to them; the contacts stay. This can’t be undone.
		</p>
	</Dialog>

	<Dialog
		open={asking === 'inactive'}
		title="Mark {c.name} inactive?"
		go="Mark inactive"
		going="Saving…"
		{working}
		ongo={() => void setActive(false)}
		onclose={() => (asking = 'idle')}
	>
		<p>
			They stay, with everything recorded for them, and are no longer offered for new work or trips.
			They can be marked active again.
		</p>
	</Dialog>
{:else}
	{@render children()}
{/if}
