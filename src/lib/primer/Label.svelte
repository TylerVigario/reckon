<!--
  Primer's Label, ported from @primer/react 38.49.0 (MIT, see LICENSE here):
  src/Label (Label.tsx, Label.module.css). A word or two saying what state a
  thing is in, in one of Primer's colours. The colour is never all it says:
  "you can't rely on the scheme/variant alone to give meaning to your
  content. Make sure that the label text provides sufficient meaning/context
  on its own" (primer.style, Label, accessibility). In a LabelGroup that is a
  list (#lib/primer/LabelGroup), it is a list item.

    <Label variant="attention">Not confirmed this quarter</Label>
-->
<script lang="ts">
	import { getContext, type Snippet } from 'svelte';
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import { LABEL_LIST, type LabelVariant } from './label.ts';

	let {
		as = 'span',
		size = 'small',
		variant = 'default',
		class: className,
		children,
		...rest
	}: {
		as?: 'span' | 'a';
		/** @default 'small' */
		size?: 'small' | 'large';
		/** @default 'default' */
		variant?: LabelVariant;
		class?: string;
		children: Snippet;
	} & Omit<HTMLAnchorAttributes, 'class' | 'children'> = $props();

	const inList = getContext<boolean | undefined>(LABEL_LIST) ?? false;
</script>

{#snippet label()}
	<svelte:element
		this={as}
		class={['Label', className]}
		data-size={size}
		data-variant={variant}
		{...rest}
		data-component="Label"
	>
		{@render children()}
	</svelte:element>
{/snippet}

{#if inList}<li>{@render label()}</li>{:else}{@render label()}{/if}

<style>
	/* Label.module.css, and from Primer's BaseStyles the border-box sizing
	   its height is given in. */
	:where(.Label) {
		box-sizing: border-box;
		display: inline-flex;
		font-size: var(--text-body-size-small);
		font-weight: var(--base-text-weight-medium);
		line-height: 1;
		color: var(--fgColor-default);
		white-space: nowrap;
		background-color: transparent;
		border-style: solid;
		border-width: var(--borderWidth-thin);
		border-radius: var(--borderRadius-full);
		align-items: center;
	}
	:where(.Label):where([data-size='small']) {
		height: var(--base-size-20);
		padding: 0 var(--base-size-6);
	}
	:where(.Label):where([data-size='large']) {
		height: var(--base-size-24);
		padding: 0 var(--base-size-8);
	}
	:where(.Label):where([data-variant='default']) {
		border-color: var(--borderColor-default);
	}
	:where(.Label):where([data-variant='primary']) {
		border-color: var(--fgColor-default);
	}
	:where(.Label):where([data-variant='secondary']) {
		color: var(--fgColor-muted);
		border-color: var(--borderColor-muted);
	}
	:where(.Label):where([data-variant='accent']) {
		color: var(--fgColor-accent);
		border-color: var(--bgColor-accent-emphasis);
	}
	:where(.Label):where([data-variant='success']) {
		color: var(--fgColor-success);
		border-color: var(--bgColor-success-emphasis);
	}
	:where(.Label):where([data-variant='attention']) {
		color: var(--fgColor-attention);
		border-color: var(--bgColor-attention-emphasis);
	}
	:where(.Label):where([data-variant='severe']) {
		color: var(--fgColor-severe);
		border-color: var(--bgColor-severe-emphasis);
	}
	:where(.Label):where([data-variant='danger']) {
		color: var(--fgColor-danger);
		border-color: var(--borderColor-danger-emphasis);
	}
	:where(.Label):where([data-variant='done']) {
		color: var(--fgColor-done);
		border-color: var(--bgColor-done-emphasis);
	}
	:where(.Label):where([data-variant='sponsors']) {
		color: var(--fgColor-sponsors);
		border-color: var(--bgColor-sponsors-emphasis);
	}
</style>
