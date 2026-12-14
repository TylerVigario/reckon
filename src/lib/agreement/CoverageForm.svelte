<script lang="ts">
	import { untrack } from 'svelte';
	import { readCoverage } from '#lib/agreement-fields.ts';
	import { readProblem } from '#lib/json.ts';
	import Octicon from '#lib/Octicon.svelte';
	import type { ServiceUnit } from '#lib/server/db/database.ts';

	/**
	 * A service on an agreement and its allotment: no limit, or so much each
	 * period and a rule for past it -- hours, or for a service charged each, a
	 * number of times, each covered whole or billed whole. What it includes
	 * belongs to the agreement, whether that is one site's or the whole
	 * client's. What a period leaves unused lapses, or carries over for so many
	 * periods, used before or after a period's own. All of it saves together.
	 *
	 * There is no default allotment, so the box starts empty, and a carry-over
	 * has no default life either. What is left starts at lapsing, as it does
	 * until said otherwise, and a carry-over at using what was carried in
	 * first, since that runs out first. Drawn as a Primer form in a dialog,
	 * each choice a radio; the dialog's button sends it (save).
	 */
	let {
		agreementId,
		period,
		services,
		preset = null,
		onsaved,
		onsaving
	}: {
		agreementId: string;
		/** What one of its periods is called: "month". */
		period: string;
		/** What can be chosen, and what each is charged by. A change keeps its service; a new one picks. */
		services: { id: string; name: string; unit: ServiceUnit }[];
		preset?: {
			service_id: string;
			service: string;
			unit: ServiceUnit;
			allotment: string;
			included: string | null;
			overage: string | null;
			carries_for: number | null;
			carried_first: boolean | null;
		} | null;
		onsaved: () => void;
		/** Told when it starts and stops being sent: the dialog's button says so. */
		onsaving?: (busy: boolean) => void;
	} = $props();

	const was = untrack(() => preset);
	let serviceId = $state<string | null>(was?.service_id ?? null);
	let allotment = $state(was?.allotment ?? '');
	let included = $state(was?.included ? String(Number(was.included)) : '');
	let overage = $state(was?.overage ?? '');
	let left = $state(was?.carries_for ? 'carries' : 'lapses');
	let carriesFor = $state(was?.carries_for ? String(was.carries_for) : '');
	let usesFirst = $state(was?.carried_first === false ? 'own' : 'carried');
	let errors = $state<Record<string, string>>({});
	let saying = $state('');
	// What a cap of it counts: hours until a service charged each is chosen.
	const unit = $derived<ServiceUnit>(
		was?.unit ?? services.find((s) => s.id === serviceId)?.unit ?? 'hour'
	);
	const times = $derived(unit === 'each');

	/** Sent from the dialog it is in: its own button, not one of the form's. */
	let sending = false;
	export async function save() {
		if (sending) return;
		const carries = allotment === 'capped' && left === 'carries';
		const fields = {
			allotment,
			included: allotment === 'capped' ? included : '',
			overage: allotment === 'capped' ? overage : '',
			carries_for: carries ? carriesFor : '',
			carried_first: carries ? String(usesFirst === 'carried') : ''
		};
		errors = readCoverage(fields, unit).errors;
		if (!allotment) errors = { ...errors, allotment: 'Unlimited, or capped?' };
		if (allotment === 'capped' && !overage)
			errors = { ...errors, overage: 'What happens past the hours?' };
		if (carries && !carriesFor.trim())
			errors = { ...errors, carries_for: `For how many ${period}s?` };
		if (!serviceId) errors = { ...errors, service: 'Which service.' };
		saying = '';
		if (Object.keys(errors).length) return;
		sending = true;
		onsaving?.(true);
		const r = await fetch(`/api/agreements/${agreementId}/coverage/${serviceId}`, {
			method: 'PUT',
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
		<p class="fc-e" id="c-{key}-e"><Octicon name="alert" />{errors[key]}</p>
	{/if}
{/snippet}

<div class="form">
	{#if was}
		<p class="which">{was.service}</p>
	{:else}
		<div class="fc">
			<label class="fc-l" for="c-service">Service</label>
			<select
				id="c-service"
				class="ti"
				bind:value={serviceId}
				aria-invalid={errors.service ? 'true' : undefined}
				aria-describedby={errors.service ? 'c-service-e' : undefined}
			>
				<option value={null}>Choose…</option>
				{#each services as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
			{@render wrong('service')}
		</div>
	{/if}

	<fieldset class="fc">
		<legend class="fc-l">Included</legend>
		<label class="rad">
			<input type="radio" name="c-allotment" value="unlimited" bind:group={allotment} />
			<span><span class="rad-t">Unlimited</span></span>
		</label>
		<label class="rad">
			<input type="radio" name="c-allotment" value="capped" bind:group={allotment} />
			<span>
				<span class="rad-t">Capped</span><span class="rad-c">
					So many {times ? 'times' : 'hours'} a {period}.
				</span>
			</span>
		</label>
		{@render wrong('allotment')}
	</fieldset>

	{#if allotment === 'capped'}
		<div class="fc">
			<label class="fc-l" for="c-included">{times ? 'Times' : 'Hours'}</label>
			<span class="tv">
				<input
					id="c-included"
					class="ti"
					inputmode={times ? 'numeric' : 'decimal'}
					autocomplete="off"
					bind:value={included}
					aria-invalid={errors.included ? 'true' : undefined}
					aria-describedby={errors.included ? 'c-included-e' : undefined}
				/>
				<span class="tv-v" aria-hidden="true">a {period}</span>
			</span>
			{@render wrong('included')}
		</div>
		<fieldset class="fc">
			<legend class="fc-l">Past the cap</legend>
			<label class="rad">
				<input type="radio" name="c-overage" value="bill" bind:group={overage} />
				<span><span class="rad-t">Billed</span></span>
			</label>
			<label class="rad">
				<input type="radio" name="c-overage" value="no_charge" bind:group={overage} />
				<span><span class="rad-t">No charge</span></span>
			</label>
			<label class="rad">
				<input type="radio" name="c-overage" value="deny" bind:group={overage} />
				<span><span class="rad-t">Refused</span></span>
			</label>
			{@render wrong('overage')}
		</fieldset>
		<fieldset class="fc">
			<legend class="fc-l">What’s left at the end of a {period}</legend>
			<label class="rad">
				<input type="radio" name="c-left" value="lapses" bind:group={left} />
				<span><span class="rad-t">Lapses</span></span>
			</label>
			<label class="rad">
				<input type="radio" name="c-left" value="carries" bind:group={left} />
				<span>
					<span class="rad-t">Carries over</span><span class="rad-c">
						Into the {period}s after it, never past the agreement’s end.
					</span>
				</span>
			</label>
		</fieldset>
		{#if left === 'carries'}
			<div class="fc">
				<label class="fc-l" for="c-carries_for">For how many {period}s</label>
				<span class="tv">
					<input
						id="c-carries_for"
						class="ti"
						inputmode="numeric"
						autocomplete="off"
						bind:value={carriesFor}
						aria-invalid={errors.carries_for ? 'true' : undefined}
						aria-describedby={errors.carries_for ? 'c-carries_for-e' : 'c-carries_for-c'}
					/>
					<span class="tv-v" aria-hidden="true">{period}s</span>
				</span>
				{#if errors.carries_for}
					{@render wrong('carries_for')}
				{:else}
					<p class="fc-c" id="c-carries_for-c">1 is the next {period} only.</p>
				{/if}
			</div>
			<fieldset class="fc">
				<legend class="fc-l">Used first</legend>
				<label class="rad">
					<input type="radio" name="c-first" value="carried" bind:group={usesFirst} />
					<span>
						<span class="rad-t">What it carried in</span><span class="rad-c">
							It runs out first.
						</span>
					</span>
				</label>
				<label class="rad">
					<input type="radio" name="c-first" value="own" bind:group={usesFirst} />
					<span><span class="rad-t">The {period}’s own</span></span>
				</label>
				{@render wrong('carried_first')}
			</fieldset>
		{/if}
	{/if}

	{#if saying}<p class="fc-e"><Octicon name="alert" />{saying}</p>{/if}
</div>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	.which {
		margin: 0;
		font-weight: 600;
	}
	.fc {
		max-width: 440px;
	}
	.tv {
		position: relative;
		display: block;
	}
	.tv .ti {
		padding-right: 88px;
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
