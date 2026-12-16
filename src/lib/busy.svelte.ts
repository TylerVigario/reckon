import { announce } from '@primer/live-region-element';
import type { Attachment } from 'svelte/attachments';

/**
 * A BUTTON THAT IS WORKING -- saving, sending, making a passkey -- is drawn as
 * Primer's loading Button: "don't remove them from the DOM or add disabled to
 * avoid disrupting focus and keyboard navigation. Instead, add
 * aria-disabled="true" to indicate the loading state" (primer.style, Button,
 * accessibility). So it keeps its focus and its place, a spinner stands where
 * its label was (#lib/primer.css), a second press does nothing -- the press is
 * refused before anything else hears it, Enter in a field included, since that
 * presses the form's button -- and what it is doing is said, once, politely,
 * through Primer's live region (#lib/primer/live-region): "Include a visually
 * hidden, ARIA live region (using aria-live="polite") message like "Saving
 * profile"". From a dialog, it is said from the dialog, the rest of the page
 * being hidden from a screen reader while one is open. A button not shown --
 * the second of a Banner's, drawn for the other layout -- says nothing.
 *
 *     <button class="btn pri" {@attach busy(saving && 'Saving the entry')}>Save</button>
 */
export function busy(said: string | false | null | undefined): Attachment<HTMLElement> {
	return (node) => {
		if (!said) return;
		const refuse = (e: Event) => {
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		node.setAttribute('aria-disabled', 'true');
		node.dataset.loading = 'true';
		node.addEventListener('click', refuse, true);
		if (node.checkVisibility()) void announce(said, { politeness: 'polite', from: node });
		return () => {
			node.removeAttribute('aria-disabled');
			delete node.dataset.loading;
			node.removeEventListener('click', refuse, true);
		};
	};
}
