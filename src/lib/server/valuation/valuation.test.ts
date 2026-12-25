/**
 * The arithmetic, proved. These are the cases the guard suite proved in SQL
 * before the calculations moved here, with the same figures, so the move
 * changed where they run and nothing about what they say.
 */
import { describe, expect, it } from 'vitest';
import { Decimal, Ratio } from '#lib/decimal.ts';
import {
	billedAmount,
	billedLine,
	jobRate,
	priceOn,
	type Price,
	type ServiceTerms
} from './pricing.ts';
import { coveredPay, ruleOn, timePay, vehiclePay, type PayRule } from './pay.ts';
import {
	agreementFor,
	carriedInto,
	coverage,
	worth,
	type Agreement,
	type Context,
	type Entry,
	type Person
} from './entries.ts';
import { invoiceTax, type InvoiceTax, type TaxLine } from './tax.ts';
import { TAX_ROUNDING, type TaxRounding } from '../tax-rules.ts';
import { hoursOf, legTimePay, legVehiclePay, legWorth, materialWorth } from './misc.ts';

const AVERY = { id: 'u-avery', roleId: 'r-partner', active: true };
const SAM = { id: 'u-sam', roleId: 'r-partner', active: true };
const VISITOR = { id: 'u-visitor', roleId: null, active: true };
const PEOPLE: Person[] = [AVERY, SAM, VISITOR];

const ALDER = 'e-alder';
const BLUEGILL = 'e-bluegill';

const hourly = (id: string, over: Partial<ServiceTerms> = {}): ServiceTerms => ({
	id,
	unit: 'hour',
	billToNearestSeconds: 60,
	minimumCharge: null,
	...over
});

const price = (
	serviceId: string,
	rate: string,
	additionalRate = '0',
	effectiveFrom = '2026-01-01',
	entityId: string | null = null
): Price => ({
	serviceId,
	entityId,
	rate,
	additionalRate,
	effectiveFrom
});

const rule = (over: Partial<PayRule> & Pick<PayRule, 'serviceId' | 'method'>): PayRule => ({
	roleId: null,
	userId: null,
	entityId: null,
	paysFor: 'time',
	amount: null,
	effectiveFrom: '2026-01-01',
	...over
});

/** A figure exactly as the valuation returns it: to the cent, written as it is held. */
const money = (d: Decimal | null) => (d === null ? null : d.toString());

/** Dollars. Yen and dinars have their own cases at the end. */
const CENTS = 2;

describe('a price counts heads', () => {
	const p = price('field', '95.00', '45.00', '2026-08-03');
	it('is the first person and each one after', () => {
		expect(money(jobRate(p, 1))).toBe('95.00');
		expect(money(jobRate(p, 2))).toBe('140.00');
		expect(money(jobRate(p, 3))).toBe('185.00');
	});

	it("takes the client's own price, then the newest that has started", () => {
		const prices = [
			price('field', '65.00', '0', '2024-01-01'),
			price('field', '95.00', '45.00', '2026-06-15'),
			price('field', '80.00', '0', '2026-01-01', ALDER)
		];
		expect(priceOn(prices, 'field', BLUEGILL, '2026-07-01')?.rate).toBe('95.00');
		expect(priceOn(prices, 'field', BLUEGILL, '2025-07-01')?.rate).toBe('65.00');
		expect(priceOn(prices, 'field', ALDER, '2026-07-01')?.rate).toBe('80.00');
		expect(priceOn(prices, 'field', BLUEGILL, '2023-01-01')).toBeNull();
	});
});

describe('an entry bills to the increment, and never below the minimum', () => {
	const rate = Decimal.from('95.00');
	it('rounds 22 min 40 s to the nearest minute: 23 min, 0.3833 hr, $36.41', () => {
		expect(money(billedAmount(hourly('field'), rate, Ratio.of(1360).div(3600), CENTS))).toBe(
			'36.41'
		);
	});
	it('floors the same visit at a $50.00 minimum', () => {
		const s = hourly('field', { minimumCharge: '50.00' });
		expect(money(billedAmount(s, rate, Ratio.of(1360).div(3600), CENTS))).toBe('50.00');
	});
	it('bills exact time when there is no increment', () => {
		const s = hourly('field', { billToNearestSeconds: null });
		expect(money(billedAmount(s, rate, Ratio.of(1360).div(3600), CENTS))).toBe('35.89');
	});
	it('bills a service charged each one unit, however long the entry ran', () => {
		const survey: ServiceTerms = {
			id: 'survey',
			unit: 'each',
			billToNearestSeconds: null,
			minimumCharge: null
		};
		expect(money(billedAmount(survey, Decimal.from('180.00'), Ratio.of(1), CENTS))).toBe('180.00');
	});
	it('bills nothing without a price', () => {
		expect(billedAmount(hourly('field'), null, Ratio.of(1), CENTS)).toBeNull();
	});
});

describe('a line drawn from work multiplies out to what it bills', () => {
	const rate = Decimal.from('95.00');
	const line = (s: ServiceTerms, q: Ratio) =>
		billedLine(s, rate, q, billedAmount(s, rate, q, CENTS)!, CENTS);
	it('says 23 min as 0.3833 hr, which at $95.00 is $36.41', () => {
		expect(line(hourly('field'), Ratio.of(1360).div(3600))).toEqual({
			qty: '0.3833',
			unitPrice: '95.00',
			amount: '36.41',
			minimum: false
		});
	});
	it('says where its minimum charge is what it bills', () => {
		expect(line(hourly('field', { minimumCharge: '50.00' }), Ratio.of(1360).div(3600))).toEqual({
			qty: '0.3833',
			unitPrice: '95.00',
			amount: '50.00',
			minimum: true
		});
	});
	it('keeps miles to the hundredth', () => {
		const miles: ServiceTerms = {
			id: 'm',
			unit: 'mile',
			billToNearestSeconds: null,
			minimumCharge: null
		};
		expect(line(miles, Ratio.of('12.35'))).toEqual({
			qty: '12.35',
			unitPrice: '95.00',
			amount: '1173.25',
			minimum: false
		});
	});
});

