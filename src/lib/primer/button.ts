import type { Snippet } from 'svelte';
import type { OcticonName } from '../octicons.ts';

/** Primer's Button variants (@primer/react 38.49.0, src/Button/types.ts), those reckon draws. */
export type ButtonVariant = 'default' | 'primary' | 'danger' | 'invisible';
export type ButtonSize = 'small' | 'medium';

/** What Button and LinkButton take besides their element's own attributes (#lib/primer/ButtonBase). */
export type ButtonBaseProps = {
	/** @default 'default' */
	variant?: ButtonVariant;
	/** @default 'medium' */
	size?: ButtonSize;
	/** The width of what holds it. */
	block?: boolean;
	/** Working: a spinner, and a press does nothing. */
	loading?: boolean;
	/** What it is doing while it works, said and described. @default 'Loading' */
	loadingAnnouncement?: string;
	leadingVisual?: OcticonName;
	trailingVisual?: OcticonName;
	children?: Snippet;
};
