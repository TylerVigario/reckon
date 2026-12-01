import { drivingChoices } from '#lib/server/trip-choices.ts';
import { fieldOnly } from '#lib/server/mine.ts';
import type { PageServerLoad } from './$types';

/**
 * A trip set going and driven, its times tapped as they happen: who can drive
 * it, in what, and the places it can stop. The trip itself is the phone's
 * (#lib/trip/driving), and the server hears of it only once it is saved.
 */
export const load: PageServerLoad = async ({ locals }) =>
	drivingChoices(locals.user!.id, fieldOnly(locals));