describe("a pay rule: the client's, then the person's, then the role's, then the latest to start", () => {
	const rules: PayRule[] = [
		rule({
			serviceId: 'standby',
			roleId: 'r-partner',
			method: 'per_hour',
			amount: '28',
			effectiveFrom: '2026-09-01'
		}),
		rule({
			serviceId: 'standby',
			roleId: 'r-partner',
			method: 'per_hour',
			amount: '33',
			effectiveFrom: '2026-10-01'
		}),
		rule({
			serviceId: 'standby',
			roleId: 'r-partner',
			method: 'per_hour',
			amount: '99',
			effectiveFrom: '2027-01-01'
		}),
		rule({
			serviceId: 'standby',
			userId: SAM.id,
			method: 'per_hour',
			amount: '40',
			effectiveFrom: '2026-09-01'
		}),
		rule({
			serviceId: 'standby',
			roleId: 'r-partner',
			entityId: ALDER,
			method: 'per_hour',
			amount: '20',
			effectiveFrom: '2026-09-01'
		})
	];
	const amount = (who: typeof AVERY, entityId: string, day: string) =>
		ruleOn(rules, 'standby', who, entityId, 'time', day)?.amount;

	it("a client's own rule beats even a person's own", () => {
		expect(amount(SAM, ALDER, '2026-10-15')).toBe('20');
	});
	it("a person's own rule beats their role's newer one", () => {
		expect(amount(SAM, BLUEGILL, '2026-10-15')).toBe('40');
	});
	it('the newest that has started, and not one that has not', () => {
		expect(amount(AVERY, BLUEGILL, '2026-09-15')).toBe('28');
		expect(amount(AVERY, BLUEGILL, '2026-10-15')).toBe('33');
		expect(amount(AVERY, BLUEGILL, '2026-12-31')).toBe('33');
	});
	it('reaches nobody who holds no role and has no rule', () => {
		expect(ruleOn(rules, 'standby', VISITOR, BLUEGILL, 'time', '2026-10-15')).toBeNull();
	});
});

describe('time pays by the second, by the line, by the entry, or not', () => {
	const rules: PayRule[] = [
		rule({
			serviceId: 'callout',
			userId: AVERY.id,
			method: 'per_hour',
			amount: '45',
			effectiveFrom: '2026-10-01'
		}),
		rule({
			serviceId: 'callout',
			userId: SAM.id,
			method: 'percent',
			amount: '100',
			effectiveFrom: '2026-10-01'
		}),
		rule({
			serviceId: 'callout',
			roleId: 'r-partner',
			entityId: BLUEGILL,
			method: 'fixed',
			amount: '15',
			effectiveFrom: '2026-10-01'
		}),
		rule({
			serviceId: 'callout',
			userId: SAM.id,
			entityId: BLUEGILL,
			method: 'nothing',
			effectiveFrom: '2026-10-01'
		})
	];
	const pay = (who: typeof AVERY, entityId: string, line: string) =>
		money(
			timePay(
				ruleOn(rules, 'callout', who, entityId, 'time', '2026-10-15'),
				1360,
				Decimal.from(line),
				CENTS
			)
		);

	it('per hour: 1,360 s at $45.00 is $17.00, as worked', () =>
		expect(pay(AVERY, ALDER, '36.42')).toBe('17.00'));
	it('percent: 100% of a $28.80 line', () => expect(pay(SAM, ALDER, '28.80')).toBe('28.80'));
	it('fixed: $15.00 for the entry', () => expect(pay(AVERY, BLUEGILL, '36.42')).toBe('15.00'));
	it('nothing: $0.00, because a rule says so', () =>
		expect(pay(SAM, BLUEGILL, '36.42')).toBe('0.00'));
	it('no rule: null, not a zero', () => {
		expect(
			timePay(ruleOn(rules, 'callout', VISITOR, BLUEGILL, 'time', '2026-10-15'), 3600, null, CENTS)
		).toBeNull();
	});
});

describe('covered time pays a share of the retainer', () => {
	const pct = (amount: string) =>
		rule({ serviceId: 'helpdesk', paysFor: 'covered_time', method: 'percent', amount });
	it('15% of a $210 month is $31.50', () => {
		expect(money(coveredPay(pct('15'), Ratio.of('210.00'), CENTS))).toBe('31.50');
	});
	it('a share of a charge not yet made is unknown', () => {
		expect(coveredPay(pct('15'), null, CENTS)).toBeNull();
	});
	it('0%, or nothing, is known without a charge', () => {
		expect(money(coveredPay(pct('0'), null, CENTS))).toBe('0.00');
		expect(
			money(
				coveredPay(
					rule({ serviceId: 'helpdesk', paysFor: 'covered_time', method: 'nothing' }),
					null,
					CENTS
				)
			)
		).toBe('0.00');
	});
});

// ------------------------------------------------------------ retainers --

let n = 0;
const entry = (
	over: Partial<Entry> & Pick<Entry, 'entityId' | 'serviceId' | 'workedOn' | 'seconds'>
): Entry => ({
	id: `t-${String(++n).padStart(3, '0')}`,
	siteId: null,
	billable: true,
	crew: 'one',
	workedBy: AVERY.id,
	crewIds: [],
	createdAt: new Date(`2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`),
	...over
});

