<!--
  Primer's Button (@primer/react 38.49.0, src/Button/Button.tsx): a button,
  drawn by ButtonBase (#lib/primer/ButtonBase).

    <Button variant="primary" loading={saving} loadingAnnouncement="Saving the entry">Save</Button>
-->
<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import ButtonBase from './ButtonBase.svelte';
	import type { ButtonBaseProps } from './button.ts';

	let props: ButtonBaseProps & HTMLButtonAttributes = $props();
</script>

<ButtonBase {...props} />
