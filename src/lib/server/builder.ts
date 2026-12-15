import { todayIn } from '#lib/format.ts';
import { businessDefaults } from './business.ts';
import { chargeEveryAgreement } from './charges.ts';
import { log } from './log.ts';
import { placeEveryClientsWork } from './work.ts';

/**
 * THE INVOICE BUILDER, run as the server starts and as each business day
 * begins after, until it stops: each agreement's period charged as it begins
 * (#lib/server/charges), and then every client's work placed on their drafts
 * (#lib/server/work) -- what a period newly charged covers is known by then.
 * Nothing on the host runs it. The timer keeps nothing running, so
 * adapter-node's shutdown waits for nothing of it.
 */
export function startBuilding() {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const zone = async () => (await businessDefaults()).zone;
	const run = async () => {
		try {
			const today = todayIn(await zone());
			await chargeEveryAgreement(today);
			await placeEveryClientsWork(today);
		} catch (e) {
			log.error({ err: e }, 'Building drafts failed');
		}
	};
	// Just past the business's next midnight, worked out again each day, so a
	// change of zone or of the clocks is followed.
	const arm = async () => {
		if (stopped) return;
		const now = Temporal.Now.zonedDateTimeISO(await zone());
		const next = now.toPlainDate().add({ days: 1 }).toZonedDateTime(now.timeZoneId);
		timer = setTimeout(() => void run().then(arm), now.until(next).total('milliseconds') + 1000);
		timer.unref();
	};
	void run().then(arm);
	process.once('sveltekit:shutdown', () => {
		stopped = true;
		clearTimeout(timer);
	});
}
