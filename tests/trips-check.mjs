#!/usr/bin/env node
/**
 * Proves a trip is recorded in the app, or driven with its times tapped as they
 * happen: the stops in order, each drive's miles before anyone types them,
 * each leg given to whoever caused it, when it was driven and how long each
 * drive took, what the trip bills -- its miles, and its time as Drive time --
 * and pays the vehicle it was driven in and whoever drove it, and the trip as
 * it is kept.
 *
 *   node tests/trips-check.mjs <base-url> <email>
 *
 * Three trips on the demo. Harbor Light's Woodland office and then Valley
 * Oak's clinic, each drive starting as Sam drove it today, the way back the
 * clinic's -- and the clinic inside the demo's free radius, so what was driven
 * for it bills nothing, its miles or its time -- its miles billing as Van
 * mileage while it is put in the business's van, and as Mileage again in the
 * Tacoma. A trip in the van keeps Van mileage when changed after it is
 * retired. Then the building on Maple Street, where Harbor Light and
 * Pinecrest both have a site: one stop, each way half the site's round trip
 * and split between them, until Pinecrest asked once the driver was there.
 * The second is taken back again. Then the third, to Valley Oak's clinic,
 * driven with each time tapped as it happens, saved once back, and taken back
 * too.
 *
 * Uses the browser on 9222, as console-check does.
 */
import { signIn } from './passkeys.mjs';
const [, , base, email] = process.argv;
if (!base || !email) {
	console.error('usage: node tests/trips-check.mjs <base-url> <email>');
	process.exit(2);
}