describe('a retainer pays a share of itself, split by the hours each spent', () => {
	const RETAINED = 'e-retained';
	const CAPPED = 'e-capped';
	const KINGFISHER = 'e-kingfisher';
	const agreements: Agreement[] = [
		{
			id: 'a-retained',
			entityId: RETAINED,
			siteId: null,
			startsOn: '2026-10-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'retained',
					unit: 'hour',
					allotment: 'unlimited',
					included: null,
					overage: null,
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: [
				{
					id: 'p-retained-oct',
					periodStart: '2026-10-01',
					periodEnd: '2026-10-31',
					amount: '250.00',
					given: false
				}
			]
		},
		{
			id: 'a-capped',
			entityId: CAPPED,
			siteId: null,
			startsOn: '2026-10-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'retained',
					unit: 'hour',
					allotment: 'capped',
					included: '1.5',
					overage: 'bill',
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: [
				{
					id: 'p-capped-oct',
					periodStart: '2026-10-01',
					periodEnd: '2026-10-31',
					amount: '240.00',
					given: false
				}
			]
		},
		{
			id: 'a-kingfisher',
			entityId: KINGFISHER,
			siteId: null,
			startsOn: '2026-08-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'helpdesk',
					unit: 'hour',
					allotment: 'unlimited',
					included: null,
					overage: null,
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: [
				{
					id: 'p-kf-sep',
					periodStart: '2026-09-01',
					periodEnd: '2026-09-30',
					amount: '210.00',
					given: false
				}
			]
		}
	];
	const rules = (kingfisher: PayRule['method'], kfAmount: string | null): PayRule[] => [
		rule({ serviceId: 'retained', roleId: 'r-partner', method: 'per_hour', amount: '26' }),
		rule({
			serviceId: 'retained',
			roleId: 'r-partner',
			paysFor: 'covered_time',
			method: 'percent',
			amount: '16'
		}),
		rule({
			serviceId: 'helpdesk',
			roleId: 'r-partner',
			entityId: KINGFISHER,
			paysFor: 'covered_time',
			method: kingfisher,
			amount: kfAmount
		})
	];
	const ctx = (over: Partial<Context> = {}): Context => ({
		services: new Map([
			['retained', hourly('retained')],
			['helpdesk', hourly('helpdesk')]
		]),
		prices: [price('retained', '60.00'), price('helpdesk', '60.00')],
		rules: rules('percent', '15'),
		people: PEOPLE,
		agreements,
		places: CENTS,
		...over
	});

	const r1 = entry({
		entityId: RETAINED,
		serviceId: 'retained',
		workedOn: '2026-10-05',
		seconds: 45 * 60
	});
	const r2 = entry({
		entityId: RETAINED,
		serviceId: 'retained',
		workedOn: '2026-10-06',
		seconds: 30 * 60,
		crew: 'team',
		workedBy: null
	});
	const c3 = entry({
		entityId: CAPPED,
		serviceId: 'retained',
		workedOn: '2026-10-02',
		seconds: 60 * 60
	});
	const c4 = entry({
		entityId: CAPPED,
		serviceId: 'retained',
		workedOn: '2026-10-03',
		seconds: 45 * 60,
		workedBy: SAM.id
	});
	const c5 = entry({
		entityId: CAPPED,
		serviceId: 'retained',
		workedOn: '2026-10-04',
		seconds: 30 * 60
	});
	const r6 = entry({
		entityId: RETAINED,
		serviceId: 'retained',
		workedOn: '2026-11-03',
		seconds: 45 * 60
	});
	const c7 = entry({
		entityId: CAPPED,
		serviceId: 'retained',
		workedOn: '2026-11-03',
		seconds: 45 * 60
	});
	const k8 = entry({
		entityId: KINGFISHER,
		serviceId: 'helpdesk',
		workedOn: '2026-10-10',
		seconds: 30 * 60
	});
	const all = [r1, r2, c3, c4, c5, r6, c7, k8];

	it('16% of a $250 retainer, split 75:30 by person-minutes', () => {
		const w = worth(all, ctx());
		const paidTo = (id: string) =>
			[r1, r2]
				.flatMap((e) => w.get(e.id)!.people)
				.filter((p) => p.userId === id)
				.reduce((s, p) => s.add(p.paid!), Decimal.ZERO)
				.toFixed(2);
		expect(w.get(r2.id)!.heads).toBe(2);
		expect(paidTo(AVERY.id)).toBe('28.57');
		expect(paidTo(SAM.id)).toBe('11.43');
		expect(money(w.get(r1.id)!.billed)).toBe('0.00');
		expect(w.get(r1.id)!.earned!.add(w.get(r2.id)!.earned!).toFixed(2)).toBe('250.00');
	});

	it('a capped pool is drawn in the order the work was done', () => {
		const c = coverage(all, agreements);
		expect([c3, c4, c5].map((e) => c.get(e.id)!.coveredSeconds)).toEqual([3600, 1800, 0]);
	});

	it('partly covered bills the rest at the going rate and pays it by the hour', () => {
		const w = worth(all, ctx());
		expect(money(w.get(c4.id)!.billed)).toBe('15.00');
		expect(money(w.get(c4.id)!.paid)).toBe('19.30');
		expect(money(w.get(c5.id)!.billed)).toBe('30.00');
		expect(money(w.get(c5.id)!.paid)).toBe('13.00');
	});

	it('a team entry is priced and paid at the crew it names, not everyone holding a role', () => {
		// A third person holds a role; the job was Avery and Sam's. Two heads at
		// $60.00 and $35.00 for the second, and each of them paid $26.00.
		const JORDAN = { id: 'u-jordan', roleId: 'r-partner', active: true };
		const job = entry({
			entityId: 'e-walk-in',
			serviceId: 'retained',
			workedOn: '2026-10-05',
			seconds: 3600,
			crew: 'team',
			workedBy: null,
			crewIds: [AVERY.id, SAM.id]
		});
		const w = worth(
			[job],
			ctx({ people: [...PEOPLE, JORDAN], prices: [price('retained', '60.00', '35.00')] })
		).get(job.id)!;
		expect([w.heads, money(w.billed)]).toEqual([2, '95.00']);
		expect(w.people.map((p) => [p.userId, money(p.paid)])).toEqual([
			[AVERY.id, '26.00'],
			[SAM.id, '26.00']
		]);
	});

	it('a team entry that names nobody is taken as everyone holding a role', () => {
		// One a phone queued before entries named their crew.
		const JORDAN = { id: 'u-jordan', roleId: 'r-partner', active: true };
		const job = entry({
			entityId: 'e-walk-in',
			serviceId: 'retained',
			workedOn: '2026-10-05',
			seconds: 3600,
			crew: 'team',
			workedBy: null
		});
		const w = worth([job], ctx({ people: [...PEOPLE, JORDAN] })).get(job.id)!;
		expect(w.heads).toBe(3);
	});

	it('bills to the increment and pays to the second', () => {
		// 22 min 40 s for a client with no retainer: billed as 23 minutes at
		// $60.00, and paid for the 1,360 seconds worked at $26.00 an hour.
		const walkIn = entry({
			entityId: 'e-walk-in',
			serviceId: 'retained',
			workedOn: '2026-10-05',
			seconds: 1360
		});
		const w = worth([walkIn], ctx()).get(walkIn.id)!;
		expect([w.billedSeconds, money(w.billed), money(w.paid)]).toEqual([1360, '23.00', '9.82']);
	});

	it("is worked out to the currency's places: none for yen, three for dinars", () => {
		const figures = (w: ReturnType<typeof worth>) =>
			[w.get(c5.id)!.billed, w.get(c5.id)!.paid, w.get(r1.id)!.billed].map(money);
		expect(figures(worth(all, ctx({ places: 0 })))).toEqual(['30', '13', '0']);
		expect(figures(worth(all, ctx({ places: 3 })))).toEqual(['30.000', '13.000', '0.000']);
	});

	it('past a no-charge pool bills nothing', () => {
		const free = agreements.map((a) =>
			a.id === 'a-capped'
				? { ...a, services: [{ ...a.services[0], overage: 'no_charge' as const }] }
				: a
		);
		expect(money(worth(all, ctx({ agreements: free })).get(c5.id)!.billed)).toBe('0.00');
	});

	it('unlimited and not yet charged: covered, billed nothing, pay unknown', () => {
		const w = worth(all, ctx()).get(r6.id)!;
		expect(w.coveredSeconds).toBe(45 * 60);
		expect(money(w.billed)).toBe('0.00');
		expect(w.paid).toBeNull();
	});

	it('pay not known says what it waits on: the period charged, or a rule', () => {
		const waits = (c: Context, e: Entry) =>
			worth(all, c)
				.get(e.id)!
				.people.map((p) => p.waitsOn);
		const without = (drop: (r: PayRule) => boolean) =>
			ctx({ rules: rules('percent', '15').filter((r) => !drop(r)) });
		// November is not charged, and a rule takes 16% of it.
		expect(waits(ctx(), r6)).toEqual(['charge']);
		// With no rule for covered time, charging November would not tell it.
		expect(
			waits(
				without((r) => r.paysFor === 'covered_time'),
				r6
			)
		).toEqual(['rule']);
		// Time billed past the cap, with no rule paying time.
		expect(
			waits(
				without((r) => r.paysFor === 'time'),
				c5
			)
		).toEqual(['rule']);
		// Pay known waits on nothing.
		expect(waits(ctx(), r1)).toEqual([null]);
	});

	it('capped and not yet charged: no pool to draw, so no value at all', () => {
		const w = worth(all, ctx()).get(c7.id)!;
		expect(w.coveredSeconds).toBeNull();
		expect(w.billed).toBeNull();
		// Nor what it pays: not nothing, but what the charge will tell.
		expect(w.paid).toBeNull();
		expect(w.people.map((p) => [p.paid, p.waitsOn, p.timeRule, p.coveredRule])).toEqual([
			[null, 'charge', null, null]
		]);
		// Unless no rule would pay it however the pool is drawn.
		const none = worth(all, ctx({ rules: [] })).get(c7.id)!;
		expect(none.people.map((p) => p.waitsOn)).toEqual(['rule']);
	});

	it('a share of a charge not yet made is unknown; 0% or nothing of it is $0.00', () => {
		expect(worth(all, ctx()).get(k8.id)!.paid).toBeNull();
		expect(money(worth(all, ctx({ rules: rules('percent', '0') })).get(k8.id)!.paid)).toBe('0.00');
		expect(money(worth(all, ctx({ rules: rules('nothing', null) })).get(k8.id)!.paid)).toBe('0.00');
	});

	it('a given period is known: covered hours pay and earn $0.00', () => {
		const given = agreements.map((a) =>
			a.id === 'a-retained'
				? {
						...a,
						periods: [
							...a.periods,
							{
								id: 'p-retained-nov',
								periodStart: '2026-11-01',
								periodEnd: '2026-11-30',
								amount: '0.00',
								given: true
							}
						]
					}
				: a
		);
		const w = worth(all, ctx({ agreements: given })).get(r6.id)!;
		expect(money(w.paid)).toBe('0.00');
		expect(money(w.earned)).toBe('0.00');
	});
});

