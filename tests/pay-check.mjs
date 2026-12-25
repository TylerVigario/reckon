#!/usr/bin/env node
/**
 * Proves pay is recorded when it is paid: a person's owed work, ticked, recorded
 * as a payment with the figure and the rule each came to; the pay report saying
 * they are owed nothing; the trip the payment covered staying as it was paid;
 * and a correction to the payment going on the next one. And that pay is
 * separated by what it is (0027): each role says what it is paid as, the pay
 * report groups people by it, and a payment keeps wages apart from what it paid
 * back for the vehicle. And that last month by job counts every piece of work a
 * rule pays, the business's own among it, and says the month's pay is not known
 * once a piece of it is, rather than counting it as nothing: because no rule
 * pays it, or because a trip names no vehicle, which the trip can put right.
 *
 *   node tests/pay-check.mjs <base-url> <email>
 *
 * Pays Sam on the demo: everything Sam is owed, the trip in the Corolla among
 * it, and the ride beside Avery to Woodland. Runs after offline-check, which
 * changes that trip with no signal. Enters internal work for Jordan last month,
 * which no rule pays a contractor for; and, before it, a trip with no vehicle,
 * which it then names and removes. On a first, last month also holds what
 * the checks before it entered the day before, some of which no rule pays.
 *
 * Uses the browser on 9222, as console-check does.
 */
import { signIn } from './passkeys.mjs';
const [, , base, email] = process.argv;
if (!base || !email) {
	console.error('usage: node tests/pay-check.mjs <base-url> <email>');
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

const tap = (/** @type {string} */ label) =>
	run((/** @type {string} */ text) => {
		const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === text);
		b?.click();
		return !!b;
	}, label);
const page = async () =>
	/** @type {string} */ (await evaluate(`document.querySelector('main')?.innerText ?? ''`));
/** A link whose own text holds `text`: its href. */
const linkTo = (/** @type {string} */ text) =>
	run((/** @type {string} */ want) => {
		const a = [...document.querySelectorAll('a.rec.link, a.box-row')].find((x) =>
			x.textContent?.includes(want)
		);
		return a ? a.getAttribute('href') : null;
	}, text);
const set = (/** @type {string} */ selector, /** @type {string} */ value) =>
	run(
		(/** @type {string} */ sel, /** @type {string} */ v) => {
			const f = /** @type {HTMLInputElement} */ (document.querySelector(sel));
			f.value = v;
			f.dispatchEvent(new Event('input', { bubbles: true }));
		},
		selector,
		value
	);

await go('/team/roles');
const paysAs = /** @type {string[]} */ (
	await run(() =>
		[...document.querySelectorAll('tbody tr')].map((tr) =>
			[...tr.querySelectorAll('td')]
				.slice(0, 2)
				.map((td) => td.textContent?.trim().toLowerCase() ?? '')
				.join(' — ')
		)
	)
);
check(
	['partner — guaranteed payments', 'employee — wages', 'contractor — fees'].every((x) =>
		paysAs.includes(x)
	),
	`each role says what it is paid as (${paysAs.join(', ')})`
);

// Last month by job: every piece of work a rule pays, the business's own among
// it, and pay nobody can say read as not known, never as nothing.
/** The month's rows and its total, each as it reads: its name, its text, its labels, paid and kept, and where it links. */
const byJob = async () => {
	await go('/reports/pay?by=job');
	return /** @type {{ month: string, rows: { n: string, text: string, labels: string[], v: string, kept: string, href: string }[] }} */ (
		await run(() => {
			const box = document.querySelector('section[aria-labelledby="month-h"]');
			const read = (/** @type {Element} */ r) => ({
				n: r.querySelector('.n')?.textContent?.trim() ?? '',
				text: r.textContent?.replace(/\s+/g, ' ') ?? '',
				labels: [...r.querySelectorAll('.labs > *')].map((l) => l.textContent?.trim() ?? ''),
				v: r.querySelector('.fig .v')?.textContent?.trim() ?? '',
				kept: r.querySelector('.fig .sub')?.textContent?.trim() ?? '',
				href: r.querySelector('a')?.getAttribute('href') ?? ''
			});
			return {
				month: box?.querySelector('#month-h')?.textContent?.trim() ?? '',
				rows: [...(box?.querySelectorAll('.box-row.line') ?? [])].map(read)
			};
		})
	);
};
/** A figure as it reads, "-$20.00", in cents. */
const cents = (/** @type {string} */ s) => Math.round(Number(s.replace(/[^0-9.-]/g, '')) * 100);
/**
 * The month's work that no rule pays.
 * @template {{ text: string }} Row
 * @param {Row[]} work
 */
