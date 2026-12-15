import type { RouteId } from '$app/types';
import { everyWord } from './every-word.ts';
import type { Access } from './server/db/database.ts';

/**
 * WHAT EACH PERSON CAN REACH (0031), apart from what they are paid as.
 *
 * Full is everything, and the only level that bills or pays. Field is the work
 * someone does and what they are paid for it: their own time and trips, team
 * work and trips they were on, lines added to a draft, the clients and sites
 * they work at, and their own pay, to read. A level is set on each person, by
 * someone with Full; someone new starts with Field, and the database keeps one
 * active person on Full.
 */
export const ACCESS = everyWord<Access>()(['full', 'field']);
export type { Access };

/** Each level as a person is told it: in brief, and in full where it is chosen. */
export const ACCESS_WORDS: Record<Access, { label: string; reach: string; detail: string }> = {
	full: {
		label: 'Full',
		reach: 'Everything, and the only level that bills or pays',
		detail:
			'Anyone’s time and trips; clients and sites, and changing them; invoices, from drafts to payments; agreements, prices and the catalogue; everyone’s pay, and paying people; reports, the team, settings and tax.'
	},
	field: {
		label: 'Field',
		reach: 'Their own work, and what they are paid for it',
		detail:
			'Their own time and trips, and team work and trips they were on; clients and sites, to work at; lines added to a draft, and changing the ones they added; their own pay, to read.'
	}
};

/** Who a route is for: anyone, signed in or not, or someone with this level or more. */
export type Reach = 'open' | Access;

/**
 * EVERY ROUTE, AND WHO REACHES IT. hooks.server.ts refuses whatever someone's
 * level does not reach, before the route runs: an endpoint with a 403 problem
 * document, and a screen by turning it away to /refused. Typed against the
 * app's own route list, so a route added without a line here does not
 * typecheck, and nothing is reachable by leaving it out.
 *
 * A route Field reaches is also scoped where it runs: their own entries and
 * trips, the lines they added, drafts and nothing sent, no prices, nobody
 * else's pay. This says only who may ask.
 *
 * Shared with the screens, so a link is offered only where it opens.
 */
