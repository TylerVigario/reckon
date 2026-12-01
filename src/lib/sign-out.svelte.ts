import { waitingCount } from './queue.ts';
import { running } from './timers.ts';
import { driving } from './trip/driving.ts';

/**
 * SIGNING OUT WITH WORK STILL ON THE PHONE (12 November 2026). Unsent work is
 * its maker's, and signing out leaves it where it is (#lib/owner): it goes the
 * next time they sign in here. So signing out, from either place it is offered,
 * first says what is waiting, and goes ahead once they say so -- never deleting
 * any of it, and never refusing them.
 *
 * Asked: how much is waiting, how many timers run and whether a trip is being
 * driven (#lib/trip/driving), and the form to send; null form, nothing asked.
 * The root layout draws the question.
 */
export const signingOut = $state<{
	waiting: number;
	timers: number;
	driving: boolean;
	form: HTMLFormElement | null;
}>({
	waiting: 0,
	timers: 0,
	driving: false,
	form: null
});

let sure = false;

/** A sign-out form's submit: through at once with nothing waiting, asked first otherwise. */
export async function beforeSigningOut(event: SubmitEvent) {
	if (sure) {
		sure = false;
		return;
	}
	event.preventDefault();
	const form = event.currentTarget as HTMLFormElement;
	const waiting = await waitingCount().catch(() => 0);
	const timers = running().length;
	const trip = driving() !== null;
	if (!waiting && !timers && !trip) return send(form);
	Object.assign(signingOut, { waiting, timers, driving: trip, form });
}

/** They said so: out, with their work left on the phone. */
export function signOutAnyway() {
	const form = signingOut.form;
	signingOut.form = null;
	if (form) send(form);
}

/** They stay signed in. */
export function stay() {
	signingOut.form = null;
}

function send(form: HTMLFormElement) {
	sure = true;
	form.requestSubmit();
}
