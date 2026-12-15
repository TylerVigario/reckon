import { expressionBuilder, type Expression } from 'kysely';
import { Ratio, sum, sumMoney } from '#lib/decimal.ts';
import type { DB } from '#lib/server/db/database.ts';
import { db } from '#lib/server/db/index.ts';
import { businessToday } from '#lib/server/calendar.ts';
import { crewNames } from '#lib/server/choices.ts';
import { ridersOf } from '#lib/server/trips.ts';
import { entryColumns, valueEntries, valueLegs } from '#lib/server/valuation/load.ts';
import { moneyPlaces } from '#lib/server/business.ts';
import type { PageServerLoad } from './$types';

/**
 * Work done and not yet asked for.
 *
 * Today's tiles say how much and roughly how old. This says which -- because
 * the thing a reader does about an ageing figure is find the entry behind it,
 * and a bucket cannot be chased.
 *
 * Oldest first, always. The order is the argument: the top row is the one that
 * should already have gone out.
 *
 * TIME AND MILEAGE ARE PRICED THE SAME WAY, by the valuation: at
 * what the service was worth on the day it was worked, the client's own price
 * before every client's, rounded to the service's increment and never below its
 * minimum. That is the rule an invoice line will use when it is drawn, so this
 * screen and the invoice it becomes cannot disagree. Pricing it at today's rate
 * would quietly re-price August.
 *
 * AN HOUR A RETAINER COVERS IS NOT HERE. The retainer has charged for it, so
 * there is nothing to ask for; only what falls past its allotment is.
 *
 * NOR IS TRAVEL INSIDE THE FREE RADIUS (#lib/server/valuation/radius), which
 * bills nothing: it is counted with the hours given away, as not billable.
 *
 * AN AGREEMENT'S CHARGE TAKEN OFF A DRAFT IS HERE: its period stays charged,
 * and it waits until someone puts it on a draft from its agreement
 * (#lib/server/charges). Its age is the period's: it was due as it began.
 */