export const REACH = {
	// What the sign-in page needs, the client's link to a sent invoice or a
	// credit note -- one page, opened by a token nobody can guess, showing that
	// alone -- and where a link reckon emailed opens, by a code nobody can guess.
	'/login': 'open',
	'/link': 'open',
	'/manifest.webmanifest': 'open',
	'/operator/logo': 'open',
	'/invoice/[token]': 'open',
	'/credit-note/[token]': 'open',

	// The shell, and what anyone signed in does to their own session and device.
	'/': 'field',
	'/refused': 'field',
	'/more': 'field',
	'/profile': 'field',
	'/profile/passkeys': 'field',
	'/profile/security-log': 'field',
	'/logout': 'field',
	'/api/device': 'field',
	'/api/reachable': 'field',
	'/api/offline': 'field',
	// Their own zone and how figures read; who is paid as what, and access, are Full's.
	'/api/people/[id]': 'field',

	// Their own time, and team work they were on.
	'/timesheet': 'field',
	'/timesheet/[id]': 'field',
	'/timesheet/all': 'field',
	'/timesheet/manual': 'field',
	'/timesheet/start': 'field',
	'/api/time': 'field',
	'/api/time/[id]': 'field',
	'/api/time/[id]/put-on': 'full',

	// Trips they drove.
	'/trips': 'field',
	'/trips/[id]': 'field',
	'/trips/[id]/change': 'field',
	'/trips/new': 'field',
	'/trips/driving': 'field',
	'/api/trips': 'field',
	'/api/trips/[id]': 'field',
	'/api/trips/[id]/put-on': 'full',
	'/api/trips/route': 'field',
	'/api/trips/worth': 'field',

	// Drafts, and the lines they add to one.
	'/invoices': 'field',
	'/invoices/[id]': 'field',
	'/invoices/[id]/add': 'field',
	'/invoices/[id]/lines/[line]': 'field',
	'/invoices/[id]/lines/[line]/change': 'field',
	'/invoices/[id]/lines/[line]/receipt': 'field',
	// And a line of theirs refused for a draft that has since gone out, fixed
	// on the phone's own screen for it: the line is theirs, and the draft's
	// number and client what they typed it for.
	'/invoices/on-phone/add': 'field',
	'/api/lines': 'field',
	'/api/lines/[id]': 'field',
	'/api/lines/[id]/restore': 'field',

	// The clients and sites they work at, to read.
	'/clients': 'field',
	'/clients/contacts': 'field',
	'/clients/contacts/[id]': 'field',
	'/clients/[id]': 'field',
	'/clients/[id]/contacts': 'field',
	'/clients/[id]/sites': 'field',
	'/clients/[id]/sites/[site]': 'field',
	'/clients/[id]/sites/[site]/contacts': 'field',
	'/clients/[id]/sites/[site]/tax': 'field',

	// Their own pay, to read.
	'/reports/pay/[person]': 'field',
	'/reports/pay/[person]/paid': 'field',
	'/reports/pay/payments/[id]': 'field',

	// Everything else: billing, pay, prices, the catalogue, people and settings.
	'/invoices/new': 'full',
	'/invoices/on-phone': 'full',
	'/invoices/ready': 'full',
	'/invoices/[id]/send': 'full',
	'/invoices/[id]/lines/[line]/history': 'full',
	'/api/drafts': 'full',
	'/api/invoices/[id]/send': 'full',
	'/invoices/[id]/credit': 'full',
	'/api/invoices/[id]/credit-notes': 'full',
	'/credit-notes/[id]': 'full',
	'/api/credit-notes/[id]/void': 'full',
	'/unbilled': 'full',
	'/clients/new': 'full',
	'/api/clients': 'full',
	'/clients/[id]/details': 'full',
	'/clients/[id]/sites/new': 'full',
	'/api/clients/[id]': 'full',
	'/api/clients/[id]/sites': 'full',
	'/api/clients/[id]/sites/[site]': 'full',
	'/api/clients/[id]/sites/[site]/contacts': 'full',
	'/api/clients/[id]/sites/[site]/area': 'full',
	'/clients/[id]/contacts/new': 'full',
	'/api/clients/[id]/contacts': 'full',
	'/clients/[id]/exemptions/new': 'full',
	'/api/clients/[id]/exemptions': 'full',
	'/api/clients/[id]/exemptions/[exemption]': 'full',
	'/api/clients/[id]/exemptions/[exemption]/end': 'full',
	'/clients/[id]/payments/new': 'full',
	'/clients/[id]/payments/[payment]': 'full',
	'/api/clients/[id]/payments': 'full',
	'/api/clients/[id]/payments/[payment]': 'full',
	'/api/contacts/[id]': 'full',
	'/api/sites/drive': 'full',
	'/api/address': 'full',
	'/catalogue': 'full',
	'/catalogue/agreements': 'full',
	'/catalogue/agreements/[id]': 'full',
	'/catalogue/agreements/[id]/charged': 'full',
	'/catalogue/agreements/[id]/pay': 'full',
	'/catalogue/agreements/[id]/terms': 'full',
	'/catalogue/agreements/new': 'full',
	'/catalogue/counts': 'full',
	'/catalogue/counts/[id]': 'full',
	'/catalogue/counts/on-phone': 'full',
	'/catalogue/materials': 'full',
	'/catalogue/materials/[id]': 'full',
	'/catalogue/materials/[id]/adjustments': 'full',
	'/catalogue/materials/[id]/details': 'full',
	'/catalogue/materials/[id]/history': 'full',
	'/catalogue/receipts': 'full',
	'/catalogue/receipts/[id]': 'full',
	'/catalogue/receipts/[id]/file': 'full',
	'/catalogue/receipts/new': 'full',
	'/api/agreements': 'full',
	'/api/agreements/[id]': 'full',
	'/api/agreements/[id]/coverage/[service]': 'full',
	'/api/agreements/[id]/charges/[period]/give': 'full',
	'/api/agreements/[id]/charges/[period]/put-on': 'full',
	'/catalogue/services': 'full',
	'/catalogue/services/[id]': 'full',
	'/catalogue/services/[id]/details': 'full',
	'/catalogue/services/[id]/history': 'full',
	'/catalogue/services/[id]/pay': 'full',
	'/catalogue/services/new': 'full',
	'/api/counts': 'full',
	'/api/receipts': 'full',
	'/api/counts/[id]': 'full',
	'/api/counts/[id]/apply': 'full',
	'/api/counts/[id]/lines/[material]': 'full',
	'/api/materials/[id]': 'full',
	'/api/materials/[id]/adjustments': 'full',
	'/api/materials/[id]/price': 'full',
	'/api/services': 'full',
	'/api/services/[id]': 'full',
	'/api/services/[id]/prices': 'full',
	'/api/services/[id]/prices/[price]': 'full',
	'/api/services/[id]/rules': 'full',
	'/api/services/[id]/rules/[rule]': 'full',
	'/reports': 'full',
	'/reports/pay': 'full',
	'/reports/retainers': 'full',
	'/reports/non-billable': 'full',
	'/reports/sales-tax': 'full',
	'/reports/sales-tax/[state]/returns/new': 'full',
	'/reports/sales-tax/[state]/payments/new': 'full',
	'/api/sales-tax/[state]/returns': 'full',
	'/api/sales-tax/[state]/returns/[id]': 'full',
	'/api/sales-tax/[state]/payments': 'full',
	'/api/sales-tax/[state]/payments/[id]': 'full',
	'/reports/schedule-a': 'full',
	'/api/pay': 'full',
	'/team': 'full',
	'/team/new': 'full',
	'/team/[id]': 'full',
	'/team/[id]/passkeys': 'full',
	'/team/[id]/security-log': 'full',
	'/team/roles': 'full',
	'/team/security-log': 'full',
	'/settings': 'full',
	'/settings/business': 'full',
	'/settings/brand': 'full',
	'/settings/region': 'full',
	'/settings/integrations': 'full',
	'/settings/invoicing': 'full',
	'/settings/pricing': 'full',
	'/settings/tax': 'full',
	'/settings/tax/[state]': 'full',
	'/settings/tax/[state]/new': 'full',
	'/settings/tax/[state]/[area]': 'full',
	'/settings/tax/kinds/new': 'full',
	'/settings/tax/kinds/[kind]': 'full',
	'/settings/travel': 'full',
	'/settings/vehicles': 'full',
	'/settings/vehicles/[id]': 'full',
	'/settings/vehicles/new': 'full',
	'/settings/units': 'full',
	'/api/settings': 'full',
	'/api/settings/radius': 'full',
	'/api/settings/radius/[id]': 'full',
	'/api/settings/tax/[state]': 'full',
	'/api/settings/tax/[state]/areas': 'full',
	'/api/settings/tax/[state]/areas/[area]': 'full',
	'/api/settings/tax/[state]/areas/[area]/confirm': 'full',
	'/api/settings/tax/[state]/areas/[area]/rates/[from]': 'full',
	'/api/settings/tax/[state]/kinds/[kind]': 'full',
	'/api/settings/tax/kinds': 'full',
	'/api/settings/tax/kinds/[kind]': 'full',
	'/api/people': 'full',
	'/api/people/[id]/link': 'full',
	'/api/people/[id]/passkeys': 'full',
	'/api/people/[id]/passkeys/[passkey]': 'full',
	'/api/people/[id]/invitation': 'full',
	'/api/people/[id]/email-change': 'full',
	'/api/roles': 'full',
	'/api/roles/[id]': 'full',
	'/api/units': 'full',
	'/api/units/[id]': 'full',
	'/api/vehicles': 'full',
	'/api/vehicles/[id]': 'full'
} as const satisfies Record<RouteId, Reach>;

/** Whether someone with `access` reaches what a route needs. */
export const reaches = (access: Access, need: Reach) =>
	need === 'open' || need === 'field' || access === 'full';

/** Whether someone with `access` reaches a route: what the screens ask before offering a link. */
export const opens = (access: Access | null | undefined, route: RouteId) =>
	access ? reaches(access, REACH[route]) : REACH[route] === 'open';