describe("a site's own agreement comes before the client's", () => {
	const CLIENT = 'e-two-sites';
	const agreements: Agreement[] = [
		{
			id: 'a-client',
			entityId: CLIENT,
			siteId: null,
			startsOn: '2026-09-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'helpdesk',
					unit: 'hour',
					allotment: 'capped',
					included: '2.50',
					overage: 'bill',
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: []
		},
		{
			id: 'a-site-two',
			entityId: CLIENT,
			siteId: 's-two',
			startsOn: '2026-09-12',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 12,
			services: [
				{
					serviceId: 'helpdesk',
					unit: 'hour',
					allotment: 'capped',
					included: '1.00',
					overage: 'bill',
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: []
		}
	];
	it("site one falls to the client's, site two to its own", () => {
		const one = entry({
			entityId: CLIENT,
			siteId: 's-one',
			serviceId: 'helpdesk',
			workedOn: '2026-09-15',
			seconds: 30 * 60
		});
		const two = entry({
			entityId: CLIENT,
			siteId: 's-two',
			serviceId: 'helpdesk',
			workedOn: '2026-09-15',
			seconds: 30 * 60
		});
		const c = coverage([one, two], agreements);
		expect(c.get(one.id)!.agreementId).toBe('a-client');
		expect(c.get(two.id)!.agreementId).toBe('a-site-two');
	});
	it('non-billable time is never covered', () => {
		const e = entry({
			entityId: CLIENT,
			serviceId: 'helpdesk',
			workedOn: '2026-09-15',
			seconds: 30 * 60,
			billable: false
		});
		expect(coverage([e], agreements).get(e.id)!).toMatchObject({
			agreementId: null,
			coveredSeconds: 0
		});
	});
	it('but falls under the agreement, for its meter to show apart', () => {
		const e = entry({
			entityId: CLIENT,
			siteId: 's-two',
			serviceId: 'helpdesk',
			workedOn: '2026-09-15',
			seconds: 75 * 60,
			billable: false
		});
		expect(agreementFor(e, agreements)?.a.id).toBe('a-site-two');
		expect(hoursOf(e.seconds)).toBe('1.25');
	});
	it("nothing falls under an agreement that has not started, or another service's", () => {
		expect(
			agreementFor(
				entry({
					entityId: CLIENT,
					serviceId: 'helpdesk',
					workedOn: '2026-08-31',
					seconds: 30 * 60
				}),
				agreements
			)
		).toBeNull();
		expect(
			agreementFor(
				entry({ entityId: CLIENT, serviceId: 'field', workedOn: '2026-09-15', seconds: 30 * 60 }),
				agreements
			)
		).toBeNull();
	});
});

describe('a cap counts what its service charges by', () => {
	// A network assessment is a flat $180 however long it takes, so its cap is
	// how many: two a period. Help desk on the same agreement is by the hour.
	const CLIENT = 'e-flat';
	const agreements: Agreement[] = [
		{
			id: 'a-flat',
			entityId: CLIENT,
			siteId: null,
			startsOn: '2026-10-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'assessment',
					unit: 'each',
					allotment: 'capped',
					included: '2',
					overage: 'bill',
					carriesFor: null,
					carriedFirst: null
				},
				{
					serviceId: 'helpdesk',
					unit: 'hour',
					allotment: 'capped',
					included: '1.00',
					overage: 'bill',
					carriesFor: null,
					carriedFirst: null
				}
			],
			periods: [
				{
					id: 'p-flat-oct',
					periodStart: '2026-10-01',
					periodEnd: '2026-10-31',
					amount: '300.00',
					given: false
				}
			]
		}
	];
	const ctx: Context = {
		services: new Map([
			['assessment', hourly('assessment', { unit: 'each', billToNearestSeconds: null })],
			['helpdesk', hourly('helpdesk')]
		]),
		prices: [price('assessment', '180.00'), price('helpdesk', '60.00')],
		rules: [],
		people: PEOPLE,
		agreements,
		places: CENTS
	};
	const visit = (workedOn: string, minutes: number, over: Partial<Entry> = {}) =>
		entry({ entityId: CLIENT, serviceId: 'assessment', workedOn, seconds: minutes * 60, ...over });

	it('covers each entry whole while one is left, and bills each whole after', () => {
		const es = [visit('2026-10-02', 90), visit('2026-10-09', 45), visit('2026-10-16', 60)];
		const w = worth(es, ctx);
		expect(es.map((e) => w.get(e.id)!.coveredSeconds)).toEqual([90 * 60, 45 * 60, 0]);
		expect(es.map((e) => money(w.get(e.id)!.billed))).toEqual(['0.00', '0.00', '180.00']);
	});

	it('never covers part of one: what is left of the hours does not come into it', () => {
		// Counted in hours, a 61-minute visit took the 60 minutes left and was
		// billed whole besides. Counted by how many, it is the one left.
		const one: Agreement[] = [
			{ ...agreements[0], services: [{ ...agreements[0].services[0], included: '1' }] }
		];
		const es = [visit('2026-10-02', 61), visit('2026-10-03', 1)];
		const w = worth(es, { ...ctx, agreements: one });
		expect(es.map((e) => w.get(e.id)!.coveredSeconds)).toEqual([61 * 60, 0]);
		expect(es.map((e) => money(w.get(e.id)!.billed))).toEqual(['0.00', '180.00']);
	});

	it('a team visit is one visit', () => {
		const es = [
			visit('2026-10-02', 30, { crew: 'team', workedBy: null }),
			visit('2026-10-03', 30),
			visit('2026-10-04', 30)
		];
		expect(es.map((e) => worth(es, ctx).get(e.id)!.coveredSeconds)).toEqual([30 * 60, 30 * 60, 0]);
	});

	it('a visit not billable takes none of them', () => {
		const es = [
			visit('2026-10-02', 30, { billable: false }),
			visit('2026-10-03', 30),
			visit('2026-10-04', 30)
		];
		const c = coverage(es, agreements);
		expect(es.map((e) => c.get(e.id)!.coveredSeconds)).toEqual([0, 30 * 60, 30 * 60]);
	});

	it('hours of a service charged by time still draw by the second beside it', () => {
		const desk = (workedOn: string, minutes: number) =>
			entry({ entityId: CLIENT, serviceId: 'helpdesk', workedOn, seconds: minutes * 60 });
		const es = [visit('2026-10-02', 90), desk('2026-10-03', 45), desk('2026-10-04', 30)];
		const w = worth(es, ctx);
		expect(w.get(es[2].id)!.coveredSeconds).toBe(15 * 60);
		expect(money(w.get(es[2].id)!.billed)).toBe('15.00');
	});
});

