<!--
  Primer's ActionMenu: a button that opens a list of what can be done to one
  thing, a person or a row. Ported from @primer/react 38.49.0 (MIT, see LICENSE
  here), with the parts reckon uses: src/ActionMenu (ActionMenu.tsx), src/ActionList
  (List.tsx, Item.tsx, Divider.tsx, shared.ts, ActionList.module.css),
  src/AnchoredOverlay (AnchoredOverlay.tsx), src/Overlay (Overlay.module.css) and
  src/hooks (useMenuInitialFocus.ts, useMenuKeyboardNavigation.ts, useMnemonics.ts,
  useAnchoredPosition.ts). Its focus and its position go through @primer/behaviors,
  as Primer's own do.

  ITS BUTTON is Primer's IconButton (#lib/primer/IconButton), the kebab, named
  by its tooltip, which stays shut while its menu is open.

  THE KEYS ARE PRIMER'S. Enter, Space and ArrowDown on the button open the menu on
  its first item, ArrowUp on its last. The arrows, Home, End, PageUp and PageDown
  move through it and wrap; a letter moves to the next item it starts. Escape closes
  it and hands focus back to the button; Tab closes it and moves on from the button.

  IT STAYS ON THE SCREEN. It opens below its button, above it where below has no
  room, and keeps to its button as the page scrolls or the window is resized. It
  keeps inside the screen rather than the page, which Primer's ActionMenu.Overlay
  offers as displayInViewport. A menu taller than the screen scrolls.

  It sits in the browser's top layer, as a popover, so nothing that clips its button
  clips it, and a tap outside it closes it. Choosing an item closes the menu and
  gives focus back to its button before the item acts, so a dialog the item opens
  hands focus back to the button as it closes.

  WHAT CAN'T BE DONE STILL SHOWS, with why under it, rather than vanishing: an
  action missing from its menu reads as one that does not exist. Primer's
  inactiveText, which "in menus ... appears below the item's title". A dangerous
  one is red and set apart by a divider.
-->
<script lang="ts" module>
	export type ActionMenuItem =
		| {
				label: string;
				variant?: 'danger';
				/** Why it can't be done here, shown under it. */
				inactiveText?: string;
				onselect?: () => void;
		  }
		| 'divider';
</script>

<script lang="ts">
	import { FocusKeys, focusZone, getAnchoredPosition } from '@primer/behaviors';
	import IconButton from './IconButton.svelte';

	let { label, items }: { label: string; items: ActionMenuItem[] } = $props();

	const id = $props.id();
	let anchor = $state<HTMLElement>();
	const anchored = (el: HTMLElement) => {
		anchor = el;
	};
	let overlay = $state<HTMLDivElement>();
	let open = $state(false);
	/** The item focus lands on as the menu opens: the last when ArrowUp opened it. */
	let landing: 'first' | 'last' = 'first';

	const menuItems = (): HTMLElement[] => [
		...(overlay?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
	];

	/**
	 * Below its button, or wherever Primer's position finds room on the screen.
	 * Only while it is open: closed, it has no size to place.
	 */
	function place() {
		if (!overlay || !anchor || !overlay.matches(':popover-open')) return;
		// Measured from the corner, where Primer's overlay opens: a menu left past
		// the edge would widen a phone's page, and the screen it is placed in.
		// Set on the element rather than written as a style attribute, which the
		// content security policy refuses (vite.config.ts).
		overlay.style.setProperty('top', '0px');
		overlay.style.setProperty('left', '0px');
		const { top, left } = getAnchoredPosition(overlay, anchor, {
			side: 'outside-bottom',
			align: 'start',
			displayInViewport: true
		});
		overlay.style.setProperty('top', `${top}px`);
		overlay.style.setProperty('left', `${left}px`);
		// Hidden until here, as Primer's overlay is until it has its position.
		overlay.setAttribute('data-placed', '');
	}

	/** Every element the button scrolls with, and the window. */
	function scrollers(from: Element): (Element | Window)[] {
		const found: (Element | Window)[] = [];
		for (let el = from.parentElement; el; el = el.parentElement) {
			const { overflowX, overflowY } = getComputedStyle(el);
			if (/auto|scroll|overlay/.test(overflowX + overflowY)) found.push(el);
		}
		return [...found, window];
	}

	$effect(() => {
		if (!open || !overlay || !anchor) return;
		const menu = overlay;
		place();
		const list = menu.querySelector<HTMLElement>('[role="menu"]');
		const zone = list
			? focusZone(list, {
					bindKeys: FocusKeys.ArrowVertical | FocusKeys.HomeAndEnd | FocusKeys.PageUpDown,
					focusOutBehavior: 'wrap'
				})
			: undefined;
		const all = menuItems();
		(landing === 'last' ? all.at(-1) : all[0])?.focus();
		landing = 'first';

		let frame = 0;
		const follow = () => {
			if (!frame)
				frame = requestAnimationFrame(() => {
					frame = 0;
					place();
				});
		};
		const scrolled = scrollers(anchor);
		for (const s of scrolled) s.addEventListener('scroll', follow, { passive: true });
		const resized = new ResizeObserver(follow);
		resized.observe(document.documentElement);
		resized.observe(menu);
		return () => {
			zone?.abort();
			for (const s of scrolled) s.removeEventListener('scroll', follow);
			resized.disconnect();
			cancelAnimationFrame(frame);
			menu.removeAttribute('data-placed');
			menu.style.removeProperty('top');
			menu.style.removeProperty('left');
		};
	});

	function hide() {
		overlay?.hidePopover();
		anchor?.focus();
	}

	function anchorKey(e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		landing = e.key === 'ArrowUp' ? 'last' : 'first';
		if (!open) overlay?.showPopover();
		else (landing === 'last' ? menuItems().at(-1) : menuItems()[0])?.focus();
	}

	function menuKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			// Closed here, not by the popover's own Escape, so focus goes back to the
			// button wherever the menu was opened from.
			e.preventDefault();
			hide();
		} else if (e.key === 'Tab') {
			// Not prevented: the Tab goes on from the button, as Primer's does.
			hide();
		} else if (
			e.key.length === 1 &&
			/[a-z\d]/i.test(e.key) &&
			!(e.ctrlKey || e.altKey || e.metaKey)
		) {
			e.stopPropagation();
			const key = e.key.toLowerCase();
			const starting = menuItems().filter((el) => el.getAttribute('aria-keyshortcuts') === key);
			const at = starting.indexOf(document.activeElement as HTMLElement);
			(at === starting.length - 1 ? starting[0] : starting[at + 1])?.focus();
		}
	}

	function choose(item: Exclude<ActionMenuItem, 'divider'>) {
		if (item.inactiveText) return;
		hide();
		item.onselect?.();
	}

	function itemKey(e: KeyboardEvent, item: Exclude<ActionMenuItem, 'divider'>) {
		if (e.key !== 'Enter' && e.key !== ' ') return;
		// Prevented, or the key would go on to press the button focus has gone back to.
		e.preventDefault();
		choose(item);
	}
