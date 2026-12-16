import { announce } from '@primer/live-region-element';
import type { Attachment } from 'svelte/attachments';
import { arriving } from '../arrival.ts';

/**
 * Primer's Announce, ported from @primer/react 38.49.0 (MIT, see LICENSE here):
 * src/live-region (Announce.tsx, AriaStatus.tsx, AriaAlert.tsx) and
 * src/internal/hooks/useAnnounce.ts, as an attachment. What it is attached to
 * is said through Primer's live region, @primer/live-region-element -- the
 * one <live-region> in every page (src/app.html), or from an open dialog, one
 * Primer's makes in the dialog -- when it appears on a page already shown
 * (#lib/arrival), and again whenever its words change. Politely, after
 * whatever is being said, as AriaStatus does; or at once, as AriaAlert does.
 * The same words twice running are said once, and nothing is said of what is
 * not shown, as with Primer's.
 *
 *     <div {@attach announced({ politeness: 'polite' })}>{changes} waiting to send</div>
 */
export function announced({
	politeness = 'polite',
	onShow = true
}: {
	politeness?: 'polite' | 'assertive';
	/** Said as it appears, as well as when it changes. */
	onShow?: boolean;
} = {}): Attachment<HTMLElement> {
	return (node) => {
		let last = words(node);
		const say = () => {
			if (!node.checkVisibility({ visibilityProperty: true })) return;
			const now = words(node);
			if (!now || now === last) return;
			last = now;
			void announce(now, { politeness, from: node });
		};
		if (onShow && !arriving()) {
			last = '';
			say();
		}
		const changes = new MutationObserver(say);
		changes.observe(node, { subtree: true, childList: true, characterData: true });
		return () => changes.disconnect();
	};
}

/**
 * What it says, as it reads. A line of its own -- a title over its description
 * -- ends as a sentence does, so it is heard as one rather than run into the
 * next.
 */
function words(node: HTMLElement): string {
	const lines = node.innerText
		.split(/\n+/)
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
	return lines
		.map((line, i) => (i < lines.length - 1 && !/[.!?:…]$/.test(line) ? `${line}.` : line))
		.join(' ');
}