describe('work not billed earns nothing, and pays by its rule', () => {
	const ctx: Context = {
		services: new Map([
			['field', hourly('field')],
			['internal', hourly('internal')]
		]),
		// Internal work has no price: nobody is ever billed for it.
		prices: [price('field', '95.00')],
		rules: [
			rule({ serviceId: 'field', roleId: 'r-partner', method: 'per_hour', amount: '45' }),
			rule({ serviceId: 'internal', roleId: 'r-partner', method: 'per_hour', amount: '30' })
		],
		people: PEOPLE,
		agreements: [],
		places: CENTS
	};
	it('a free visit is worth what it would have billed, and earned nothing', () => {
		const e = entry({
			entityId: ALDER,
			serviceId: 'field',
			workedOn: '2026-10-14',
			seconds: 45 * 60,
			billable: false
		});
		const w = worth([e], ctx).get(e.id)!;
		expect(money(w.billed)).toBe('71.25');
		expect(money(w.earned)).toBe('0.00');
		expect(money(w.paid)).toBe('33.75');
	});
	it('internal work, with no client and no price, earned nothing all the same', () => {
		const e = entry({
			entityId: null,
			serviceId: 'internal',
			workedOn: '2026-10-17',
			seconds: 40 * 60,
			billable: false
		});
		const w = worth([e], ctx).get(e.id)!;
		expect(w.billed).toBeNull();
		expect(money(w.earned)).toBe('0.00');
		expect(money(w.paid)).toBe('20.00');
	});
});

describe('what a period leaves unused can carry over', () => {
	const CLIENT = 'e-carried';
	const H = 3600;
	const month = (id: string, start: string, end: string) => ({
		id,
		periodStart: start,
		periodEnd: end,
		amount: '200.00',
		given: false
	});
	const SEP = month('p-sep', '2026-09-01', '2026-09-30');
	const OCT = month('p-oct', '2026-10-01', '2026-10-31');
	const NOV = month('p-nov', '2026-11-01', '2026-11-30');
	// $200 a month for 4 hours of help desk, past them billed, what is left
	// carried into the next month and used before the month's own.
	const retainer = (
		over: Partial<Agreement['services'][number]> = {},
		terms: Partial<Agreement> = {}
	): Agreement[] => [
		{
			id: 'a-carried',
			entityId: CLIENT,
			siteId: null,
			startsOn: '2026-09-01',
			endsOn: null,
			interval: 'monthly',
			anchorDay: 1,
			services: [
				{
					serviceId: 'helpdesk',
					unit: 'hour',
					allotment: 'capped',
					included: '4.00',
					overage: 'bill',
					carriesFor: 1,
					carriedFirst: true,
					...over
				}
			],
			periods: [SEP, OCT, NOV],
			...terms
		}
	];
	const call = (workedOn: string, hours: number, over: Partial<Entry> = {}) =>
		entry({ entityId: CLIENT, serviceId: 'helpdesk', workedOn, seconds: hours * H, ...over });
	const into = (es: Entry[], agreements: Agreement[], on: string) =>
		carriedInto(es, agreements, on).get('a-carried:helpdesk');

	it("uses what it carried in before the month's own, as said, or after", () => {
		// September uses 1 of its 4 and carries 3; October uses 2.
		const es = [call('2026-09-10', 1), call('2026-10-10', 2)];
		// Carried in first: October's 2 come of September's 3, and its own 4 carry on.
		expect(into(es, retainer(), '2026-11-05')).toBe(4 * H);
		// Its own first: October's 2 come of its own, and September's 3 lapse.
		expect(into(es, retainer({ carriedFirst: false }), '2026-11-05')).toBe(2 * H);
	});

	it('covers what the month has and carried in, and bills past both', () => {
		const es = [call('2026-09-10', 1), call('2026-10-10', 8)];
		const c = coverage(es, retainer());
		expect(c.get(es[1].id)!.coveredSeconds).toBe(7 * H);
	});

	it('lapses once the months it carries for have gone, used or not', () => {
		const es = [call('2026-09-10', 1)];
		// Carried for one month: September's 3 reach October only.
		expect(into(es, retainer(), '2026-10-05')).toBe(3 * H);
		expect(into(es, retainer(), '2026-11-05')).toBe(4 * H);
		// For two, they reach November as well, beside October's own 4.
		expect(into(es, retainer({ carriesFor: 2 }), '2026-11-05')).toBe(7 * H);
	});

	it('a cap that lapses carries nothing', () => {
		const lapses = retainer({ carriesFor: null, carriedFirst: null });
		const es = [call('2026-09-10', 1), call('2026-10-10', 6)];
		expect(carriedInto(es, lapses, '2026-10-05').size).toBe(0);
		expect(coverage(es, lapses).get(es[1].id)!.coveredSeconds).toBe(4 * H);
	});

	it('nothing carried outlives the agreement', () => {
		const ended = retainer({ carriesFor: 2 }, { endsOn: '2026-10-31' });
		const es = [call('2026-09-10', 1)];
		expect(into(es, ended, '2026-10-05')).toBe(3 * H);
		expect(into(es, ended, '2026-11-05')).toBeUndefined();
	});

	it('a month not charged draws nothing and leaves nothing, but counts towards the life', () => {
		const gap = retainer({ carriesFor: 2 }, { periods: [SEP, NOV] });
		const es = [call('2026-09-10', 1), call('2026-10-10', 2)];
		expect(coverage(es, gap).get(es[1].id)!.coveredSeconds).toBeNull();
		// September's 3, its second month the last; October left nothing.
		expect(into(es, gap, '2026-11-05')).toBe(3 * H);
		expect(into(es, gap, '2026-12-05')).toBe(4 * H);
	});

	it('a service charged each carries how many', () => {
		const visits = retainer({ unit: 'each', included: '2' });
		const es = [
			call('2026-09-10', 1),
			call('2026-10-02', 1),
			call('2026-10-09', 1),
			call('2026-10-16', 1),
			call('2026-10-23', 1)
		];
		const c = coverage(es, visits);
		expect(es.slice(1).map((e) => c.get(e.id)!.coveredSeconds)).toEqual([H, H, H, 0]);
		expect(into(es, visits, '2026-11-05')).toBe(0);
	});

	it('an hour carried in is paid from the charge of the month it is worked in', () => {
		const es = [call('2026-09-10', 1), call('2026-10-10', 3), call('2026-10-20', 3)];
		const w = worth(es, {
			services: new Map([['helpdesk', hourly('helpdesk')]]),
			prices: [price('helpdesk', '60.00')],
			rules: [],
			people: PEOPLE,
			agreements: retainer(),
			places: CENTS
		});
		// September's $200 is its one hour's, whatever October drew on after.
		expect(money(w.get(es[0].id)!.earned)).toBe('200.00');
		// October's 6 hours, 3 of them carried in, share October's $200.
		expect(es.slice(1).map((e) => money(w.get(e.id)!.earned))).toEqual(['100.00', '100.00']);
	});
});