const unpaid = (work) => work.filter((r) => r.text.includes('No rule pays it'));
/**
 * The month's trips that name no vehicle.
 * @template {{ labels: string[] }} Row
 * @param {Row[]} work
 */
const unnamed = (work) => work.filter((r) => r.labels.includes('No vehicle'));
/**
 * Whether the month's pay due reads as its work does: what it paid, added up;
 * or, where no rule pays some of it or a trip names no vehicle, not known,
 * saying how many of each.
 */
const dueReads = (
	/** @type {{ text: string, v: string, kept: string }} */ due,
	/** @type {{ text: string, labels: string[], v: string }[]} */ work
) => {
	const n = unpaid(work).length;
	const m = unnamed(work).length;
	const why = [
		n ? `No rule pays ${n} of these` : null,
		m ? `${m} of these ${m === 1 ? 'names' : 'name'} no vehicle` : null
	].filter((x) => x !== null);
	return why.length === 0
		? cents(due.v) === work.reduce((sum, r) => sum + cents(r.v), 0)
		: due.v === '—' &&
				due.kept === 'kept —' &&
				due.text.includes(`${why[0]}, so it is not known yet`) &&
				why.every((x) => due.text.includes(x));
};
{
	const { month, rows } = await byJob();
	const total = rows.find((r) => r.n === 'Pay due');
	const work = rows.filter((r) => r !== total);
	const own = work.filter((r) => r.n.startsWith('Internal ·'));
	check(
		own.length > 0 &&
			own.every((r) => r.text.includes('Not billable') && cents(r.kept) === -cents(r.v)),
		`${month} by job counts the business's own work, not billable, kept at minus what it paid (${own.map((r) => `${r.n} ${r.v} ${r.kept}`).join('; ')})`
	);
	// On a first, the day before is the month's last, and what the checks before
	// this one enter on it is here too: offline-check's hour under the service it
	// adds with no signal, which no rule pays, among it. Nothing else in the
	// month may go unpaid.
	const [name, year] = month.split(' ');
	const lastDay = new Date(
		Date.UTC(Number(year), new Date(`${name} 1, ${year} 12:00 UTC`).getUTCMonth() + 1, 0)
	).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
	const before = unpaid(work);
	check(
		before.every((r) => r.n.endsWith(` · ${lastDay}`)),
		`a rule pays all of it but what the checks before this one entered on ${lastDay} (${before.map((r) => r.n).join('; ') || 'nothing unpaid'})`
	);
	check(
		!!total && dueReads(total, work),
		`its pay due is what its jobs and trips paid, added up, or not known where no rule pays some (${total?.text})`
	);

	// A trip for a client that does not say what it was driven in: its miles pay
	// back whoever owns the vehicle, so nobody can say what until it is named.
	const inMonth = new Date(`${name} 15, ${year} 12:00 UTC`).toISOString().slice(0, 10);
	const api = (
		/** @type {string} */ method,
		/** @type {string} */ path,
		/** @type {Record<string, unknown> | undefined} */ payload = undefined
	) =>
		/** @type {Promise<{ status: number, id: string | null }>} */ (
			run(
				async (
					/** @type {string} */ m,
					/** @type {string} */ to,
					/** @type {Record<string, unknown> | undefined} */ body
				) => {
					const r = await fetch(to, {
						method: m,
						headers: { 'content-type': 'application/json' },
						body: body ? JSON.stringify(body) : undefined
					});
					const answer = await r.json().catch(() => null);
					return { status: r.status, id: answer?.id ?? null };
				},
				method,
				path,
				payload
			)
		);
	const AVERY = 'c41b2fab-5b71-4954-bb86-1bc803daf7ee';
	const COROLLA = '019a0001-0000-7000-8000-000000000003';
	const drove = (/** @type {string | null} */ vehicle) => ({
		client_uuid: crypto.randomUUID(),
		travelled_on: inMonth,
		driven_by: AVERY,
		vehicle_id: vehicle,
		stops: [
			{
				address: 'pay-check yard',
				clients: [{ entity_id: 'adaf8510-48a7-4ce1-a78f-6f7eab7ea29e', asked_there: false }]
			}
		],
		drives: [{ miles: '10.4' }, { miles: '10.4' }]
	});
	const trip = await api('POST', '/api/trips', drove(null));
	const read = async () => {
		const { rows } = await byJob();
		const due = rows.find((r) => r.n === 'Pay due');
		return { due, work: rows.filter((r) => r !== due) };
	};
	const without = await read();
	const its = without.work.find((r) => r.href.endsWith(`/trips/${trip.id}`));
	check(
		trip.status === 201 &&
			!!its &&
			its.labels.join() === 'No vehicle' &&
			its.v === '—' &&
			its.text.includes('Name its vehicle on the trip'),
		`a trip that names no vehicle says so, and links to the trip that can (${trip.status}: ${its?.text})`
	);
	check(
		!!without.due &&
			unpaid(without.work).length === before.length &&
			unnamed(without.work).length === unnamed(work).length + 1 &&
			dueReads(without.due, without.work),
		`and the month's pay due is not known for that, not for want of a rule (${without.due?.text})`
	);
	await go(`/trips/${trip.id}`);
	const tripReads = await page();
	check(
		tripReads.includes('Its miles pay back whoever owns it, once it is named'),
		'the trip says whom its miles pay back, once its vehicle is named'
	);
	const named = await api('PUT', `/api/trips/${trip.id}`, drove(COROLLA));
	const withIt = await read();
	const theirs = withIt.work.find((r) => r.text.includes('20.8 mi'));
	check(
		named.status === 200 &&
			!!theirs &&
			!theirs.labels.length &&
			cents(theirs.v) > 0 &&
			unnamed(withIt.work).length === unnamed(work).length &&
			!!withIt.due &&
			dueReads(withIt.due, withIt.work),
		`naming the vehicle is what makes it known (${named.status}: ${theirs?.text}; ${withIt.due?.text})`
	);
	const gone = await api('DELETE', `/api/trips/${trip.id}`);
	check(gone.status === 200, `the trip is removed again (${gone.status})`);

	// Jordan, a contractor, paid for field work alone, on the business's own.
	const jordan = (await go('/reports/pay'), await linkTo('Jordan Pike'))?.split('/').pop();
	await go('/timesheet/manual');
	const internal = await run(
		() =>
			[...document.querySelectorAll('#m-service option')]
				.find((o) => o.textContent?.trim() === 'Internal projects')
				?.getAttribute('value') ?? null
	);
	const status = await run(
		async (/** @type {Record<string, unknown>} */ body) =>
			(
				await fetch('/api/time', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body)
				})
			).status,
		{
			client_uuid: crypto.randomUUID(),
			worked_on: inMonth,
			minutes: 30,
			crew: 'one',
			worked_by: jordan,
			billable: false,
			entity_id: null,
			service_id: internal,
			note: 'Entered by pay-check: no rule pays Jordan for it'
		}
	);
	const after = await byJob();
	const jordans = after.rows.find(
		(r) => r.n.startsWith('Internal ·') && r.text.includes('Jordan Pike')
	);
	const due = after.rows.find((r) => r.n === 'Pay due');
	const afterWork = after.rows.filter((r) => r !== due);
	check(
		status === 200 && !!jordans && jordans.text.includes('No rule pays it') && jordans.v === '—',
		`work no rule pays is listed as that, at no figure (${status}: ${jordans?.text})`
	);
	check(
		!!due &&
			due.v === '—' &&
			unpaid(afterWork).length === before.length + 1 &&
			dueReads(due, afterWork),
		`and the month's pay due is not known, saying why, rather than counted as nothing (${due?.text})`
	);
}

