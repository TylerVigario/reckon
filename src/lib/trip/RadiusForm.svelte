<script lang="ts">
	import { untrack } from 'svelte';
	import { readRadius } from '#lib/radius-fields.ts';
	import { readProblem } from '#lib/json.ts';
	import Octicon from '#lib/Octicon.svelte';

	/**
	 * The free radius from a day: miles one way from the base, inside which
	 * travel bills nothing, or none (#lib/server/valuation/radius).
	 *
	 * It adds a row, as a price does. The radius in force is left as it was, so
	 * a trip driven before the change bills as it did.
	 *
	 * A Primer form in a dialog: each label above its field, what it means
	 * below; the dialog's button sends it (save).
	 */
	let {
		today,
		preset = null,
		onsaved,
		onsaving
	}: {
		today: string;
		/** The radius in force, so its miles start filled in. */
		preset?: { miles: string | null } | null;
		onsaved: () => void;
		/** Told when it starts and stops being sent: the dialog's button says so. */
		onsaving?: (busy: boolean) => void;
	} = $props();

	const start = untrack(() => preset);
	let none = $state(Boolean(start && start.miles === null));
	let miles = $state(start?.miles ? String(Number(start.miles)) : '');
	let from = $state(untrack(() => today));
	let errors = $state<Record<string, string>>({});
	let saying = $state('');

	/** Sent from the dialog it is in: its own button, not one of the form's. */
	let sending = false;
	export async function save() {
		if (sending) return;
		const fields = { miles: none ? '' : miles, effective_from: from };
		const local = readRadius(fields);
		if (!none && !miles.trim()) local.errors.miles = 'How far, one way.';
		errors = local.errors;
		saying = '';
		if (Object.keys(errors).length) return;
		sending = true;
		onsaving?.(true);
		const r = await fetch('/api/settings/radius', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ fields })
		}).catch(() => null);
		sending = false;
		onsaving?.(false);
		if (!r) {
			saying = 'Not saved — no connection.';
			return;
		}
		if (!r.ok) {
			const b = await readProblem(r);
			errors = b.errors ?? {};
			saying = Object.keys(errors).length ? '' : (b.detail ?? b.title ?? 'That did not save.');
			return;
		}
		onsaved();
	}
</script>

{#snippet wrong(key: string)}
	{#if errors[key]}
		<p class="fc-e" id="r-{key}-e"><Octicon name="alert" />{errors[key]}</p>
	{/if}
{/snippet}

<div class="form">
	<fieldset class="fc">
		<legend class="fc-l">Travel near the base</legend>
		<label class="rad">
			<input type="radio" name="r-none" value={false} bind:group={none} />
			<span><span class="rad-t">Free within a radius</span></span>
		</label>
		<label class="rad">
			<input type="radio" name="r-none" value={true} bind:group={none} />
			<span><span class="rad-t">No free radius</span></span>
		</label>
	</fieldset>

	{#if !none}
		<div class="fc">
			<label class="fc-l" for="r-miles">Free within</label>
			<span class="tv">
				<input
					id="r-miles"
					class="ti"
					inputmode="decimal"
					autocomplete="off"
					bind:value={miles}
					aria-invalid={errors.miles ? 'true' : undefined}
					aria-describedby={errors.miles ? 'r-miles-e' : 'r-miles-c'}
				/>
				<span class="tv-v" aria-hidden="true">miles</span>
			</span>
			{#if errors.miles}
				{@render wrong('miles')}
			{:else}
				<p class="fc-c" id="r-miles-c">
					One way from the base. What a trip drives for a site this near, by half its round trip,
					bills nothing: neither its miles nor its time.
				</p>
			{/if}
		</div>
	{/if}

	<div class="fc">
		<label class="fc-l" for="r-from">From</label>
		<input
			id="r-from"
			class="ti"
			type="date"
			bind:value={from}
			aria-invalid={errors.effective_from ? 'true' : undefined}
			aria-describedby={errors.effective_from ? 'r-effective_from-e' : 'r-from-c'}
		/>
		{#if errors.effective_from}
			{@render wrong('effective_from')}
		{:else}
			<p class="fc-c" id="r-from-c">
				Trips from this day on bill by it. An earlier day is allowed.
			</p>
		{/if}
	</div>

	{#if saying}<p class="fc-e"><Octicon name="alert" />{saying}</p>{/if}
</div>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	.fc {
		max-width: 440px;
	}
	.tv {
		position: relative;
		display: block;
	}
	.tv .ti {
		padding-right: 72px;
	}
	.tv-v {
		position: absolute;
		right: 12px;
		top: 50%;
		transform: translateY(-50%);
		font-size: 13px;
		color: var(--fgColor-muted);
		pointer-events: none;
	}
</style>
