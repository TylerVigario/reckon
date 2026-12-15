import { describe, expect, it } from 'vitest';
import {
	chargeFor,
	dueOn,
	nextCharge,
	planCharges,
	type ChargedRow,
	type ChargeTerms
} from './agreement-charges.ts';

const terms = (t: Partial<ChargeTerms> = {}): ChargeTerms => ({
	startsOn: '2026-10-01',
	endsOn: null,
	interval: 'monthly',
	anchorDay: 1,
	price: '160.00',
	proration: 'daily',
	...t
});
const row = (
	id: string,
	periodStart: string,
	periodEnd: string,
	where: 'sent' | 'draft' | 'waiting' | 'given',
	amount = '160.000'
): ChargedRow => ({
	id,
	periodStart,
	periodEnd,
	amount: where === 'given' ? '0.000' : amount,
	given: where === 'given',
	line: where === 'sent' || where === 'draft' ? { id: `line-${id}`, sent: where === 'sent' } : null
});
const months = (where: ('sent' | 'draft' | 'waiting' | 'given')[]) =>
	[
		['oct', '2026-10-01', '2026-10-31'],
		['nov', '2026-11-01', '2026-11-30'],
		['dec', '2026-12-01', '2026-12-31']
	]
		.slice(0, where.length)
		.map(([id, s, e], i) => row(id, s, e, where[i]));
const nothing = { charge: [], change: [], drop: [], giveBack: null };

describe('a period is charged on the day it begins', () => {
	it('an agreement entered with a past start charges each period since, as its own', () =>
		expect(planCharges(terms(), [], '2026-12-15', 2).charge).toEqual([
			{ start: '2026-10-01', end: '2026-10-31', amount: '160.00' },
			{ start: '2026-11-01', end: '2026-11-30', amount: '160.00' },
			{ start: '2026-12-01', end: '2026-12-31', amount: '160.00' }
		]));
	it('the day before it begins, it is not charged', () => {
		expect(planCharges(terms(), months(['sent', 'sent']), '2026-11-30', 2)).toEqual(nothing);
		expect(planCharges(terms(), months(['sent', 'sent']), '2026-12-01', 2).charge).toEqual([
			{ start: '2026-12-01', end: '2026-12-31', amount: '160.00' }
		]);
	});
	it('an agreement starting later charges nothing yet, and says when it will', () => {
		const t = terms({ startsOn: '2027-01-01' });
		expect(planCharges(t, [], '2026-12-15', 2)).toEqual(nothing);
		expect(nextCharge(t, [], '2026-12-15', 2)).toEqual({
			start: '2027-01-01',
			end: '2027-01-31',
			amount: '160.00',
			on: '2027-01-01'
		});
	});
	it('charged already, wherever its charge is, it is not charged again', () =>
		expect(planCharges(terms(), months(['sent', 'waiting', 'given']), '2026-12-15', 2)).toEqual(
			nothing
		));
	it('one starting inside a period charges the days it covers, from the day it starts', () => {
		const t = terms({ startsOn: '2026-10-10' });
		expect(dueOn(t, { start: '2026-10-10' })).toBe('2026-10-10');
		// 22 of October's 31 days.
		expect(planCharges(t, [], '2026-10-10', 2).charge).toEqual([
			{ start: '2026-10-10', end: '2026-10-31', amount: '113.55' }
		]);
	});
	it('weekly, seven days at a time from the day it starts', () =>
		expect(
			planCharges(
				terms({ startsOn: '2026-12-02', interval: 'weekly', price: '40' }),
				[],
				'2026-12-10',
				2
			).charge
		).toEqual([
			{ start: '2026-12-02', end: '2026-12-08', amount: '40.00' },
			{ start: '2026-12-09', end: '2026-12-15', amount: '40.00' }
		]));
});