describe('tax collected is split by who levied each piece of it', () => {
	const woodland = [
		{ level: 'state' as const, jurisdiction: 'CALIFORNIA', rate: '7.2500' },
		{ level: 'local' as const, jurisdiction: 'WOODLAND', rate: '0.7500' }
	];
	const line = (over: Partial<TaxLine> = {}): TaxLine => ({
		invoiceId: 'i',
		amount: '100.00',
		taxable: true,
		taxRatePct: '8.0000',
		jurisdiction: 'WOODLAND',
		pieces: woodland,
		...over
	});
	const levied = (t: InvoiceTax) => t.levied.map((p) => `${p.jurisdiction} ${money(p.tax)}`);
	it('100.00 at 8.00% is 7.25 to California and 0.75 to Woodland', () => {
		const t = invoiceTax([line()], TAX_ROUNDING, CENTS).get('i')!;
		expect(money(t.tax)).toBe('8.00');
		expect(levied(t)).toEqual(['CALIFORNIA 7.25', 'WOODLAND 0.75']);
		expect(t.jurisdiction).toBe('WOODLAND');
	});
	it('lines in two places add up by who levied each', () => {
		const auburn = line({
			amount: '100.00',
			taxRatePct: '7.2500',
			jurisdiction: 'AUBURN',
			pieces: [{ level: 'state', jurisdiction: 'CALIFORNIA', rate: '7.2500' }]
		});
		const t = invoiceTax([line(), auburn], TAX_ROUNDING, CENTS).get('i')!;
		expect(levied(t)).toEqual(['CALIFORNIA 14.50', 'WOODLAND 0.75']);
	});
	it('the state before a place, whatever order they were kept in', () => {
		const t = invoiceTax([line({ pieces: [...woodland].reverse() })], TAX_ROUNDING, CENTS).get(
			'i'
		)!;
		expect(t.levied.map((p) => p.level)).toEqual(['state', 'local']);
	});
	it("tax at a rate that was not the site's is charged, and levied by nobody it can name", () => {
		const t = invoiceTax(
			[line({ amount: '50.00', taxRatePct: '7.2500', jurisdiction: null, pieces: null })],
			TAX_ROUNDING,
			CENTS
		).get('i')!;
		expect(money(t.tax)).toBe('3.63');
		expect(t.levied).toEqual([]);
	});
	it('what one levies on a kind alone apart from what it levies on every kind', () => {
		// Richmond levies its local sales tax on everything Virginia taxes, and
		// a meals tax of its own, which its own return asks for.
		const meals = '019a0000-0000-7000-8000-00000000000c';
		const richmond = (pieces: TaxLine['pieces'], taxRatePct: string) =>
			line({ jurisdiction: 'Richmond', taxRatePct, pieces });
		const every = [
			{ level: 'state' as const, jurisdiction: 'Virginia', rate: '5.0000' },
			{ level: 'local' as const, jurisdiction: 'Richmond', rate: '1.0000' }
		];
		const t = invoiceTax(
			[
				richmond(every, '6.0000'),
				richmond(
					[...every, { level: 'local', jurisdiction: 'Richmond', rate: '7.5000', kind: meals }],
					'13.5000'
				)
			],
			TAX_ROUNDING,
			CENTS
		).get('i')!;
		expect(t.levied.map((p) => [p.jurisdiction, p.kind, money(p.tax)])).toEqual([
			['Virginia', null, '10.00'],
			['Richmond', null, '2.00'],
			['Richmond', meals, '7.50']
		]);
	});
});

/**
 * Tax is rounded as its rule says (#lib/server/tax-rules): where, how and to
 * what. A cent either way is the whole difference, so each case is one.
 */
