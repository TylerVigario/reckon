<!--
  Primer's Button, ported from @primer/react 38.49.0 (MIT, see LICENSE here):
  src/Button (ButtonBase.tsx, ButtonBase.module.css), the parts reckon uses.
  Button, LinkButton and IconButton (#lib/primer/Button, #lib/primer/LinkButton,
  #lib/primer/IconButton) are this, as a button, as a link, or as only an icon.

  Its variants are Primer's -- default, primary, danger, invisible -- in its
  medium and small sizes, with an octicon before or after its label, or the
  width of what holds it. On a touch screen it is never shorter than Primer's
  own touch target, control-minTarget-auto (44px): reckon is used standing on
  a job.

  LOADING, as Primer's: "don't remove them from the DOM or add disabled to
  avoid disrupting focus and keyboard navigation. Instead, add
  aria-disabled="true" to indicate the loading state" (primer.style, Button,
  accessibility). It keeps its focus and its place; a spinner stands in for
  its icon, or for its label, which stays, unseen, so the button keeps its
  width; and a press does nothing -- refused before anything else hears it,
  Enter in a field included, since that presses the form's button. What it is
  doing, loadingAnnouncement, is said politely through Primer's live region as
  it starts -- from the dialog it is in, if it is in one -- and describes it
  while it lasts, its label still naming it. A button not shown -- the second
  of a Banner's, drawn for the other layout -- says nothing.
-->
<script lang="ts">
	import { announce } from '@primer/live-region-element';
	import { untrack } from 'svelte';
	import type { OcticonName } from '../octicons.ts';
	import type { ButtonBaseProps } from './button.ts';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import Octicon from '../Octicon.svelte';
	import Spinner from './Spinner.svelte';

	let {
		as = 'button',
		variant = 'default',
		size = 'medium',
		block = false,
		loading = false,
		loadingAnnouncement = 'Loading',
		leadingVisual,
		trailingVisual,
		icon,
		children,
		class: className,
		'aria-describedby': describedBy,
		'aria-labelledby': labelledBy,
		...rest
	}: ButtonBaseProps & { as?: 'button' | 'a'; icon?: OcticonName } & (
			HTMLButtonAttributes | HTMLAnchorAttributes
		) = $props();

	const id = $props.id();
	const noVisuals = $derived(!leadingVisual && !trailingVisual);

	let element = $state<HTMLElement>();
	$effect(() => {
		if (!loading || !element?.checkVisibility()) return;
		const said = untrack(() => loadingAnnouncement);
		void announce(said, { politeness: 'polite', from: element });
	});

	function refuse(e: Event) {
		if (!loading) return;
		e.preventDefault();
		e.stopImmediatePropagation();
	}
</script>

