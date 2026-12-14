/**
 * What a retainer's meter and carry-over say, worded the same on every screen
 * that shows them: the agreement's Covers tab, the agreements list, the
 * client's page and the Retainers report.
 */
import { allotted } from '#lib/format.ts';
import type { ServiceUnit } from '#lib/server/db/database.ts';

/**
 * One service's meter over a period, as its cap counts it
 * (#lib/server/valuation/load meterOf): what billable work used, what work not
 * billable came to, what it carried in, and what is left of a cap.
 */
export type Meter = {
	used: string;
	free: string | null;
	carried: string | null;
	left: string | null;
};

/**
 * What a meter says beside what was used: what it carried in, where it carries
 * over, and work not billable -- apart, since it draws on nothing. Each a part
 * to join with " · ".
 */
export function besides(m: Meter, unit: ServiceUnit): string[] {
	return [
		...(m.carried !== null ? [`${allotted(m.carried, unit)} carried in`] : []),
		...(m.free !== null ? [`${allotted(m.free, unit)} not billable`] : [])
	];
}

/**
 * What a cap does with what a period leaves unused, where it carries over:
 * "unused carries over 2 months, used before the month's own". Null where it
 * lapses.
 */
export function carrySaid(
	c: { carries_for: number | null; carried_first: boolean | null },
	period: string
): string | null {
	if (c.carries_for === null) return null;
	const life =
		c.carries_for === 1
			? `unused carries into the next ${period}`
			: `unused carries over ${c.carries_for} ${period}s`;
	return `${life}, used ${c.carried_first ? 'before' : 'after'} the ${period}’s own`;
}