describe('tax is rounded by its rule', () => {
	const line = (amount: string, taxRatePct: string): TaxLine => ({
		invoiceId: 'i',
		amount,
		taxable: true,
		taxRatePct,
		jurisdiction: null,
		pieces: null
	});
	const taxOf = (lines: TaxLine[], rounding: TaxRounding) =>
		money(invoiceTax(lines, rounding, CENTS).get('i')!.tax);

	// 0.005 at one rate and 0.015 at another: 0.02 rounded once, but 0.01 and
	// 0.02 rounded for each rate, as California and Japan round.
	it('once per invoice for each rate', () => {
		expect(taxOf([line('0.10', '5.0000'), line('0.10', '15.0000')], TAX_ROUNDING)).toBe('0.03');
	});

	// Two lines of 0.004 at one rate: 0.008, a cent, rounded for the rate; but
	// nothing, rounded on each line.
	it('or on each line, where the rule says so', () => {
		const lines = [line('0.10', '4.0000'), line('0.10', '4.0000')];
		expect(taxOf(lines, { scope: 'invoice', method: 'half_up' })).toBe('0.01');
		expect(taxOf(lines, { scope: 'line', method: 'half_up' })).toBe('0.00');
	});

	it('down or up, where the rule lets the business choose', () => {
		const lines = [line('12.34', '10.0000')];
		expect(taxOf(lines, { scope: 'invoice', method: 'down' })).toBe('1.23');
		expect(taxOf(lines, { scope: 'invoice', method: 'up' })).toBe('1.24');
		expect(taxOf(lines, { scope: 'invoice', method: 'half_up' })).toBe('1.23');
	});
});

/**
 * A rate is a price for one of something, held to four places, so it can be
 * finer than the currency: 72.5¢ a mile, the IRS business rate for the first
 * half of 2026. What it bills is rounded to the currency's places, once.
 */
describe('a rate is a price, finer than the currency where it needs to be', () => {
	const travel: ServiceTerms = {
		id: 'travel',
		unit: 'mile',
		billToNearestSeconds: null,
		minimumCharge: null
	};
	const leg = (rate: string) =>
		legWorth(
			{ serviceId: 'travel', entityId: ALDER, miles: '28.00' },
			'2026-03-02',
			new Map([['travel', travel]]),
			[price('travel', rate)],
			CENTS
		);

	it("72.5¢ a mile is 72.5¢, and 28 miles of it bill $20.30, not 73¢'s $20.44", () => {
		expect(money(leg('0.7250').rate)).toBe('0.7250');
		expect(money(leg('0.7250').billed)).toBe('20.30');
	});

	it('a crew at finer rates bills what they come to, rounded once', () => {
		const rate = jobRate(price('field', '95.125', '45.0625'), 2);
		expect(money(rate)).toBe('140.1875');
		const hour = hourly('field', { billToNearestSeconds: null });
		expect(money(billedAmount(hour, rate, Ratio.of(1), CENTS))).toBe('140.19');
	});
});

describe('the rest', () => {
	it("a leg bills its miles at one person's rate on the day", () => {
		const travel: ServiceTerms = {
			id: 'travel',
			unit: 'mile',
			billToNearestSeconds: null,
			minimumCharge: null
		};
		const w = legWorth(
			{ serviceId: 'travel', entityId: ALDER, miles: '28.00' },
			'2026-09-01',
			new Map([['travel', travel]]),
			[price('travel', '0.66')],
			CENTS
		);
		expect(money(w.billed)).toBe('18.48');
	});
});

describe("a leg pays its vehicle's owner, not its driver", () => {
	const rules: PayRule[] = [
		rule({
			serviceId: 'travel',
			roleId: 'r-partner',
			paysFor: 'vehicle',
			method: 'percent',
			amount: '90'
		}),
		rule({ serviceId: 'travel', userId: SAM.id, paysFor: 'vehicle', method: 'fixed', amount: '5' })
	];
	const leg = { serviceId: 'travel', entityId: ALDER, miles: '28.00' };
	const nobody = { serviceId: null, entityId: null, miles: '3.00' };
	const billed = Decimal.from('18.48');
	const pay = (vehicle: Parameters<typeof legVehiclePay>[3], l: typeof leg | typeof nobody = leg) =>
		legVehiclePay(l, billed, '2026-09-01', vehicle, rules, CENTS);

	it("pays a person's vehicle by their rule", () => {
		expect(money(pay({ owner: AVERY }))).toBe('16.63');
		// Sam's own rule beats the role's: a sum for each leg.
		expect(money(pay({ owner: SAM }))).toBe('5.00');
	});

	it("pays nothing for the business's own, whoever drove it", () => {
		expect(money(pay({ owner: null }))).toBe('0.00');
	});

	it('pays nothing for a leg nobody caused, which bills nothing', () => {
		expect(money(pay({ owner: AVERY }, nobody))).toBe('0.00');
	});

	it('does not know what a trip pays when it does not say what it was driven in', () => {
		expect(pay(null)).toBeNull();
	});

	it('knows a leg nobody caused pays nothing, whatever it was driven in', () => {
		expect(money(pay(null, nobody))).toBe('0.00');
	});

	it('does not know what an owner no rule reaches is paid', () => {
		expect(pay({ owner: VISITOR })).toBeNull();
	});

	it('has no hours to pay a vehicle by', () => {
		const hourly = rule({
			serviceId: 'travel',
			paysFor: 'vehicle',
			method: 'per_hour',
			amount: '9'
		});
		expect(vehiclePay(hourly, billed, CENTS)).toBeNull();
	});
});

/**
 * Every amount is rounded half up to its currency's places (#lib/currency): a
 * yen has none, a Kuwaiti dinar has three. The same arithmetic as the dollar
 * cases above, to other places.
 */
describe("every amount is rounded to its currency's places", () => {
	const YEN = 0;
	const DINARS = 3;

	it('a rate with heads, which is a price and is not rounded', () => {
		expect(money(jobRate(price('field', '9500', '4500'), 2))).toBe('14000');
		expect(money(jobRate(price('field', '9500.5', '4500'), 2))).toBe('14000.5');
		expect(money(jobRate(price('field', '12.345', '4.5'), 2))).toBe('16.845');
	});

	it('23 minutes billed, 0.3833 hr: ¥3,641.35 is ¥3,641, and 4.73184 dinars is 4.732', () => {
		const q = Ratio.of(1360).div(3600);
		expect(money(billedAmount(hourly('field'), Decimal.from('9500'), q, YEN))).toBe('3641');
		expect(money(billedAmount(hourly('field'), Decimal.from('12.345'), q, DINARS))).toBe('4.732');
	});

	it('pay by the hour and a share of a retainer', () => {
		const perHour = (amount: string) => rule({ serviceId: 'field', method: 'per_hour', amount });
		expect(money(timePay(perHour('2600'), 1360, null, YEN))).toBe('982');
		expect(money(timePay(perHour('4.5'), 1360, null, DINARS))).toBe('1.700');
		const pct = rule({
			serviceId: 'helpdesk',
			paysFor: 'covered_time',
			method: 'percent',
			amount: '15'
		});
		expect(money(coveredPay(pct, Ratio.of('65.125'), DINARS))).toBe('9.769');
		expect(money(coveredPay(rule({ ...pct, method: 'nothing' }), null, YEN))).toBe('0');
	});

	it("tax, as its rule rounds it, to the currency's places", () => {
		const tax = (amount: string, places: number) =>
			money(
				invoiceTax(
					[
						{
							invoiceId: 'i',
							amount,
							taxable: true,
							taxRatePct: '8.0000',
							jurisdiction: null,
							pieces: null
						}
					],
					TAX_ROUNDING,
					places
				).get('i')!.tax
			);
		expect(tax('1234', YEN)).toBe('99');
		expect(tax('12.345', DINARS)).toBe('0.988');
	});

	it('a leg of mileage', () => {
		const travel: ServiceTerms = {
			id: 'travel',
			unit: 'mile',
			billToNearestSeconds: null,
			minimumCharge: null
		};
		const leg = (rate: string, places: number) =>
			money(
				legWorth(
					{ serviceId: 'travel', entityId: ALDER, miles: '28.00' },
					'2026-09-01',
					new Map([['travel', travel]]),
					[price('travel', rate)],
					places
				).billed
			);
		expect(leg('105', YEN)).toBe('2940');
		expect(leg('0.125', DINARS)).toBe('3.500');
	});
});