{#snippet visual(name: OcticonName, which: 'leadingVisual' | 'trailingVisual')}
	<span
		data-component={which}
		class={[
			'Visual',
			which === 'leadingVisual' && 'LeadingVisual',
			loading ? 'LoadingSpinner' : 'VisualWrap'
		]}
	>
		{#if loading}<Spinner size="small" />{:else}<Octicon {name} />{/if}
	</span>
{/snippet}

<svelte:element
	this={as}
	bind:this={element}
	aria-disabled={loading ? true : undefined}
	data-component="Button"
	{...rest}
	class={['ButtonBase', className]}
	data-block={block ? 'block' : undefined}
	data-loading={loading}
	data-no-visuals={noVisuals ? true : undefined}
	data-size={size}
	data-variant={variant}
	aria-describedby={[loading && `${id}-loading`, describedBy].filter(Boolean).join(' ') ||
		undefined}
	aria-labelledby={loading ? [`${id}-label`, labelledBy].filter(Boolean).join(' ') : labelledBy}
	onclickcapture={refuse}
>
	{#if icon}
		{#if loading}<Spinner size="small" />{:else}<Octicon name={icon} />{/if}
	{:else}
		<span data-component="buttonContent" data-align="center" class="ButtonContent">
			{#if loading && noVisuals}
				<span data-component="loadingSpinner" class="Visual LoadingSpinner">
					<Spinner size="small" />
				</span>
			{/if}
			{#if leadingVisual}{@render visual(leadingVisual, 'leadingVisual')}{/if}
			{#if children}
				<span data-component="text" class="Label" id={loading ? `${id}-label` : undefined}>
					{@render children()}
				</span>
			{/if}
			{#if trailingVisual}{@render visual(trailingVisual, 'trailingVisual')}{/if}
		</span>
	{/if}
	{#if loading}<span class="sr-only" id="{id}-loading">{loadingAnnouncement}</span>{/if}
</svelte:element>

<style>
	/* ButtonBase.module.css, and from Primer's BaseStyles the border-box sizing
	   its sizes are given in. */
	.ButtonBase {
		box-sizing: border-box;
		display: flex;
		min-width: max-content;
		height: max(var(--control-medium-size), var(--control-minTarget-auto, 0px));
		padding: 0 var(--control-medium-paddingInline-normal);
		font-family: inherit;
		font-size: var(--text-body-size-medium);
		font-weight: var(--base-text-weight-medium);
		color: var(--button-default-fgColor-rest);
		text-align: center;
		text-decoration: none;
		cursor: pointer;
		user-select: none;
		background-color: transparent;
		border: var(--borderWidth-thin) solid;
		border-color: var(--button-default-borderColor-rest);
		border-radius: var(--borderRadius-medium);
		transition: 80ms cubic-bezier(0.65, 0, 0.35, 1);
		transition-property: color, fill, background-color, border-color;
		appearance: none;
		align-items: center;
		justify-content: space-between;
		gap: var(--base-size-8);
	}
	.ButtonBase:hover {
		transition-duration: 80ms;
	}
	.ButtonBase:focus-visible {
		outline: 2px solid var(--focus-outline-color, var(--focus-outlineColor));
		outline-offset: -2px;
		box-shadow: none;
	}
	.ButtonBase:active {
		transition: none;
	}
	.ButtonBase:disabled,
	.ButtonBase[aria-disabled='true']:not([data-loading='true']) {
		cursor: not-allowed;
		box-shadow: none;
	}
	.ButtonBase:disabled .Visual,
	.ButtonBase[aria-disabled='true']:not([data-loading='true']) .Visual {
		color: inherit;
	}
	@media (forced-colors: active) {
		.ButtonBase:focus {
			outline: solid 1px transparent;
		}
	}

	/* Visuals */
	.ButtonBase :where(.Visual) {
		display: flex;
		color: var(--fgColor-muted);
		pointer-events: none;
	}
	.ButtonBase :where(.VisualWrap) {
		display: flex;
		pointer-events: none;
	}

	/* IconButton: never narrower than its touch target, as it is never shorter. */
	.ButtonBase:where(.IconButton) {
		display: inline-grid;
		width: max(var(--control-medium-size), var(--control-minTarget-auto, 0px));
		min-width: unset;
		padding: unset;
		place-content: center;
		flex-shrink: 0;
	}
	.ButtonBase:where(.IconButton):where([data-size='small']) {
		width: max(var(--control-small-size), var(--control-minTarget-auto, 0px));
	}

	/* LinkButton */
	.ButtonBase:where([href]) {
		display: inline-flex;
	}
	.ButtonBase:where([href]):hover {
		text-decoration: none;
	}

	/* Button layout */
	.ButtonBase :where(.ButtonContent) {
		flex: 1 0 auto;
		display: grid;
		grid-template-areas: 'leadingVisual text trailingVisual';
		grid-template-columns: min-content minmax(0, auto) min-content;
		align-items: center;
		align-content: center;
	}
	.ButtonBase :where(.ButtonContent) > :not(:last-child) {
		margin-right: var(--base-size-8);
	}
	.ButtonBase :where(.ButtonContent):where([data-align='center']) {
		justify-content: center;
	}
	.ButtonBase :where([data-component='leadingVisual']) {
		grid-area: leadingVisual;
	}
	.ButtonBase :where(.Label) {
		line-height: var(--text-body-lineHeight-medium);
		white-space: nowrap;
		grid-area: text;
	}
	.ButtonBase :where([data-component='trailingVisual']) {
		grid-area: trailingVisual;
	}

	/* Size */
	.ButtonBase:where([data-size='small']) {
		height: max(var(--control-small-size), var(--control-minTarget-auto, 0px));
		padding: 0 var(--control-small-paddingInline-condensed);
		gap: var(--control-small-gap);
		font-size: var(--text-body-size-small);
	}
	.ButtonBase:where([data-size='small']) .ButtonContent > :not(:last-child) {
		margin-right: var(--control-small-gap);
	}
	.ButtonBase:where([data-size='small']) .Label {
		line-height: var(--text-body-lineHeight-small);
	}

	/* Full width */
	.ButtonBase:where([data-block='block']) {
		width: 100%;
	}

	/* Loading: with no icon to stand in for, the spinner takes the label's
	   place, and the label stays, unseen. */
	.ButtonBase:where([data-loading='true'])
		.LoadingSpinner:not(
			[data-component='leadingVisual'],
			[data-component='trailingVisual'],
			[data-component='trailingAction']
		) {
		grid-area: text;
		margin-right: 0 !important;
		place-self: center;
	}
	.ButtonBase:where([data-loading='true'])
		.LoadingSpinner:not(
			[data-component='leadingVisual'],
			[data-component='trailingVisual'],
			[data-component='trailingAction']
		)
		+ .Label {
		visibility: hidden;
	}
	.ButtonBase .LoadingSpinner {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	/* Default variant */
	.ButtonBase:where([data-variant='default']) {
		color: var(--button-default-fgColor-rest);
		background-color: var(--button-default-bgColor-rest);
		box-shadow: var(--button-default-shadow-resting);
	}
	.ButtonBase:where([data-variant='default'])[aria-expanded='true'] {
		background-color: var(--button-default-bgColor-active);
		border-color: var(--button-default-borderColor-active);
	}
	.ButtonBase:where([data-variant='default']):hover {
		background-color: var(--button-default-bgColor-hover);
		border-color: var(--button-default-borderColor-hover);
	}
	.ButtonBase:where([data-variant='default']):active {
		background-color: var(--button-default-bgColor-active);
		border-color: var(--button-default-borderColor-active);
	}
	.ButtonBase:where([data-variant='default']):where(.IconButton) {
		color: var(--fgColor-muted);
	}
	.ButtonBase:where([data-variant='default']):disabled,
	.ButtonBase:where([data-variant='default'])[aria-disabled='true']:not([data-loading='true']) {
		color: var(--control-fgColor-disabled);
		background-color: var(--button-default-bgColor-disabled);
		border-color: var(--button-default-borderColor-disabled);
		box-shadow: none;
	}

	/* Primary variant */
	.ButtonBase:where([data-variant='primary']) {
		color: var(--button-primary-fgColor-rest);
		background-color: var(--button-primary-bgColor-rest);
		border-color: var(--button-primary-borderColor-rest);
		box-shadow: var(--shadow-resting-small);
	}
	.ButtonBase:where([data-variant='primary'])[aria-expanded='true'] {
		background-color: var(--button-primary-bgColor-active);
		box-shadow: var(--button-primary-shadow-selected);
	}
	.ButtonBase:where([data-variant='primary']):hover {
		background-color: var(--button-primary-bgColor-hover);
		border-color: var(--button-primary-borderColor-hover);
	}
	.ButtonBase:where([data-variant='primary']):focus-visible {
		outline: 2px solid var(--focus-outline-color, var(--focus-outlineColor));
		outline-offset: -2px;
		box-shadow: inset 0 0 0 3px var(--fgColor-onEmphasis);
	}
	.ButtonBase:where([data-variant='primary']):active {
		background-color: var(--button-primary-bgColor-active);
		box-shadow: var(--button-primary-shadow-selected);
	}
	.ButtonBase:where([data-variant='primary']):disabled,
	.ButtonBase:where([data-variant='primary'])[aria-disabled='true']:not([data-loading='true']) {
		color: var(--button-primary-fgColor-disabled);
		background-color: var(--button-primary-bgColor-disabled);
		border-color: var(--button-primary-borderColor-disabled);
		box-shadow: none;
	}
	/* "temporarily using the fgColor to match legacy and reduce visual
	   changes- will eventually be iconColor" */
	.ButtonBase:where([data-variant='primary']) .Visual {
		color: var(--button-primary-fgColor-rest);
	}

	/* Danger variant */
	.ButtonBase:where([data-variant='danger']) {
		color: var(--button-danger-fgColor-rest);
		background-color: var(--button-danger-bgColor-rest);
		box-shadow: var(--button-default-shadow-resting);
	}
	.ButtonBase:where([data-variant='danger'])[aria-expanded='true'] {
		color: var(--button-danger-fgColor-active);
		background-color: var(--button-danger-bgColor-active);
		border-color: var(--button-danger-borderColor-active);
		box-shadow: var(--button-danger-shadow-selected);
	}
	.ButtonBase:where([data-variant='danger'])[aria-expanded='true'] .Visual {
		color: var(--button-danger-iconColor-hover);
	}
	.ButtonBase:where([data-variant='danger']):hover {
		color: var(--button-danger-fgColor-hover);
		background-color: var(--button-danger-bgColor-hover);
		border-color: var(--button-danger-borderColor-hover);
		box-shadow: var(--shadow-resting-small);
	}
	.ButtonBase:where([data-variant='danger']):hover .Visual {
		color: var(--button-danger-iconColor-hover);
	}
	.ButtonBase:where([data-variant='danger']):active {
		color: var(--button-danger-fgColor-active);
		background-color: var(--button-danger-bgColor-active);
		border-color: var(--button-danger-borderColor-active);
		box-shadow: var(--button-danger-shadow-selected);
	}
	.ButtonBase:where([data-variant='danger']):active .Visual {
		color: var(--button-danger-iconColor-hover);
	}
	.ButtonBase:where([data-variant='danger']):disabled,
	.ButtonBase:where([data-variant='danger'])[aria-disabled='true']:not([data-loading='true']) {
		color: var(--button-danger-fgColor-disabled);
		background-color: var(--button-danger-bgColor-disabled);
		border-color: var(--button-default-borderColor-disabled);
		box-shadow: none;
	}
	.ButtonBase:where([data-variant='danger']) .Visual {
		color: var(--button-danger-iconColor-rest);
	}

	/* Invisible variant */
	.ButtonBase:where([data-variant='invisible']) {
		color: var(--button-default-fgColor-rest);
		border-color: var(--button-invisible-borderColor-rest);
		box-shadow: none;
	}
	.ButtonBase:where([data-variant='invisible'])[aria-expanded='true'] {
		background-color: var(--button-invisible-bgColor-active);
	}
	.ButtonBase:where([data-variant='invisible']):hover {
		background-color: var(--button-invisible-bgColor-hover);
		border-color: var(--button-invisible-borderColor-hover);
	}
	.ButtonBase:where([data-variant='invisible']):hover .Visual {
		color: var(--button-invisible-iconColor-hover);
	}
	.ButtonBase:where([data-variant='invisible']):active {
		background-color: var(--button-invisible-bgColor-active);
	}
	.ButtonBase:where([data-variant='invisible']):active .Visual {
		color: var(--button-invisible-iconColor-hover);
	}
	.ButtonBase:where([data-variant='invisible']):disabled,
	.ButtonBase:where([data-variant='invisible'])[aria-disabled='true']:not([data-loading='true']) {
		color: var(--button-invisible-fgColor-disabled);
		background-color: var(--button-invisible-bgColor-disabled);
		border-color: var(--button-invisible-borderColor-disabled);
		box-shadow: none;
	}
	.ButtonBase:where([data-variant='invisible']) .Visual {
		color: var(--button-invisible-iconColor-rest);
	}
	.ButtonBase:where([data-variant='invisible']):where(.IconButton) {
		color: var(--button-invisible-iconColor-rest);
	}
</style>
