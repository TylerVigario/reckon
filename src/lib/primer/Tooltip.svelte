<!--
  Primer's Tooltip, ported from @primer/react 38.49.0 (MIT, see LICENSE here):
  src/TooltipV2 (Tooltip.tsx, Tooltip.module.css), the parts reckon uses -- no
  keybinding hint, since reckon binds no keys. Every IconButton
  (#lib/primer/IconButton) has one, as Primer's does.

  A LABEL OR A DESCRIPTION, as Primer's. A label names its trigger, by
  aria-labelledby; a description describes it, by aria-describedby. Either way
  the tooltip itself is hidden from a screen reader, so it is not heard twice.

  IT SHOWS when a pointer rests on its trigger, or when the trigger is focused
  from the keyboard, never on a tap: "Hide tooltips on tap to essentially
  disable them on touch devices; this still allows viewing the tooltip on
  tap-and-hold" (Tooltip.tsx). It goes when the pointer or focus leaves, or on
  Escape, which closes it and not the dialog it is in.

  It sits in the browser's top layer, as a popover, placed by @primer/behaviors
  below its trigger, or wherever there is room. Primer's is an auto popover;
  this is a hint, HTML's popover for tooltips: reckon's ActionMenu is an auto
  popover where Primer's overlay is not, and an auto tooltip would close an open
  menu as it showed. A browser without hint takes it as manual, which this
  closes itself. Its place is set on the element, not written as a style
  attribute, which the content security policy refuses (vite.config.ts).
-->
<script lang="ts">
	import { getAnchoredPosition } from '@primer/behaviors';
	import { onDestroy, type Snippet } from 'svelte';
	import { createAttachmentKey } from 'svelte/attachments';
	import {
		delayTimeMap,
		directionToPosition,
		positionToDirection,
		type TooltipDirection
	} from './tooltip.ts';

	/** What a trigger brings of its own: its labels and handlers are kept. */
	type Own = {
		'aria-describedby'?: string | null;
		'aria-labelledby'?: string | null;
		onblur?: unknown;
		onfocus?: unknown;
		onmouseovercapture?: unknown;
		onmouseleave?: unknown;
		ontouchend?: unknown;
	};

	let {
		direction = 's',
		text,
		type = 'description',
		delay = 'short',
		_privateDisableTooltip = false,
		id,
		class: className,
		children
	}: {
		/** @default 's' */
		direction?: TooltipDirection;
		text: string;
		/** @default 'description' */
		type?: 'label' | 'description';
		/** @default 'short' */
		delay?: keyof typeof delayTimeMap;
		/** Kept shut: its trigger's menu is open. */
		_privateDisableTooltip?: boolean;
		id?: string;
		class?: string;
		/** The trigger, given what makes it one: spread trigger(its own props) onto it. */
		children: Snippet<[trigger: <T extends Own>(own: T) => T]>;
	} = $props();

	const uid = $props.id();
	const tooltipId = $derived(id ?? uid);
	const hasContent = $derived(text.trim().length > 0);

	let trigger = $state<HTMLElement>();
	let tooltip = $state<HTMLSpanElement>();
	let calculatedDirection = $state<TooltipDirection>('s');
	let isPopoverOpen = $state(false);
	/** A pointer resting, waiting to show it; a tap, about to hide it. */
	let openTimeout: number | undefined;
	let tapTimeout: number | undefined;
	onDestroy(() => {
		clearTimeout(openTimeout);
		clearTimeout(tapTimeout);
	});

	function openTooltip() {
		if (
			!tooltip ||
			!trigger ||
			tooltip.matches(':popover-open') ||
			_privateDisableTooltip ||
			!hasContent
		)
			return;
		tooltip.showPopover();
		// Measured from the corner, as ActionMenu's overlay is: one left past the
		// edge would widen a phone's page, and the room it is placed in.
		tooltip.style.setProperty('top', '0px');
		tooltip.style.setProperty('left', '0px');
		const { top, left, anchorSide, anchorAlign } = getAnchoredPosition(
			tooltip,
			trigger,
			directionToPosition[direction]
		);
		// The way it went where its own had no room, for the bridge below.
		calculatedDirection = positionToDirection[`${anchorSide}-${anchorAlign}`] ?? direction;
		tooltip.style.setProperty('top', `${top}px`);
		tooltip.style.setProperty('left', `${left}px`);
	}

	function closeTooltip() {
		clearTimeout(openTimeout);
		openTimeout = undefined;
		if (tooltip?.matches(':popover-open')) tooltip.hidePopover();
	}

	// Escape closes it, and goes no further, so a dialog it is in stays open.
	$effect(() => {
		if (!isPopoverOpen) return;
		const disabled = _privateDisableTooltip;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			if (!disabled) {
				e.stopImmediatePropagation();
				e.preventDefault();
			}
			closeTooltip();
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	});

	const ref = createAttachmentKey();
	const attach = (node: HTMLElement) => {
		trigger = node;
		return () => {
			if (trigger === node) trigger = undefined;
		};
	};

	/** Its own handler, then the trigger's, as Primer's cloneElement chains them. */
	function chain<E extends Event>(mine: (e: E) => void, theirs: unknown) {
		return (e: E) => {
			mine(e);
			(theirs as ((e: E) => void) | null | undefined)?.(e);
		};
	}

	function triggerProps<T extends Own>(own: T): T {
		const describedBy = own['aria-describedby'];
		return {
			...own,
			[ref]: attach,
			'aria-describedby':
				type === 'description' && hasContent
					? [describedBy, tooltipId].filter(Boolean).join(' ')
					: describedBy,
			'aria-labelledby': type === 'label' && hasContent ? tooltipId : own['aria-labelledby'],
			onblur: chain(closeTooltip, own.onblur),
			onfocus: chain((e: FocusEvent) => {
				// Only from the keyboard: :focus-visible, not :focus.
				if ((e.target as Element).matches(':focus-visible')) openTooltip();
			}, own.onfocus),
			// Captured, so it is set before a tap's touchend can cancel it.
			onmouseovercapture: chain(() => {
				clearTimeout(openTimeout);
				openTimeout = window.setTimeout(() => {
					openTimeout = undefined;
					openTooltip();
				}, delayTimeMap[delay]);
			}, own.onmouseovercapture),
			onmouseleave: chain(closeTooltip, own.onmouseleave),
			ontouchend: chain(() => {
				clearTimeout(tapTimeout);
				tapTimeout = window.setTimeout(closeTooltip, 10);
			}, own.ontouchend)
		};
	}
</script>

{@render children(triggerProps)}
<!-- A pointer on the tooltip keeps it; a screen reader hears it through its trigger. -->
<span
	bind:this={tooltip}
	class={['Tooltip', className]}
	data-direction={calculatedDirection}
	data-component="Tooltip"
	role={type === 'description' ? 'tooltip' : undefined}
	aria-hidden="true"
	onmouseenter={openTooltip}
	onmouseleave={closeTooltip}
	ontoggle={(e) => (isPopoverOpen = e.newState === 'open')}
	id={tooltipId}
	popover="hint"
>
	{text}
</span>

<style>
	/* Tooltip.module.css */
	@keyframes tooltip-appear {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	.Tooltip {
		/* Overriding the default popover styles */
		display: none;
	}
	.Tooltip[popover] {
		position: absolute;
		width: max-content;
		max-width: 250px;
		padding: var(--overlay-paddingBlock-condensed) var(--overlay-padding-condensed);
		margin: auto;
		/* for scrollbar */
		overflow: visible;
		clip: auto;
		font: var(--text-body-shorthand-small);
		color: var(--tooltip-fgColor);
		text-align: center;
		overflow-wrap: break-word;
		white-space: normal;
		background: var(--tooltip-bgColor);
		border: 0;
		border-radius: var(--borderRadius-medium);
		-webkit-font-smoothing: subpixel-antialiased;
		inset: auto;
		text-wrap: balance;
	}
	.Tooltip[popover]:popover-open {
		display: block;
	}
	@media (forced-colors: active) {
		.Tooltip {
			outline: 1px solid transparent;
		}
	}

	/* This is needed to keep the tooltip open when the user leaves the trigger
	   element to hover tooltip */
	.Tooltip::after {
		position: absolute;
		right: 0;
		left: 0;
		display: block;
		height: var(--overlay-offset);
		content: '';
	}
	.Tooltip[data-direction='n']::after,
	.Tooltip[data-direction='ne']::after,
	.Tooltip[data-direction='nw']::after {
		top: 100%;
	}
	.Tooltip[data-direction='s']::after,
	.Tooltip[data-direction='se']::after,
	.Tooltip[data-direction='sw']::after {
		bottom: 100%;
	}
	.Tooltip[data-direction='w']::after {
		position: absolute;
		bottom: 0;
		left: 100%;
		display: block;
		width: 8px;
		height: 100%;
		content: '';
	}
	.Tooltip[data-direction='e']::after {
		position: absolute;
		right: 100%;
		bottom: 0;
		display: block;
		width: 8px;
		height: 100%;
		margin-left: -8px;
		content: '';
	}

	/* Only show animations if users don't have a preference for reduced motion */
	@media screen and (prefers-reduced-motion: no-preference) {
		.Tooltip:popover-open {
			animation-name: tooltip-appear;
			animation-duration: 0.1s;
			animation-fill-mode: forwards;
			animation-timing-function: ease-in;
			animation-delay: 0s;
		}
	}
</style>