</script>

<IconButton
	icon="kebab"
	variant="invisible"
	{@attach anchored}
	popovertarget="{id}-overlay"
	aria-haspopup="true"
	aria-expanded={open}
	aria-label={label}
	onkeydown={anchorKey}
/>
<div
	bind:this={overlay}
	id="{id}-overlay"
	class="Overlay"
	popover="auto"
	role="none"
	ontoggle={(e) => (open = e.newState === 'open')}
>
	<!-- Named as its button is. Primer's points aria-labelledby at the button,
	     which names nothing now its tooltip names the button: a name is not
	     followed through a second aria-labelledby. -->
	<ul class="ActionList" role="menu" aria-label={label} onkeydown={menuKey}>
		{#each items as item, i (i)}
			{#if item === 'divider'}
				<li class="Divider" aria-hidden="true"></li>
			{:else}
				<li
					id="{id}-{i}"
					class="ActionListItem"
					role="menuitem"
					tabindex="0"
					data-variant={item.variant}
					data-inactive={item.inactiveText ? 'true' : undefined}
					aria-labelledby="{id}-{i}--label"
					aria-describedby={item.inactiveText ? `${id}-${i}--warning-message` : undefined}
					aria-keyshortcuts={item.label.charAt(0).toLowerCase() || undefined}
					onclick={() => choose(item)}
					onkeydown={(e) => itemKey(e, item)}
				>
					<div class="ActionListContent">
						<span class="ActionListSubContent">
							<span id="{id}-{i}--label" class="ItemLabel">{item.label}</span>
							{#if item.inactiveText}
								<span id="{id}-{i}--warning-message" class="InactiveWarning">
									{item.inactiveText}
								</span>
							{/if}
						</span>
					</div>
				</li>
			{/if}
		{/each}
	</ul>
</div>

<style>
	/* Overlay.module.css, its anchored overlay. The browser's own popover styles
	   cleared: the menu opens in the corner, as Primer's does, and is placed
	   against its button. */
	.Overlay {
		position: absolute;
		inset: 0 auto auto 0;
		margin: 0;
		padding: 0;
		border: 0;
		color: inherit;

		max-width: calc(100vw - 2rem);
		width: auto;
		min-width: 192px;
		height: auto;
		max-height: 100vh;
		overflow: auto;
		background-color: var(--overlay-bgColor);
		border-radius: var(--borderRadius-large);
		box-shadow: var(--shadow-floating-small);
	}
	.Overlay:not([data-placed]) {
		visibility: hidden;
	}
	.Overlay:focus {
		outline: none;
	}
	@media (forced-colors: active) {
		.Overlay {
			outline: solid 1px transparent;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.Overlay {
			animation: overlay-appear 200ms cubic-bezier(0.33, 1, 0.68, 1);
		}
	}
	@keyframes overlay-appear {
		0% {
			opacity: 0;
		}
		100% {
			opacity: 1;
		}
	}

	/* ActionList.module.css, its inset list as a menu holds it. */
	.ActionList {
		margin: 0;
		padding-block: var(--base-size-8);
		padding-inline: 0;
		list-style: none;
	}

	.ActionListItem {
		position: relative;
		margin-inline: var(--base-size-8);
		list-style: none;
		background-color: var(--control-transparent-bgColor-rest);
		border-radius: var(--borderRadius-medium);
	}
	@media (hover: hover) {
		.ActionListItem:hover,
		.ActionListItem:active {
			cursor: pointer;
		}
		.ActionListItem:hover {
			background-color: var(--control-transparent-bgColor-hover);
		}
		.ActionListItem:hover:not(:focus-visible) {
			/* Windows high contrast */
			outline: solid var(--borderWidth-thin) transparent;
			outline-offset: calc(-1 * var(--borderWidth-thin));
			box-shadow: var(--boxShadow-thin) var(--control-transparent-borderColor-active);
		}
	}
	.ActionListItem:active {
		background-color: var(--control-transparent-bgColor-active);
		outline: solid var(--borderWidth-thin) transparent;
		outline-offset: calc(-1 * var(--borderWidth-thin));
		box-shadow: var(--boxShadow-thin) var(--control-transparent-borderColor-active);
	}
	/* postcss-preset-primer's focusOutline mixin, at no offset. */
	.ActionListItem:focus-visible {
		outline: 2px solid var(--focus-outline-color, var(--focus-outlineColor));
		outline-offset: 0;
		box-shadow: none;
	}
	@media (forced-colors: active) {
		.ActionListItem:focus-visible {
			outline: solid 1px transparent !important;
		}
	}

	.ActionListItem[data-variant='danger'] .ItemLabel {
		color: var(--control-danger-fgColor-rest);
	}
	@media (hover: hover) {
		.ActionListItem[data-variant='danger']:hover {
			background: var(--control-danger-bgColor-hover);
		}
		.ActionListItem[data-variant='danger']:hover .ItemLabel {
			color: var(--control-danger-fgColor-hover);
		}
	}
	.ActionListItem[data-variant='danger']:active {
		background: var(--control-danger-bgColor-active);
	}
	.ActionListItem[data-variant='danger']:active .ItemLabel {
		color: var(--control-danger-fgColor-hover);
	}

	/* Inactive: muted, all but why. After danger, which it outranks, as in Primer. */
	.ActionListItem[data-inactive='true'] .ItemLabel,
	.ActionListItem[data-inactive='true']:hover .ItemLabel,
	.ActionListItem[data-inactive='true']:active .ItemLabel {
		color: var(--fgColor-muted);
	}
	@media (hover: hover) {
		.ActionListItem[data-inactive='true']:hover {
			cursor: not-allowed;
			background-color: transparent;
		}
	}
	.ActionListItem[data-inactive='true']:active {
		background: transparent;
	}

	.ActionListContent {
		position: relative;
		display: grid;
		width: 100%;
		box-sizing: border-box;
		color: var(--control-fgColor-rest);
		text-align: left;
		user-select: none;
		background-color: transparent;
		border: none;
		border-radius: var(--borderRadius-medium);
		transition: background 33.333ms linear;
		padding-block: var(--control-medium-paddingBlock);
		padding-inline: var(--control-medium-paddingInline-condensed);
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
		grid-template-rows: min-content;
		grid-template-areas: 'spacer leadingAction leadingVisual content';
		grid-template-columns: min-content min-content min-content minmax(0, auto);
		align-items: start;
	}
	/* Not in Primer React: reckon's touch target, Primer's own token (primer.css). An
	   item is 44px tall on a touch screen, its label centred in it. */
	@media (pointer: coarse) {
		.ActionListContent {
			padding-block: max(
				var(--control-medium-paddingBlock),
				calc((var(--control-minTarget-auto, 0px) - 20px) / 2)
			);
		}
	}

	.ActionListSubContent {
		grid-area: content;
		position: relative;
		display: grid;
		width: 100%;
		grid-template-rows: min-content;
		grid-template-areas: 'label trailingVisual trailingAction';
		grid-template-columns: minmax(0, auto) min-content min-content;
		align-items: start;
	}

	.ItemLabel {
		position: relative;
		font-size: var(--text-body-size-medium);
		font-weight: var(--base-text-weight-normal);
		line-height: 20px;
		color: var(--fgColor-default);
		grid-area: label;
		word-break: break-word;
	}

	.InactiveWarning {
		font-size: var(--text-body-size-small);
		line-height: 16px;
		color: var(--fgColor-attention);
		grid-row: 2/2;
	}

	.Divider {
		display: block;
		height: var(--borderWidth-thin);
		padding: 0;
		margin-block-start: calc(var(--base-size-8) - var(--borderWidth-thin));
		margin-block-end: var(--base-size-8);
		list-style: none;
		background: var(--borderColor-muted);
		border: 0;
	}
	.Divider:first-child {
		display: none;
	}
</style>
