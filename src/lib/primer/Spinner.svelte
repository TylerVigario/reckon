<!--
  Primer's Spinner, ported from @primer/react 38.49.0 (MIT, see LICENSE here):
  src/Spinner (Spinner.tsx, Spinner.module.css), the parts reckon uses. Every
  spinner turns in step with every other, wherever it is in its turn when it
  appears, as Primer's do: its animation starts as far back as the clock is
  into a turn. That is set on the element, not in a style attribute, which the
  content security policy refuses.
-->
<script lang="ts">
	let {
		size = 'medium',
		srText = 'Loading'
	}: {
		size?: 'small' | 'medium' | 'large';
		/** What a screen reader is told; null where the page says it already. */
		srText?: string | null;
	} = $props();

	const SIZE = { small: '16px', medium: '32px', large: '64px' };
	const ANIMATION_DURATION_MS = 1000;
	const id = $props.id();

	function inStep(svg: SVGSVGElement) {
		if (matchMedia('(prefers-reduced-motion: no-preference)').matches)
			svg.style.setProperty('animation-delay', `${-(performance.now() % ANIMATION_DURATION_MS)}ms`);
	}
</script>

<!-- inline-flex removes the extra line height -->
<span class="Box" data-component="Spinner">
	<svg
		height={SIZE[size]}
		width={SIZE[size]}
		viewBox="0 0 16 16"
		fill="none"
		aria-hidden="true"
		aria-labelledby={srText === null ? undefined : `${id}-label`}
		class="SpinnerAnimation"
		{@attach inStep}
	>
		<circle
			cx="8"
			cy="8"
			r="7"
			stroke="currentColor"
			stroke-opacity="0.25"
			stroke-width="2"
			vector-effect="non-scaling-stroke"
		/>
		<path
			d="M15 8a7.002 7.002 0 00-7-7"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			vector-effect="non-scaling-stroke"
		/>
	</svg>
	{#if srText !== null}<span class="sr-only" id="{id}-label">{srText}</span>{/if}
</span>

<style>
	/* Spinner.module.css */
	.Box {
		display: inline-flex;
	}
	@keyframes rotate-keyframes {
		100% {
			transform: rotate(360deg);
		}
	}
	.SpinnerAnimation {
		animation: rotate-keyframes var(--base-duration-1000) var(--base-easing-linear) infinite;
	}
</style>
