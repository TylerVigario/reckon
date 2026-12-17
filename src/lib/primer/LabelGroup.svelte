<!--
  Primer's LabelGroup, ported from @primer/react 38.49.0 (MIT, see LICENSE
  here): src/LabelGroup (LabelGroup.tsx, LabelGroup.module.css), without
  truncation, which reckon never asks for -- every label shows, wrapping. As a
  list, its default, each Label is a list item: "if Labels represent a list of
  tags/labels, make sure to group them in an actual <ul> unordered list"
  (primer.style, Label, accessibility). A row's states, set among the row's
  own words, are a span.

    <LabelGroup as="span"><Label>Receipt</Label><Label>Tax set by hand</Label></LabelGroup>
-->
<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { LABEL_LIST } from './label.ts';

	let {
		as = 'ul',
		class: className,
		children,
		...rest
	}: {
		/** @default 'ul' */
		as?: 'ul' | 'ol' | 'span';
		class?: string;
		children: Snippet;
	} & Omit<HTMLAttributes<HTMLElement>, 'class' | 'children'> = $props();

	// Primer's: a list is ul or ol.
	// svelte-ignore state_referenced_locally
	const isList = as === 'ul' || as === 'ol';
	setContext(LABEL_LIST, isList);
</script>

<svelte:element
	this={as}
	data-overflow="inline"
	data-list={isList || undefined}
	class={['Container', className]}
	data-component="LabelGroup"
	{...rest}
>
	{@render children()}
</svelte:element>

<style>
	/* LabelGroup.module.css */
	.Container {
		display: flex;
		flex-wrap: nowrap;
		gap: var(--base-size-4);
		line-height: 1;
		max-width: 100%;
		overflow: hidden;
		contain: layout;
	}
	.Container:where([data-overflow='inline']) {
		flex-wrap: wrap;
	}
	.Container:where([data-list]) {
		padding-inline-start: 0;
		margin-block-start: 0;
		margin-block-end: 0;
		list-style-type: none;
	}
</style>
