<!--
  Primer's IconButton (@primer/react 38.49.0, src/Button/IconButton.tsx): a
  button that is only an icon, drawn by ButtonBase (#lib/primer/ButtonBase), as
  a link with as="a". Its aria-label is its tooltip (#lib/primer/Tooltip), which
  names it, or its description is, which describes it while aria-label names
  it. One disabled, or opening a menu that is open, shows none.

    <IconButton icon="pencil" variant="invisible" aria-label="Change address" onclick={move} />
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import ButtonBase from './ButtonBase.svelte';
	import Tooltip from './Tooltip.svelte';
	import type { IconButtonProps } from './button.ts';

	let {
		as = 'button',
		icon,
		'aria-label': ariaLabel,
		description,
		disabled,
		tooltipDirection,
		unsafeDisableTooltip = false,
		class: className,
		...props
	}: IconButtonProps &
		Omit<HTMLButtonAttributes, 'aria-label'> & { as?: 'button' | 'a'; href?: string } = $props();

	// A menu it opens, open: its tooltip would cover the menu.
	const hasActivePopup = $derived(
		(props['aria-expanded'] === true || props['aria-expanded'] === 'true') &&
			props['aria-haspopup'] === 'true'
	);
	const withoutTooltip = $derived(unsafeDisableTooltip || disabled || !ariaLabel);
	const type = $derived(as === 'button' ? 'button' : undefined);
</script>

{#if withoutTooltip}
	<ButtonBase
		{as}
		{icon}
		class={['IconButton', className]}
		data-component="IconButton"
		{type}
		aria-label={ariaLabel}
		{disabled}
		{...props}
	/>
{:else}
	<Tooltip
		text={description ?? ariaLabel}
		type={description ? 'description' : 'label'}
		direction={tooltipDirection}
		_privateDisableTooltip={hasActivePopup}
	>
		{#snippet children(trigger)}
			<ButtonBase
				{...trigger({
					as,
					icon,
					class: ['IconButton', className],
					'data-component': 'IconButton',
					type,
					// Described by its tooltip, it keeps aria-label to name it.
					'aria-label': description ? ariaLabel : undefined,
					...props
				} as ComponentProps<typeof ButtonBase>)}
			/>
		{/snippet}
	</Tooltip>
{/if}
