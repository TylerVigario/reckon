import { describe, expect, it } from 'vitest';
import { readCoverage } from './agreement-fields.ts';

describe('an allotment', () => {
	it('of a service charged by time caps it in hours, to the hundredth', () => {
		const { values, errors } = readCoverage(
			{ allotment: 'capped', included: '2.5', overage: 'bill' },
			'hour'
		);
		expect(errors).toEqual({});
		expect(values.included).toBe('2.5');
	});

	it('of one charged each caps it by how many, a whole number', () => {
		expect(
			readCoverage({ allotment: 'capped', included: '2', overage: 'bill' }, 'each').errors
		).toEqual({});
		expect(
			readCoverage({ allotment: 'capped', included: '2.00', overage: 'bill' }, 'each').errors
		).toEqual({});
		expect(
			readCoverage({ allotment: 'capped', included: '2.5', overage: 'bill' }, 'each').errors
		).toEqual({ included: 'A whole number of times: each is covered whole or billed whole.' });
	});

	it('asks for what it includes in the words of what it counts', () => {
		expect(readCoverage({ allotment: 'capped', overage: 'bill' }, 'hour').errors).toEqual({
			included: 'How many hours it includes.'
		});
		expect(readCoverage({ allotment: 'capped', overage: 'bill' }, 'each').errors).toEqual({
			included: 'How many times it includes.'
		});
	});

	it('unlimited keeps neither, whatever was typed', () => {
		const { values, errors } = readCoverage({ allotment: 'unlimited', included: '2.5' }, 'each');
		expect(errors).toEqual({});
		expect([values.included, values.overage]).toEqual([null, null]);
	});
});

describe('what a period leaves unused', () => {
	const cap = { allotment: 'capped', included: '4', overage: 'bill' };

	it('lapses when nothing is said, and what was sent of which goes first is dropped', () => {
		const { values, errors } = readCoverage({ ...cap, carried_first: 'true' }, 'hour');
		expect(errors).toEqual({});
		expect([values.carries_for, values.carried_first]).toEqual([null, null]);
	});

	it('carries over for a whole number of periods, at least one', () => {
		const { values, errors } = readCoverage(
			{ ...cap, carries_for: '2', carried_first: 'false' },
			'hour'
		);
		expect(errors).toEqual({});
		expect([values.carries_for, values.carried_first]).toEqual([2, false]);
		expect(
			readCoverage({ ...cap, carries_for: '0', carried_first: 'true' }, 'hour').errors
		).toHaveProperty('carries_for');
		expect(
			readCoverage({ ...cap, carries_for: '1.5', carried_first: 'true' }, 'hour').errors
		).toHaveProperty('carries_for');
	});

	it('says which a period uses first when it carries over', () => {
		expect(readCoverage({ ...cap, carries_for: '1' }, 'hour').errors).toEqual({
			carried_first: 'Which a period uses first: what it carried in, or its own.'
		});
	});

	it('unlimited carries nothing, whatever was sent', () => {
		const { values } = readCoverage(
			{ allotment: 'unlimited', carries_for: '3', carried_first: 'true' },
			'hour'
		);
		expect([values.carries_for, values.carried_first]).toEqual([null, null]);
	});
});
