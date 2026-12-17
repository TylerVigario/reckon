<!--
  Primer's Banner: what happened, or what holds, said at the top of what it is
  about. Ported from @primer/react 38.49.0 (MIT, see LICENSE here), with the
  parts reckon uses: src/Banner (Banner.tsx, Banner.module.css), and for how
  it is heard, src/live-region (#lib/primer/live-region).

  It is a region named by its title, which is a heading, and drawn in its
  variant's colours with Primer's icon for it: critical, info (the default),
  success or warning. An info banner may draw its own icon. Compact, it has
  less padding; flush, it runs edge to edge. Its actions are Primer's: the
  primary a default button, the secondary an invisible one, beside the words
  where there is room and under them where there is not.

  HEARD AS IT APPEARS, as Primer's Banner accessibility asks: "If a user is
  blocked from proceeding if they miss the Banner, moving focus is usually
  preferred over a live region announcement." A critical banner -- a refusal,
  something not done -- takes focus as it appears, and its description is said
  at once, as Primer's own example of a banner after an action does
  (WithUserAction: focus, and AriaAlert). "If the banner communicates
  non-critical information ... a live region announcement is sufficient": any
  other is said politely as it appears (AriaStatus). One that comes with the
  page is part of it, read as the page is (#lib/arrival). Its words changed
  while it shows, it is said again.
-->
<script lang="ts" module>
	export type BannerVariant = 'critical' | 'info' | 'success' | 'warning';
	/** A button in the banner: Primer's Banner.PrimaryAction or SecondaryAction. */
	export type BannerAction = {
		label: string;
		onclick: () => void;
		/** Working, as a Button is (#lib/primer/ButtonBase). */
		loading?: boolean;
		loadingAnnouncement?: string;
	};
</script>

<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { arriving } from '../arrival.ts';
	import Octicon from '../Octicon.svelte';
	import IconButton from './IconButton.svelte';
	import Button from './Button.svelte';
	import type { OcticonName } from '../octicons.ts';
	import { announced } from './live-region.ts';

	let {
		title,
		description,
		variant = 'info',
		leadingVisual,
		primaryAction,
		secondaryAction,
		onDismiss,
		layout = 'default',
		flush = false
	}: {
		/** What happened, or holds: the banner's name and its heading. */
		title: string | Snippet;
		/** More about it, under the title. */
		description?: string | Snippet;
		variant?: BannerVariant;
		/** An info banner's own icon, in place of Primer's. */
		leadingVisual?: OcticonName;
		primaryAction?: BannerAction;
		secondaryAction?: BannerAction;
		/** Shows Primer's dismiss button, which calls this. */
		onDismiss?: () => void;
		/** Compact is Primer's: less padding. */
		layout?: 'default' | 'compact';
		/** Edge to edge, for a banner across the screen: no side borders, no corners. */
		flush?: boolean;
	} = $props();

	const id = $props.id();
	const ICON: Record<BannerVariant, OcticonName> = {
		critical: 'stop',
		info: 'info',
		success: 'checkCircle',
		warning: 'alert'
	};
	const icon = $derived(variant === 'info' && leadingVisual ? leadingVisual : ICON[variant]);
	const critical = $derived(variant === 'critical');
	const hasActions = $derived(Boolean(primaryAction || secondaryAction));

	// Once the rest of the update that brought it is done: a dialog closing in
	// the same one gives focus back to what opened it, and would take it from
	// here.
	let banner = $state<HTMLElement>();
	onMount(() => {
		if (critical && !arriving()) void tick().then(() => banner?.focus());
	});
</script>

{#snippet words(said: string | Snippet)}
	{#if typeof said === 'string'}{said}{:else}{@render said()}{/if}
{/snippet}

{#snippet action(a: BannerAction, secondary: boolean)}
	<Button
		type="button"
		variant={secondary ? 'invisible' : 'default'}
		onclick={a.onclick}
		loading={a.loading}
		loadingAnnouncement={a.loadingAnnouncement}
	>
		{a.label}
	</Button>
{/snippet}

<section
	bind:this={banner}
	class="Banner"
	data-component="Banner"
	aria-labelledby="{id}-title"
	data-dismissible={onDismiss ? '' : undefined}
	data-has-actions={hasActions ? '' : undefined}
	data-variant={variant}
	data-actions-layout="default"
	data-layout={layout}
	data-flush={flush ? '' : undefined}
	tabindex="-1"
>
	<div class="BannerIcon" data-component="Banner.Icon"><Octicon name={icon} /></div>
	<div class="BannerContainer">
		<div
			class="BannerContent"
			data-component="Banner.Content"
			{@attach !critical && announced({ politeness: 'polite' })}
		>
			<h2
				id="{id}-title"
				class="BannerTitle"
				data-component="Banner.Title"
				{@attach critical && announced({ politeness: 'assertive', onShow: false })}
			>
				{@render words(title)}
			</h2>
			{#if description}
				<div
					class="BannerDescription"
					data-component="Banner.Description"
					{@attach critical && announced({ politeness: 'assertive' })}
				>
					{@render words(description)}
				</div>
			{/if}
		</div>
		{#if hasActions}
			<div class="BannerActions" data-component="Banner.Actions">
				<div class="BannerActionsContainer" data-primary-action="trailing">
					{#if secondaryAction}{@render action(secondaryAction, true)}{/if}
					{#if primaryAction}{@render action(primaryAction, false)}{/if}
				</div>
				<div class="BannerActionsContainer" data-primary-action="leading">
					{#if primaryAction}{@render action(primaryAction, false)}{/if}
					{#if secondaryAction}{@render action(secondaryAction, true)}{/if}
				</div>
			</div>
		{/if}
	</div>
	{#if onDismiss}
		<IconButton
			icon="x"
			variant="invisible"
			class="BannerDismiss"
			aria-label="Dismiss banner"
			onclick={onDismiss}
		/>
	{/if}
</section>

<style>
	/* Banner.module.css */
	.Banner {
		display: grid;
		padding: var(--base-size-8);
		background-color: var(--banner-bgColor);
		border: var(--borderWidth-thin) solid var(--banner-borderColor);
		border-radius: var(--borderRadius-medium);
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: start;
	}
	@supports (container-type: inline-size) {
		.Banner[data-actions-layout='default'] {
			container: banner / inline-size;
		}
	}
	.Banner[data-layout='compact'] {
		padding: var(--base-size-4);
	}
	.Banner[data-flush] {
		border-left: none;
		border-right: none;
		border-radius: 0;
	}

	.Banner[data-variant='critical'] {
		--banner-bgColor: var(--bgColor-danger-muted);
		--banner-borderColor: var(--borderColor-danger-muted);
		--banner-icon-fgColor: var(--fgColor-danger);
	}
	.Banner[data-variant='info'] {
		--banner-bgColor: var(--bgColor-accent-muted);
		--banner-borderColor: var(--borderColor-accent-muted);
		--banner-icon-fgColor: var(--fgColor-accent);
	}
	.Banner[data-variant='success'] {
		--banner-bgColor: var(--bgColor-success-muted);
		--banner-borderColor: var(--borderColor-success-muted);
		--banner-icon-fgColor: var(--fgColor-success);
	}
	.Banner[data-variant='warning'] {
		--banner-bgColor: var(--bgColor-attention-muted);
		--banner-borderColor: var(--borderColor-attention-muted);
		--banner-icon-fgColor: var(--fgColor-attention);
	}

	.BannerContainer {
		font-size: var(--text-body-size-medium);
		align-items: start;
		line-height: var(--text-body-lineHeight-medium);
		row-gap: var(--base-size-4);
		column-gap: var(--base-size-4);
	}
	.Banner :where(.BannerContainer) {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
	}
	.Banner[data-dismissible]:not([data-actions-layout='inline']) .BannerContainer {
		display: grid;
		grid-template-columns: auto;
		grid-template-rows: auto;
	}

	.BannerContent {
		display: grid;
		row-gap: var(--base-size-4);
		grid-column-start: 1;
		margin-block: var(--base-size-8);
	}
	@media screen and (min-width: 544px) {
		.BannerContent {
			flex: 1 1 0%;
		}
	}

	.BannerTitle {
		margin: 0;
		font-size: inherit;
		font-weight: var(--base-text-weight-semibold);
	}

	.BannerIcon {
		display: grid;
		place-items: center;
		padding: var(--base-size-8);
	}
	/* 20px is the line box height of the trailing action buttons */
	.BannerIcon :global(svg) {
		height: var(--base-size-20);
		color: var(--banner-icon-fgColor);
		fill: var(--banner-icon-fgColor);
	}

	.Banner :global(.BannerDismiss) {
		display: grid;
		place-items: center;
		padding: var(--base-size-8);
		margin-inline-start: var(--base-size-4);
	}
	:where(.Banner)[data-has-actions] :global(.BannerDismiss) {
		margin-block: var(--base-size-2);
	}
	.Banner :global(.BannerDismiss svg) {
		color: var(--banner-icon-fgColor);
	}

	.BannerActionsContainer {
		display: flex;
		column-gap: var(--base-size-12);
		row-gap: var(--base-size-8);
		align-items: center;
		margin-block: var(--base-size-2);
	}
	/* Actions below the content wrap; trailing actions keep a single row */
	.BannerActionsContainer[data-primary-action='leading'] {
		flex-wrap: wrap;
	}
	.BannerActions :where([data-primary-action='trailing']) {
		display: none;
	}
	.Banner[data-dismissible]:not([data-actions-layout='inline']) .BannerActions {
		margin-block-end: var(--base-size-6);
	}
	.Banner[data-dismissible]:not([data-actions-layout='inline'])
		.BannerActionsContainer[data-primary-action='trailing'] {
		display: none;
	}
	.Banner[data-dismissible]:not([data-actions-layout='inline'])
		.BannerActionsContainer[data-primary-action='leading'] {
		display: flex;
	}

	@container banner (max-width: 500px) {
		.BannerContainer {
			display: grid;
		}
		:where(.Banner)[data-has-actions] .BannerContainer {
			grid-template-rows: auto auto;
		}
		.BannerActions {
			margin-block-end: var(--base-size-6);
		}
		.BannerActions [data-primary-action='trailing'] {
			display: none;
		}
		.BannerActions [data-primary-action='leading'] {
			display: flex;
		}
	}
	@container banner (min-width: 500px) {
		.BannerContainer {
			display: grid;
			grid-template-columns: auto auto;
		}
		.BannerActions [data-primary-action='trailing'] {
			display: flex;
			min-height: var(--base-size-32, 2rem);
		}
		.BannerActions [data-primary-action='leading'] {
			display: none;
		}
	}
</style>
