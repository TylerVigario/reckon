import type { AnchorAlignment, AnchorSide } from '@primer/behaviors';

/** Primer's Tooltip directions (@primer/react 38.49.0, src/TooltipV2/Tooltip.tsx). */
export type TooltipDirection = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** Where @primer/behaviors places a tooltip going each way. */
export const directionToPosition: Record<
	TooltipDirection,
	{ side: AnchorSide; align: AnchorAlignment }
> = {
	nw: { side: 'outside-top', align: 'end' },
	n: { side: 'outside-top', align: 'center' },
	ne: { side: 'outside-top', align: 'start' },
	e: { side: 'outside-right', align: 'center' },
	se: { side: 'outside-bottom', align: 'start' },
	s: { side: 'outside-bottom', align: 'center' },
	sw: { side: 'outside-bottom', align: 'end' },
	w: { side: 'outside-left', align: 'center' }
};

/** The way a tooltip went, where its own way had no room. */
export const positionToDirection: Record<string, TooltipDirection> = {
	'outside-top-end': 'nw',
	'outside-top-center': 'n',
	'outside-top-start': 'ne',
	'outside-right-center': 'e',
	'outside-bottom-start': 'se',
	'outside-bottom-center': 's',
	'outside-bottom-end': 'sw',
	'outside-left-center': 'w'
};

/** How long a pointer rests on its trigger before it shows. */
export const delayTimeMap = { short: 50, medium: 400, long: 1200 };