await go('/reports/pay');
const sams = await linkTo('Sam Ortega');
check(!!sams, 'the pay report lists Sam among who is owed');
check(
	/partners\s*·?\s*guaranteed payments/i.test(await page()) &&
		/employees\s*·?\s*wages/i.test(await page()),
	'the pay report groups people by what their pay is'
);
await go(sams ?? '/reports/pay');
const owedPage = await page();
/** The payment's total, and what it says it is made of. */
const totalRow = () =>
	run(() => {
		const box = document.querySelector('section[aria-labelledby="pay-h"]');
		return {
			v: box?.querySelector('.v')?.textContent?.trim() ?? '',
			s: box?.querySelector('.sub')?.textContent?.trim() ?? ''
		};
	});
/** The dialog's own action: the button that records, not the one that opens it. */
const confirm = () =>
	run(() => {
		const b = /** @type {HTMLButtonElement | null} */ (
			document.querySelector('dialog[open] [data-go]')
		);
		b?.click();
		return !!b;
	});
const { v: thisPayment, s: madeOf } = await totalRow();
check(
	owedPage.includes('Trip in the Corolla') && thisPayment !== '' && thisPayment !== '$0.00',
	`what Sam is owed is ticked, the Corolla's trip among it (${thisPayment})`
);
// Sam rode beside Avery to Woodland a week ago: its 67 minutes pay Sam too, by
// Sam's own rule, as wages.
check(
	/Drive time · 1\.12 hr · riding, 2 in the vehicle · \$24\.00 an hour/.test(owedPage),
	"and Sam's ride in Avery's Tacoma, by Sam's own rule for the drive"
);
check(
	/(^|\n)wages(\n|$)/i.test(owedPage) &&
		/for the vehicle/i.test(owedPage) &&
		/wages · .* reimbursed$/.test(madeOf),
	`Sam's wages and the vehicle's reimbursement are apart, each with its own total (${madeOf})`
);
await tap('Record payment');
await settle(500);
await set('#p-note', 'Paid by pay-check');
const asking = /** @type {string} */ (
	await evaluate(`document.querySelector('dialog[open]')?.innerText ?? ''`)
);
check(
	/^\/reports\/pay\/[0-9a-f-]{36}$/.test(
		/** @type {string} */ (await evaluate('location.pathname'))
	) &&
		asking.includes('Pay Sam Ortega') &&
		asking.includes(thisPayment) &&
		asking.includes('A payment stands once recorded'),
	'recording asks first, saying what it pays and that it stands, and records nothing yet'
);
await confirm();
await settle(2500);
const paidPath = /** @type {string} */ (await evaluate('location.pathname'));
const paid = await page();
check(
	/^\/reports\/pay\/payments\/[0-9a-f-]{36}$/.test(paidPath) &&
		paid.includes('Paid Sam Ortega') &&
		paid.includes(thisPayment) &&
		paid.includes('as an Employee') &&
		paid.includes('Paid by pay-check'),
	`the payment is recorded, each item with its figure and rule (${paidPath})`
);
check(
	/(^|\n)wages\n/i.test(paid) && /(^|\n)reimbursed\n/i.test(paid),
	'the payment keeps its wages apart from what it paid back for the vehicle'
);

