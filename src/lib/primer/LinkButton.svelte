<!--
  Primer's LinkButton (@primer/react 38.49.0, src/Button/LinkButton.tsx): a
  link drawn as a button, by ButtonBase (#lib/primer/ButtonBase).

    <LinkButton href={resolve('/timesheet/start')} variant="primary">Start a timer</LinkButton>
-->
<script lang="ts">
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import ButtonBase from './ButtonBase.svelte';
	import type { ButtonBaseProps } from './button.ts';

	let props: ButtonBaseProps & HTMLAnchorAttributes & { href: string } = $props();
</script>

<ButtonBase as="a" {...props} />