const targets = /** @type {{ type: string; webSocketDebuggerUrl: string }[]} */ (
	await (await fetch('http://127.0.0.1:9222/json')).json()
);
const target = targets.find((t) => t.type === 'page');
if (!target) {
	console.error('No browser on 9222. Start headless_shell with --remote-debugging-port=9222.');
	process.exit(2);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
/** @type {string[]} */
const uncaught = [];
ws.onmessage = (/** @type {{ data: string }} */ m) => {
	const x = JSON.parse(m.data);
	if (x.id && waiting.has(x.id)) waiting.get(x.id)(x);
	if (x.method === 'Runtime.exceptionThrown') {
		const d = x.params.exceptionDetails;
		uncaught.push((d.exception?.description ?? d.text).split('\n')[0]);
	}
};
/** @returns {Promise<any>} */
const send = (/** @type {string} */ method, /** @type {Record<string, unknown>} */ params = {}) =>
	new Promise((res) => {
		const n = ++id;
		waiting.set(n, res);
		ws.send(JSON.stringify({ id: n, method, params }));
	});
const evaluate = async (/** @type {string} */ expression) =>
	(await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result
		?.result?.value;
/**
 * Runs `fn` in the page with `args` handed to it as values. The function's
 * source is this file's own; nothing is written into it, so no value -- a
 * name, what is typed into a field -- can become code the page runs.
 */
const run = async (/** @type {Function} */ fn, /** @type {unknown[]} */ ...args) => {
	const page = await send('Runtime.evaluate', { expression: 'globalThis' });
	return (
		await send('Runtime.callFunctionOn', {
			objectId: page.result?.result?.objectId,
			functionDeclaration: fn.toString(),
			arguments: args.map((value) => ({ value })),
			awaitPromise: true,
			returnByValue: true
		})
	).result?.result?.value;
};
const settle = (ms = 2000) => new Promise((r) => setTimeout(r, ms));

/**
 * Text that may have come from the page, made fit for one line of this log.
 * Every control character -- a line break, a terminal escape -- goes, a line
 * break leaving a space, so nothing a page says can start a line here or pass
 * for one of GitHub's workflow commands.
 */
const line = (/** @type {string} */ s) =>
	s.replace(/(?:(?!\n)\p{Cc})+|(?=\n)/gu, ' ').replace(/\n/g, '');
const go = async (/** @type {string} */ path) => {
	await send('Page.navigate', { url: base + path });
	await settle(2500);
};

await send('Page.enable');
await send('Runtime.enable');
if (base.startsWith('http:'))
	await send('Network.enable').then(() =>
		send('Network.setExtraHTTPHeaders', { headers: { 'x-forwarded-proto': 'http' } })
	);

/** @type {string[]} */
const failures = [];
const check = (/** @type {boolean} */ pass, /** @type {string} */ what) =>
	pass ? console.log(`  ✓ ${line(what)}`) : failures.push(what);

// Signed in with the passkey tests/passkeys.mjs gave them, its session handed to the browser.
{
	const { name, value } = await signIn(base, email);
	await send('Network.setCookie', {
		name,
		value,
		url: base,
		httpOnly: true,
		sameSite: 'Lax',
		// A __Secure- cookie must say it is Secure, as Better Auth sets it; Chrome
		// keeps one for localhost over http, a secure context.
		secure: name.startsWith('__Secure-')
	});
}

/** A field set as a person sets it: its value, then the event the page listens for. */
const set = (/** @type {string} */ field, /** @type {string} */ value, event = 'input') =>
	run(
		(/** @type {string} */ selector, /** @type {string} */ v, /** @type {string} */ kind) => {
			const f = /** @type {HTMLInputElement} */ (document.querySelector(selector));
			f.value = v;
			f.dispatchEvent(new Event(kind, { bubbles: true }));
		},
		field,
		value,
		event
	);
/** A select set to the option that reads `label`. */
const choose = (/** @type {string} */ selector, /** @type {string} */ label) =>
	run(
		(/** @type {string} */ sel, /** @type {string} */ text) => {
			const s = /** @type {HTMLSelectElement} */ (document.querySelector(sel));
			s.value = [...s.options].find((o) => o.textContent?.trim() === text)?.value ?? '';
			s.dispatchEvent(new Event('change', { bubbles: true }));
			return s.value !== '';
		},
		selector,
		label
	);
const tap = (/** @type {string} */ label) =>
	run((/** @type {string} */ text) => {
		const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === text);
		b?.click();
		return !!b;
	}, label);
/** Ticks or picks the choice whose label says `label`, in a checkbox or radio group. */
const pick = (/** @type {string} */ label) =>
	run((/** @type {string} */ text) => {
		const l = [...document.querySelectorAll('label.chk, label.rad')].find(
			(x) => x.querySelector('.chk-t, .rad-t')?.textContent?.trim() === text
		);
		/** @type {HTMLInputElement | null | undefined} */ (l?.querySelector('input'))?.click();
		return !!l;
	}, label);
const page = async () =>
	/** @type {string} */ (await evaluate(`document.querySelector('main')?.innerText ?? ''`));
const milesTyped = async () =>
	/** @type {string[]} */ (
		await evaluate(`[...document.querySelectorAll('.mi input')].map((i) => i.value)`)
	);
/** A stop at one of a client's sites, and -- when asked -- whoever else is at its address. */
const addStop = async (
	/** @type {string} */ client,
	/** @type {string} */ site,
	/** @type {string | null} */ alsoHere = null
) => {
	await tap('Add a stop');
	await settle(300);
	await choose('#s-client', client);
	await settle(200);
	await choose('#s-site', site);
	await settle(200);
	if (alsoHere) check(await pick(alsoHere), `${alsoHere} is offered as here too`);
	await tap('Add the stop');
	await settle(400);
};

// ----------------------------------------------- A then B, in the Tacoma
await go('/trips/new');
await addStop('Harbor Light Dental', 'Woodland office');
await addStop('Valley Oak Veterinary', 'Clinic');
await settle(1200);
const typedFirst = await milesTyped();
const first = await page();
check(
	typedFirst.join(' ') === '21.0 22.0 14.0' && first.includes('as last driven'),
	`each drive starts as it was last driven (${typedFirst.join(', ')})`
);
check(
	/Harbor Light Dental\s+Base → Woodland office, caused by the first stop/.test(first) &&
		/Valley Oak Veterinary\s+Clinic → Base, the way back from the last stop/.test(first),
	"the drive out is the first client's, and the way back the last's"
);
const vehicle = /** @type {string} */ (
	await evaluate(
		`document.querySelector('#t-vehicle')?.selectedOptions[0]?.textContent?.trim() ?? ''`
	)
);
check(
	vehicle.startsWith('Tacoma'),
	`it starts in the driver's own vehicle, the Ranger being retired (${vehicle})`
);
// The clinic, 14 miles one way, is inside the 15-mile free radius: the drives
// that are its, 22 and 14 miles, bill nothing, and Harbor Light's 21 bill
// $13.86, of which the Tacoma is paid 90%.
check(
	first.includes('$13.86') &&
		first.includes('36.0 mi of it free within 15 miles') &&
		(first.match(/Free: within 15 miles/g) ?? []).length === 2 &&
		first.includes('Avery Lind, for the Tacoma') &&
		first.includes('$12.47'),
	"it comes to $13.86, the clinic's 36 miles free, of which the Tacoma is paid $12.47"
);
// In the Transit van, the business's own, its miles bill as the van's own
// service, Van mileage, at $0.95: Harbor Light's 21 bill $19.95, and pay
// nobody. Back in the Tacoma they bill as Mileage again.
const billsAs = async () =>
	/** @type {string} */ (
		await evaluate(
			`document.querySelector('#t-service')?.selectedOptions[0]?.textContent?.trim() ?? ''`
		)
	);
await choose('#t-vehicle', 'Transit van · the business’s');
await settle(1500);
const inVan = await page();
const vanBills = await billsAs();
check(
	vanBills === 'Van mileage' && inVan.includes('Transit van’s own.') && inVan.includes('$19.95'),
	`in the Transit van its miles bill as the van’s own, Van mileage: $19.95 (${vanBills})`
);
await choose('#t-vehicle', 'Tacoma · Avery Lind’s');
await settle(1500);
const tacomaBills = await billsAs();
check(
	tacomaBills === 'Mileage' && (await page()).includes('$13.86'),
	`and back in the Tacoma, as Mileage: $13.86 (${tacomaBills})`
);
// When it was driven: yesterday, so no time it says is still to come. Each
// drive takes from leaving one place to reaching the next: 30, 25 and 30
// minutes. Harbor Light's 30 bill $22.50 as Drive time at $45.00 an hour, and
// the clinic's 55 nothing; all 85 pay Avery $21.00 an hour for driving, so the
// trip keeps less than it pays.
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const TIMES = ['08:00', '08:30', '09:40', '10:05', '11:00', '11:30'];
await set('#t-day', yesterday);
await run((/** @type {string[]} */ times) => {
	document.querySelectorAll('input[type="time"]').forEach((f, k) => {
		/** @type {HTMLInputElement} */ (f).value = times[k];
		f.dispatchEvent(new Event('input', { bubbles: true }));
	});
}, TIMES);
await settle(1500);
const timed = await page();
check(
	(timed.match(/30 min/g) ?? []).length >= 2 &&
		timed.includes('25 min') &&
		timed.includes('Drive time') &&
		timed.includes('$22.50') &&
		timed.includes('Avery Lind, for driving') &&
		timed.includes('$29.75') &&
		timed.includes('-$5.86'),
	"each drive takes its time, Harbor Light's billed $22.50 as Drive time, paying Avery $29.75 for all of it and keeping -$5.86"
);
// Sam beside Avery: Harbor Light's 30 minutes bill for two, $45.00 and $30.00
// more an hour, $37.50, and all 85 pay Sam $24.00 an hour for riding along,
// $34.00.
const rides = (/** @type {string} */ name) =>
	run((/** @type {string} */ who) => {
		const box = /** @type {HTMLInputElement | undefined} */ (
			[...document.querySelectorAll('input[name="t-riders"]')].find(
				(i) => i.closest('label')?.textContent?.trim() === who
			)
		);
		box?.click();
		return !!box;
	}, name);
check(await rides('Sam Ortega'), 'anyone else on the team can be ticked as riding');
await settle(1500);
const two = await page();
check(
	two.includes('$37.50') &&
		two.includes('for 2') &&
		two.includes('Sam Ortega, for riding along') &&
		two.includes('$34.00') &&
		two.includes('-$24.86'),
	'with Sam riding, its drive time bills for two, $37.50, pays Sam $34.00 and keeps -$24.86'
);
await rides('Sam Ortega');
await settle(1500);
check(
	(await page()).includes('$22.50') && !(await page()).includes('for riding along'),
	'and alone again, for one'
);
await set('#t-left', '1000');
await set('#t-back', '1057');
await set('#t-note', 'Cable, then the clinic');
await settle(300);
// Chips and headings are set in capitals, and innerText says them so.
check(/as the legs say/i.test(await page()), 'the odometer agrees with the legs');
await tap('Save the trip');
await settle(2500);
const saved = /** @type {string} */ (await evaluate('location.pathname'));
const kept = await page();
check(
	/^\/trips\/[0-9a-f-]{36}$/.test(saved) &&
		kept.includes('Woodland office') &&
		/what it pays/i.test(kept) &&
		kept.includes('$12.47') &&
		kept.includes('36.0 mi of it free, within 15 miles') &&
		(kept.match(/Free: within 15 miles/g) ?? []).length === 2 &&
		/Left 8:00\W*AM/i.test(kept) &&
		/Got back 11:30\W*AM/i.test(kept) &&
		kept.includes('Avery Lind, for driving') &&
		kept.includes('$29.75') &&
		kept.includes('odometer 1,000 → 1,057') &&
		kept.includes('Cable, then the clinic'),
	`it is kept as it was recorded (${saved})`
);

// ------------------------------------------- changed after it was saved
await run(() =>
	/** @type {HTMLAnchorElement | undefined} */ (
		[...document.querySelectorAll('a')].find(
			(a) => a.textContent?.trim() === 'Change' && a.pathname.endsWith('/change')
		)
	)?.click()
);
await settle(2500);
const before = await milesTyped();
const filledIn = /** @type {{ note: string; left: string; title: string; times: string }} */ (
	await evaluate(`({
		note: document.querySelector('#t-note')?.value ?? '',
		left: document.querySelector('#t-left')?.value ?? '',
		title: document.querySelector('main')?.innerText.includes('Change the trip') ? 'Change the trip' : '',
		times: [...document.querySelectorAll('input[type="time"]')].map((f) => f.value).join(' ')
	})`)
);
check(
	before.join(' ') === '21 22 14' &&
		filledIn.note === 'Cable, then the clinic' &&
		filledIn.left === '1000' &&
		filledIn.times === TIMES.join(' ') &&
		filledIn.title === 'Change the trip',
	`Change opens the trip as it was saved (${before.join(', ')}; ${filledIn.left}; ${filledIn.times}; ${filledIn.note})`
);
// Harbor Light's drive was 24 miles, not 21, which bill $15.84.
await run(() => {
	const out = /** @type {HTMLInputElement} */ (document.querySelectorAll('.mi input')[0]);
	out.value = '24';
	out.dispatchEvent(new Event('input', { bubbles: true }));
});
await set('#t-back', '1060');
await set('#t-note', 'Cable, then the clinic, the long way');
await settle(1200);
await tap('Save the trip');
await settle(2500);
const changed = await page();
check(
	(await evaluate('location.pathname')) === saved &&
		changed.includes('$15.84') &&
		changed.includes('$14.26') &&
		changed.includes('60.0 mi') &&
		changed.includes('the long way'),
	'the change is saved, and its legs worked out again'
);

// ------------------------------------- its service retired since it was billed
// A trip in the van bills its 20 miles as Van mileage, $19.00. The van is put
// back on Mileage and Van mileage retired: changing the trip keeps Van mileage,
// says so, and saves it so, not as Mileage's $13.20. The demo is put back after.
/** A call to the API from the page, as its own forms make one. */
const api = (
	/** @type {string} */ method,
	/** @type {string} */ path,
	/** @type {unknown} */ payload = null
) =>
	/** @type {Promise<{ status: number; body: any }>} */ (
		run(
			async (/** @type {string} */ m, /** @type {string} */ p, /** @type {unknown} */ b) => {
				const r = await fetch(p, {
					method: m,
					headers: { 'content-type': 'application/json' },
					body: b === null ? undefined : JSON.stringify(b)
				});
				return { status: r.status, body: await r.json().catch(() => null) };
			},
			method,
			path,
			payload
		)
	);
const VAN = '019a0001-0000-7000-8000-000000000004';
const VAN_MILEAGE = '019a0011-0000-7000-8000-000000000001';
const inVanTrip = await api('POST', '/api/trips', {
	client_uuid: crypto.randomUUID(),
	travelled_on: new Date().toISOString().slice(0, 10),
	driven_by: 'c41b2fab-5b71-4954-bb86-1bc803daf7ee',
	vehicle_id: VAN,
	stops: [
		{
			address: 'trips-check yard',
			clients: [{ entity_id: 'adaf8510-48a7-4ce1-a78f-6f7eab7ea29e', asked_there: false }]
		}
	],
	drives: [{ miles: '10.0' }, { miles: '10.0' }]
});
const putBack = [
	await api('PATCH', `/api/vehicles/${VAN}`, { fields: { mile_service_id: '' } }),
	await api('PATCH', `/api/services/${VAN_MILEAGE}`, { fields: { active: 'false' } })
];
check(
	inVanTrip.status === 201 && putBack.every((r) => r.status === 200),
	`a trip is driven in the van, then the van put on Mileage and Van mileage retired (${inVanTrip.status}, ${putBack.map((r) => r.status).join(', ')})`
);
await go(`/trips/${inVanTrip.body?.id}/change`);
await settle(1500);
const retiredBills = await billsAs();
const keeping = await page();
check(
	retiredBills === 'Van mileage (retired)' &&
		keeping.includes('Retired since: this trip keeps it.') &&
		keeping.includes('$19.00'),
	`changing it, its miles still bill as Van mileage, retired, at $0.95: $19.00 (${retiredBills})`
);
await tap('Save the trip');
await settle(2500);
check(
	(await evaluate('location.pathname')) === `/trips/${inVanTrip.body?.id}` &&
		(await page()).includes('$19.00'),
	'and the change is saved so'
);
const restored = [
	await api('DELETE', `/api/trips/${inVanTrip.body?.id}`),
	await api('PATCH', `/api/services/${VAN_MILEAGE}`, { fields: { active: 'true' } }),
	await api('PATCH', `/api/vehicles/${VAN}`, { fields: { mile_service_id: VAN_MILEAGE } })
];
check(
	restored.every((r) => r.status === 200),
	`the trip is taken back, and the van and Van mileage put back as they were (${restored.map((r) => r.status).join(', ')})`
);

// -------------------------------------------- one building, two clients
await go('/trips/new');
await addStop('Harbor Light Dental', 'Main Street office', 'Pinecrest Insurance');
await settle(1200);
const shared = await page();
check(
	shared.includes('101 Maple St, Auburn') &&
		/Harbor Light Dental and Pinecrest Insurance\s+Base → 101 Maple St, Auburn, split between them/.test(
			shared
		) &&
		(await milesTyped()).join(' ') === '32.0 32.0' &&
		shared.includes("half the site's round trip"),
	"two clients at one address are one stop, the drive is half the site's round trip each way, and it is split between them"
);
await pick('Pinecrest asked once there');
await settle(1200);
const once = await page();
check(
	/Harbor Light Dental\s+Base → 101 Maple St, Auburn, out and back for one client/.test(once),
	'a client who asked once the driver was there pays for none of it'
);
await tap('Save the trip');
await settle(2500);
const second = await page();
check(
	second.includes('101 Maple St, Auburn') &&
		second.includes('Pinecrest Insurance · Suite 210 · asked once there'),
	'the stop is kept with both, and who asked once there'
);
await tap('Remove this trip');
await settle(500);
check(
	/^\/trips\/[0-9a-f-]{36}$/.test(/** @type {string} */ (await evaluate('location.pathname'))) &&
		(await page()).includes('This cannot be undone'),
	'removing a trip asks first, and removes nothing yet'
);
await tap('Remove it for good');
await settle(2000);
check((await evaluate('location.pathname')) === '/trips', 'a trip recorded wrongly is taken back');

// ------------------------------- driven, each time tapped as it happens
// Kept on the phone as it goes (#lib/trip/driving): Today says so, a reload
// keeps it, and getting back opens it as a trip to check over and save.
await go('/trips');
check(/Not driving/.test(await page()), 'Trips says nothing is being driven');
await go('/trips/driving');
await run(() =>
	/** @type {HTMLInputElement | undefined} */ (
		[...document.querySelectorAll('input[name="d-riders"]')].find(
			(i) => i.closest('label')?.textContent?.trim() === 'Sam Ortega'
		)
	)?.click()
);
await tap('Add a stop');
await settle(300);
await choose('#s-client', 'Valley Oak Veterinary');
await settle(200);
await choose('#s-site', 'Clinic');
await settle(200);
await tap('Add the stop');
await settle(400);
check(
	(await page()).includes('Valley Oak Veterinary · Clinic'),
	'a stop is named before it leaves'
);
await tap('Leave now');
await settle(1500);
const leaving = await page();
check(
	leaving.includes('On the way to Valley Oak Veterinary · Clinic') &&
		/Left \d/.test(leaving) &&
		(await tap('Got there')) === true,
	'it leaves now, on the way to its first stop, and the next tap is getting there'
);
await settle(1500);
await go('/');
check(
	/Driving\s+At Valley Oak Veterinary · Clinic/.test(await page()),
	'Today says it is being driven, and where it is'
);
await go('/trips/driving');
check(
	(await page()).includes('At Valley Oak Veterinary · Clinic') && (await tap('Leaving')) === true,
	'a reload keeps it, and the next tap is leaving'
);
await settle(1500);
await tap('Got back');
await settle(2500);
const tapped = /** @type {string[]} */ (
	await evaluate(`[...document.querySelectorAll('input[type="time"]')].map((f) => f.value)`)
);
check(
	(await evaluate('location.pathname')) === '/trips/new' &&
		(await page()).includes('Check the trip') &&
		tapped.length === 4 &&
		tapped.every((t) => /^\d\d:\d\d(:\d\d)?$/.test(t)),
	`getting back opens it as a trip, each time as it was tapped (${tapped.join(' ')})`
);
await tap('Save the trip');
await settle(2500);
const drivenAt = /** @type {string} */ (await evaluate('location.pathname'));
const drove = await page();
check(
	/^\/trips\/[0-9a-f-]{36}$/.test(drivenAt) &&
		drove.includes('Clinic') &&
		/Got there \d/.test(drove) &&
		/Got back \d/.test(drove) &&
		drove.includes('With Sam Ortega') &&
		drove.includes('Sam Ortega, for riding along'),
	`saved, it is a trip with its times, and Sam rode along (${drivenAt})`
);
await go('/trips');
check(/Not driving/.test(await page()), 'and the phone lets the trip being driven go');
// One set going by mistake is finished, saved, and removed, as a timer's entry is.
await go(drivenAt);
await tap('Remove this trip');
await settle(500);
await tap('Remove it for good');
await settle(2000);
check((await evaluate('location.pathname')) === '/trips', 'the trip driven is taken back');

check(
	uncaught.length === 0,
	`nothing is left uncaught${uncaught.length ? `: ${[...new Set(uncaught)].join(' | ')}` : ''}`
);

ws.close();
if (failures.length) {
	for (const f of failures) console.error(`  ✗ ${line(f)}`);
	process.exit(1);
}
console.log('\nA trip is recorded: its stops, its legs to whoever caused them, and what it pays.');
