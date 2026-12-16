/**
 * WHETHER THE PAGE IS STILL ARRIVING. What a page shows as it arrives is
 * part of it, read as the page is read. What appears on a page already shown
 * -- a refusal, a change saved, the connection lost -- is news, and is said
 * (#lib/primer/Banner, #lib/primer/live-region). The root layout marks each
 * page arriving as a navigation begins, and arrived once it has: SvelteKit
 * says a navigation is done only after the page it brings is mounted, on the
 * first load as on every later one.
 */
let now = true;

export const arriving = (): boolean => now;

export function markArriving(is: boolean): void {
	now = is;
}
