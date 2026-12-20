/** Primer's Label colours (@primer/react 38.49.0, src/Label/Label.tsx). */
export type LabelVariant =
	| 'default'
	| 'primary'
	| 'secondary'
	| 'accent'
	| 'success'
	| 'attention'
	| 'severe'
	| 'danger'
	| 'done'
	| 'sponsors';

/** Set by a LabelGroup that is a list: each Label in it is a list item. */
export const LABEL_LIST = Symbol('LabelGroup list');