await go('/reports/pay');
const samRow = /** @type {string} */ (
	await run(
		() =>
			[...document.querySelectorAll('a.box-row')]
				.find((x) => x.textContent?.includes('Sam Ortega'))
				?.textContent?.replace(/\s+/g, ' ') ?? ''
	)
);
check(
	samRow.includes('Last paid') && samRow.includes(thisPayment) && samRow.includes('$0.00'),
	`the pay report says Sam is owed nothing now, and when Sam was last paid (${samRow})`
);

await go('/trips');
const corolla = await linkTo('Corolla');
if (corolla) {
	await go(corolla);
	const trip = await page();
	check(
		trip.includes('It is in a payment, so it stays as it was paid') &&
			!trip.includes('Change vehicle'),
		'the trip the payment covered stays as it was paid, its vehicle with it'
	);
} else failures.push('could not find the Corolla trip on /trips');

// A trip whose drive time is paid, and that names no vehicle: nothing else
// about it changes, and its vehicle is named on its page. An errand for nobody,
// in the business's own van, so nobody is owed for its miles.
{
	const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
	const post = (/** @type {string} */ path, /** @type {Record<string, unknown>} */ payload) =>
		/** @type {Promise<{ status: number, id: string | null }>} */ (
			run(
				async (/** @type {string} */ to, /** @type {Record<string, unknown>} */ body) => {
					const r = await fetch(to, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(body)
					});
					return { status: r.status, id: (await r.json().catch(() => null))?.id ?? null };
				},
				path,
				payload
			)
		);
	const AVERY = 'c41b2fab-5b71-4954-bb86-1bc803daf7ee';
	const errand = await post('/api/trips', {
		client_uuid: crypto.randomUUID(),
		travelled_on: day,
		driven_by: AVERY,
		vehicle_id: null,
		zone: 'America/Los_Angeles',
		departed_at: `${day}T17:00:00Z`,
		arrived_at: `${day}T18:00:00Z`,
		stops: [
			{
				address: 'pay-check errand',
				clients: [],
				arrived_at: `${day}T17:20:00Z`,
				departed_at: `${day}T17:40:00Z`
			}
		],
		drives: [{ miles: '8' }, { miles: '8' }]
	});
	const paid = await post('/api/pay', {
		client_uuid: crypto.randomUUID(),
		user_id: AVERY,
		paid_on: day,
		how: 'Cash',
		entries: [],
		trips: [],
		drives: [errand.id],
		correction: null
	});
	await go(`/trips/${errand.id}`);
	const before = await page();
	await tap('Name vehicle');
	await settle(500);
	const focused = await run(() => document.activeElement?.id ?? '');
	await run(() => {
		const f = /** @type {HTMLSelectElement} */ (document.querySelector('#t-vehicle'));
		f.value = [...f.options].find((o) => o.textContent?.includes('Transit van'))?.value ?? '';
		f.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await confirm();
	await settle(1500);
	const after = await page();
	check(
		errand.status === 201 &&
			paid.status === 201 &&
			before.includes('Its vehicle can change until its miles are paid') &&
			focused === 't-vehicle' &&
			after.includes('Transit van') &&
			after.includes("The business's") &&
			after.includes('Change vehicle') &&
			!(await run(() => !!document.querySelector('dialog[open]'))),
		`a trip already paid for its time names its vehicle on its page (${errand.status}, ${paid.status}, ${focused})`
	);
}

// A correction to it goes on the next payment.
await go(sams ?? '/reports/pay');
check((await page()).includes('Nothing owed'), 'Sam is owed nothing');
await tap('Record payment');
await settle(500);
await run(() => {
	const box = /** @type {HTMLInputElement | null} */ (
		[...document.querySelectorAll('dialog[open] label.rad')]
			.find((l) => l.textContent?.includes('With a correction'))
			?.querySelector('input') ?? null
	);
	box?.click();
	return !!box;
});
await settle(300);
await set('#c-amount', '1.00');
await set('#c-why', 'Paid a dollar short');
await settle(300);
await confirm();
await settle(2500);
const fixed = await page();
check(
	fixed.includes('A correction to') &&
		fixed.includes('Paid a dollar short') &&
		fixed.includes('$1.00') &&
		/(^|\n)wages\n/i.test(fixed),
	'a correction is recorded on a payment of its own, saying which it corrects, and which part'
);

check(
	uncaught.length === 0,
	`nothing is left uncaught${uncaught.length ? `: ${[...new Set(uncaught)].join(' | ')}` : ''}`
);

ws.close();
if (failures.length) {
	for (const f of failures) console.error(`  ✗ ${line(f)}`);
	process.exit(1);
}
console.log('\nPay is recorded when it is paid, and stands.');