/**
 * A lot keeps what its receipt says -- what all of it cost before tax and in
 * tax -- and what one more costs is worked out from the shelf as the business
 * costs it (#lib/stock-draw).
 */
describe('a material sells at what one more of it costs, marked up', () => {
	const spool = (
		qtyReceived: string,
		qtyRemaining: string,
		exTaxCost: string,
		taxPaid: string
	) => ({
		id: `lot-${qtyReceived}-${exTaxCost}`,
		qtyReceived,
		qtyRemaining,
		exTaxCost,
		taxPaid
	});
	/** Lots worth what their receipts say of what is left of them. */
	const shelf = (...lots: ReturnType<typeof spool>[]) => ({
		lots,
		exTaxWorth: lots
			.reduce(
				(n, l) => n.add(Ratio.of(l.exTaxCost).mul(l.qtyRemaining).div(l.qtyReceived)),
				Ratio.of(0)
			)
			.round(4)
			.toString(),
		taxWorth: lots
			.reduce(
				(n, l) => n.add(Ratio.of(l.taxPaid).mul(l.qtyRemaining).div(l.qtyReceived)),
				Ratio.of(0)
			)
			.round(4)
			.toString()
	});

	it('1,000 ft for $310.00 and $24.80 is $0.31 and $0.0248 a foot, and sells at $0.372 at 20%', () => {
		const w = materialWorth(shelf(spool('1000', '1000', '310.00', '24.80')), 'average', '20', null);
		expect([w.exTax, w.taxPaid, w.price].map(money)).toEqual(['0.3100', '0.0248', '0.3720']);
	});

	it('$33.33 for 7 is not rounded a unit at a time', () => {
		// 33.33 / 7 is 4.76142857…; one is its share of the total.
		const w = materialWorth(shelf(spool('7', '7', '33.33', '0')), 'average', '0', null);
		expect(money(w.exTax)).toBe('4.7614');
	});

	it('two spools at different prices are one price to sell from, at the average', () => {
		// 400 ft left of 1,000 at $0.31, and 600 ft of 600 at $0.35: $0.334 a foot.
		const w = materialWorth(
			shelf(spool('1000', '400', '310.00', '0'), spool('600', '600', '210.00', '0')),
			'average',
			'0',
			null
		);
		expect(money(w.exTax)).toBe('0.3340');
	});

	it('and the older spool’s, oldest first', () => {
		const w = materialWorth(
			shelf(spool('1000', '400', '310.00', '0'), spool('600', '600', '210.00', '0')),
			'oldest_first',
			'0',
			null
		);
		expect(money(w.exTax)).toBe('0.3100');
	});
});

describe("a leg of a trip's time", () => {
	const drive: ServiceTerms = {
		id: 'drive',
		unit: 'hour',
		billToNearestSeconds: 60,
		minimumCharge: null
	};
	const time = (seconds: number, entityId: string | null = ALDER) => ({
		serviceId: 'drive',
		entityId,
		miles: null,
		seconds
	});
	const worth = (seconds: number, aboard = 1) =>
		legWorth(
			time(seconds),
			'2026-09-01',
			new Map([['drive', drive]]),
			[price('drive', '40', '30')],
			CENTS,
			aboard
		);
	const rules: PayRule[] = [
		rule({
			serviceId: 'drive',
			roleId: 'r-partner',
			paysFor: 'time',
			method: 'per_hour',
			amount: '24'
		}),
		rule({
			serviceId: 'drive',
			userId: 'u-sam',
			paysFor: 'time',
			method: 'per_hour',
			amount: '18'
		})
	];

	it("bills its hours at Drive time's rate, to its increment", () => {
		// 34 minutes and 20 seconds bills as 34 minutes: $22.67.
		expect(money(worth(34 * 60 + 20).billed)).toBe('22.67');
	});

	it('bills at the head count with someone riding: the rate, then the additional rate', () => {
		// Two aboard for half an hour: ($40 + $30) / 2.
		expect(money(worth(1800, 2).billed)).toBe('35.00');
		expect(worth(1800, 2).rate?.toString()).toBe('70');
	});

	it('bills a leg of miles at one rate however many are in the vehicle', () => {
		const mile: ServiceTerms = {
			id: 'mile',
			unit: 'mile',
			billToNearestSeconds: null,
			minimumCharge: null
		};
		const w = legWorth(
			{ serviceId: 'mile', entityId: ALDER, miles: '10' },
			'2026-09-01',
			new Map([['mile', mile]]),
			[price('mile', '0.66', '0.50')],
			CENTS,
			3
		);
		expect(money(w.billed)).toBe('6.60');
	});

	it('pays each of them by their own rule for the same drive', () => {
		const w = worth(1800, 2);
		expect(money(legTimePay(time(1800), w.billed, '2026-09-01', AVERY, rules, CENTS))).toBe(
			'12.00'
		);
		expect(money(legTimePay(time(1800), w.billed, '2026-09-01', SAM, rules, CENTS))).toBe('9.00');
	});

	it('pays whoever drove it by their time rule, to the second', () => {
		const w = worth(34 * 60 + 20);
		expect(money(legTimePay(time(34 * 60 + 20), w.billed, '2026-09-01', AVERY, rules, CENTS))).toBe(
			'13.73'
		);
	});

	it('pays them for a drive nobody caused, which bills nothing', () => {
		expect(money(legTimePay(time(1800, null), null, '2026-09-01', AVERY, rules, CENTS))).toBe(
			'12.00'
		);
	});

	it('pays nobody known where no rule reaches them, and nothing to the vehicle', () => {
		expect(legTimePay(time(1800), null, '2026-09-01', null, rules, CENTS)).toBeNull();
		expect(
			money(
				legVehiclePay(time(1800), Decimal.from('20'), '2026-09-01', { owner: AVERY }, rules, CENTS)
			)
		).toBe('0.00');
	});
});