export const load: PageServerLoad = async () => {
	const day = businessToday();
	const notOnAnInvoice = (
		column: 'invoice_line.time_entry_id' | 'invoice_line.trip_leg_id',
		id: Expression<string>
	) => {
		const eb = expressionBuilder<DB>();
		return eb.not(
			eb.exists(
				eb
					.selectFrom('invoice_line')
					.select((eb) => eb.lit(1).as('x'))
					.where(column, '=', id)
			)
		);
	};
	const lastMonth = Temporal.PlainDate.from(day)
		.with({ day: 1 })
		.subtract({ months: 1 })
		.toString();

	const [entries, legs, given, operator, waiting] = await Promise.all([
		db
			.selectFrom('time_entry')
			.innerJoin('service', 'service.id', 'time_entry.service_id')
			.innerJoin('entity', 'entity.id', 'time_entry.entity_id')
			.leftJoin('user as u', 'u.id', 'time_entry.worked_by')
			.leftJoin('site', 'site.id', 'time_entry.site_id')
			.select((eb) => [
				...entryColumns,
				'entity.name as who',
				'service.name as service',
				'u.name as workedByName',
				// A team entry names its crew (0023), and the row says who was there.
				crewNames(eb.ref('time_entry.id')).as('teamNames'),
				'site.display as site'
			])
			.where('time_entry.billable', '=', true)
			.where((eb) => notOnAnInvoice('invoice_line.time_entry_id', eb.ref('time_entry.id')))
			.orderBy('time_entry.worked_on')
			.orderBy('entity.name')
			.execute(),
		db
			.selectFrom('trip_leg')
			.innerJoin('trip', 'trip.id', 'trip_leg.trip_id')
			.leftJoin('entity', 'entity.id', 'trip_leg.entity_id')
			.leftJoin('site', 'site.id', 'trip_leg.site_id')
			.leftJoin('user as d', 'd.id', 'trip.driven_by')
			.select((eb) => [
				'trip_leg.id',
				'trip_leg.trip_id as tripId',
				'trip_leg.service_id as serviceId',
				'trip_leg.entity_id as entityId',
				'trip_leg.site_id as siteId',
				'trip_leg.miles',
				'trip_leg.seconds',
				'trip.travelled_on as travelledOn',
				'trip.driven_by as driverId',
				ridersOf(eb.ref('trip.id')).as('riders'),
				'entity.name as who',
				'site.display as site',
				'd.name as driver'
			])
			.where('trip_leg.entity_id', 'is not', null)
			.where((eb) => notOnAnInvoice('invoice_line.trip_leg_id', eb.ref('trip_leg.id')))
			.execute(),
		// Not billable, and still worth counting. An hour given away is a
		// decision, and a decision nobody can see was never made.
		db
			.selectFrom('time_entry')
			.innerJoin('service', 'service.id', 'time_entry.service_id')
			.leftJoin('entity', 'entity.id', 'time_entry.entity_id')
			.leftJoin('user as u', 'u.id', 'time_entry.worked_by')
			.leftJoin('site', 'site.id', 'time_entry.site_id')
			.select([
				'time_entry.id',
				'service.name as service',
				'entity.name as who',
				'u.name as worked_by',
				'time_entry.worked_on',
				'site.display as site',
				'time_entry.seconds'
			])
			.where('time_entry.billable', '=', false)
			.where('time_entry.worked_on', '>=', lastMonth)
			.orderBy('time_entry.worked_on', 'desc')
			.execute(),
		db.selectFrom('operator').select('ageing_alert_days as days').executeTakeFirst(),
		db
			.selectFrom('agreement_period as p')
			.innerJoin('agreement as a', 'a.id', 'p.agreement_id')
			.innerJoin('entity as e', 'e.id', 'a.entity_id')
			.innerJoin('sale_kind as k', 'k.id', 'a.sale_kind_id')
			.leftJoin('site as s', 's.id', 'a.site_id')
			.select((eb) => [
				'p.id',
				'a.id as agreement_id',
				'e.name as who',
				'k.name as kind',
				's.display as site',
				'p.period_start',
				'p.period_end',
				eb.cast<string>('p.amount', 'text').as('amount')
			])
			.where('p.given', '=', false)
			.where((eb) =>
				eb.not(
					eb.exists(
						eb
							.selectFrom('invoice_line')
							.select((eb) => eb.lit(1).as('x'))
							.whereRef('invoice_line.agreement_period_id', '=', 'p.id')
					)
				)
			)
			.orderBy('p.period_start')
			.execute()
	]);
	const [worth, legWorth, places] = await Promise.all([
		valueEntries(db, entries),
		// Its time at the head count: everyone in the vehicle.
		valueLegs(
			db,
			legs.map((l) => ({ ...l, aboard: [l.driverId, ...l.riders] }))
		),
		moneyPlaces()
	]);
	const alertDays = operator?.days ?? 30;
	const daysSince = (d: string) => Temporal.PlainDate.from(d).until(day).days;
	const hours = (seconds: number) => Ratio.of(seconds).div(3600).round(4).toFixed(4);

	// Travel inside the free radius bills nothing, so it is not to bill: it is
	// counted as not billable, by trip and client, as far back as the hours given.
	const billable = legs.filter((l) => !legWorth.get(l.id)?.free);
	const freed = legs.filter((l) => legWorth.get(l.id)?.free && l.travelledOn >= lastMonth);
	const free = [...new Set(freed.map((l) => `${l.tripId}:${l.entityId}`))].map((key) => {
		const mine = freed.filter((l) => `${l.tripId}:${l.entityId}` === key);
		const [l] = mine;
		return {
			id: key,
			trip_id: l.tripId,
			who: l.who,
			site: l.site,
			driver: l.driver,
			travelled_on: l.travelledOn,
			miles: sum(mine.map((m) => m.miles)).toFixed(2),
			hours: hours(mine.reduce((n, m) => n + (m.seconds ?? 0), 0)),
			radius: legWorth.get(l.id)!.free!
		};
	});

	const work = entries.flatMap((e) => {
		const w = worth.get(e.id)!;
		// The hours still to be asked for: a retainer has charged for any it
		// covered.
		if (w.coveredSeconds !== null && w.coveredSeconds >= e.seconds) return [];
		return [
			{
				id: e.id,
				who: e.who,
				service: e.service,
				worked_by: e.workedByName,
				crew: e.crew,
				crew_names: e.teamNames,
				worked_on: e.workedOn,
				site: e.site,
				hours: hours(e.seconds - (w.coveredSeconds ?? 0)),
				worth: w.billed?.toString() ?? null,
				heads: w.heads,
				days: daysSince(e.workedOn)
			}
		];
	});

	// Travel by the day it was driven: its miles, and its time where it was
	// recorded. One drive can carry legs for several clients, and two drives on
	// one day are one morning's driving -- so the day is the row, and the trip
	// screen is where it comes apart.
	const days = [...new Set(billable.map((l) => l.travelledOn))].sort();
	const placeNames = days.length
		? await db
				.selectFrom('trip_stop')
				.innerJoin('trip', 'trip.id', 'trip_stop.trip_id')
				.leftJoin('site', 'site.id', 'trip_stop.site_id')
				.select((eb) => [
					'trip.id as tripId',
					'trip.travelled_on as day',
					eb.fn.coalesce('site.city', 'site.label', 'trip_stop.address').as('place')
				])
				.where('trip.travelled_on', '=', (eb) => eb.fn.any(eb.val(days)))
				.execute()
		: [];
	const mileage = days.map((d) => {
		const mine = billable.filter((l) => l.travelledOn === d);
		const trips = new Set(mine.map((l) => l.tripId));
		const worths = mine.map((l) => legWorth.get(l.id)?.billed ?? null).filter((x) => x !== null);
		const named = [
			...new Set(
				placeNames
					.filter((p) => p.day === d && trips.has(p.tripId) && p.place !== null)
					.map((p) => p.place)
			)
		].sort();
		return {
			travelled_on: d,
			trips: trips.size,
			miles: sum(mine.map((l) => l.miles)).toFixed(2),
			// Hours of drive time a client caused, to bill.
			hours: hours(mine.reduce((n, l) => n + (l.seconds ?? 0), 0)),
			worth: worths.length ? sum(worths).toFixed(places) : null,
			places: named.length ? named.join(' and ') : null,
			days: daysSince(d)
		};
	});

	const charges = waiting.map((c) => ({
		...c,
		amount: Ratio.of(c.amount).round(places).toFixed(places),
		days: daysSince(c.period_start)
	}));
	const total = sumMoney(
		[...work, ...mileage].map((r) => r.worth).concat(charges.map((c) => c.amount)),
		places
	);
	const overdue =
		work.filter((w) => w.days > alertDays).length +
		mileage.filter((m) => m.days > alertDays).length +
		charges.filter((c) => c.days > alertDays).length;

	return {
		work,
		mileage,
		charges,
		given: given.map(({ seconds, ...g }) => ({ ...g, hours: hours(seconds) })),
		free,
		alertDays,
		total,
		overdue
	};
};