describe('a charge not gone out follows the agreement', () => {
	it('a new price is what each one on a draft or waiting charges, and what went out stays', () =>
		expect(
			planCharges(terms({ price: '175' }), months(['sent', 'draft', 'waiting']), '2026-12-15', 2)
		).toEqual({
			...nothing,
			change: [
				{ id: 'nov', start: '2026-11-01', end: '2026-11-30', amount: '175.00' },
				{ id: 'dec', start: '2026-12-01', end: '2026-12-31', amount: '175.00' }
			]
		}));
	it('a month given stays given, charging nothing, whatever the price', () =>
		expect(
			planCharges(terms({ price: '175' }), months(['sent', 'given']), '2026-11-15', 2)
		).toEqual(nothing));
	it('ending inside a period on a draft charges the days it ran', () =>
		// 15 of December's 31 days.
		expect(
			planCharges(
				terms({ endsOn: '2026-12-15' }),
				months(['sent', 'sent', 'draft']),
				'2026-12-10',
				2
			)
		).toEqual({
			...nothing,
			change: [{ id: 'dec', start: '2026-12-01', end: '2026-12-15', amount: '77.42' }]
		}));
	it('or the whole period, where it says to charge the whole period', () =>
		expect(
			planCharges(
				terms({ endsOn: '2026-12-15', proration: 'none' }),
				months(['sent', 'sent', 'draft']),
				'2026-12-10',
				2
			)
		).toEqual({
			...nothing,
			change: [{ id: 'dec', start: '2026-12-01', end: '2026-12-15', amount: '160.00' }]
		}));
	it('ended before a period on a draft began, that period is taken away', () =>
		expect(
			planCharges(
				terms({ endsOn: '2026-10-31' }),
				months(['sent', 'draft', 'waiting']),
				'2026-12-15',
				2
			)
		).toEqual({ ...nothing, drop: ['nov', 'dec'] }));
	it('starting later, the periods before it are taken away', () =>
		expect(
			planCharges(
				terms({ startsOn: '2026-11-01' }),
				months(['draft', 'draft', 'draft']),
				'2026-12-15',
				2
			)
		).toEqual({ ...nothing, drop: ['oct'] }));
	it('every quarter instead of every month: the first month becomes the quarter', () =>
		expect(
			planCharges(
				terms({ interval: 'quarterly', price: '450' }),
				months(['draft', 'draft', 'draft']),
				'2026-12-15',
				2
			)
		).toEqual({
			...nothing,
			change: [{ id: 'oct', start: '2026-10-01', end: '2026-12-31', amount: '450.00' }],
			drop: ['nov', 'dec']
		}));
	it('a billing day moved: the days to it charge their share, from the end of what went out', () => {
		const t = terms({ anchorDay: 15 });
		// 14 of the 30 days from 15 November; the period after begins on the 15th.
		expect(planCharges(t, months(['sent', 'sent', 'draft']), '2026-12-10', 2)).toEqual({
			...nothing,
			change: [{ id: 'dec', start: '2026-12-01', end: '2026-12-14', amount: '74.67' }]
		});
		expect(
			planCharges(
				t,
				[...months(['sent', 'sent']), row('dec', '2026-12-01', '2026-12-14', 'draft', '74.67')],
				'2026-12-15',
				2
			).charge
		).toEqual([{ start: '2026-12-15', end: '2027-01-14', amount: '160.00' }]);
	});
});

describe('a charge gone out stays as it went', () => {
	it('ended inside it, the days after are given back, where it charges the days it ran', () =>
		expect(
			planCharges(
				terms({ endsOn: '2026-12-15' }),
				months(['sent', 'sent', 'sent']),
				'2026-12-10',
				2
			)
		).toEqual({ ...nothing, giveBack: { id: 'dec', end: '2026-12-15', days: 16, of: 31 } }));
	it('and nothing, where it charges the whole period', () =>
		expect(
			planCharges(
				terms({ endsOn: '2026-12-15', proration: 'none' }),
				months(['sent', 'sent', 'sent']),
				'2026-12-10',
				2
			)
		).toEqual(nothing));
	it('an end moved later charges the days it adds back as a charge of their own', () =>
		// 16 of December's 31 days, due as December began.
		expect(
			planCharges(
				terms(),
				[...months(['sent', 'sent']), row('dec', '2026-12-01', '2026-12-15', 'sent')],
				'2026-12-10',
				2
			)
		).toEqual({
			...nothing,
			charge: [{ start: '2026-12-16', end: '2026-12-31', amount: '82.58' }]
		}));
	it('what it charged is what the period charged, whatever the price since', () =>
		expect(chargeFor(terms({ price: '175' }), { start: '2026-11-01', end: '2026-11-30' }, 2)).toBe(
			'175.00'
		));
});
