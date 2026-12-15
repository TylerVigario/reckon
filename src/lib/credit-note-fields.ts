/**
 * A CREDIT NOTE, as it is written against a sent invoice
 * (#lib/server/credit-notes): why it is given, and what it gives back of each
 * of the invoice's lines -- some or all of its price, and the tax on that. A
 * line taxed that should not have been is given back whole, its tax with it,
 * and billed again as it should have been.
 *
 * Each line gives back its own share of the invoice's tax (#lib/tax-rounding,
 * taxShares): a line given back whole gives back what is left of its share,
 * and a part of one that part of what is left, rounded as the invoice's tax
 * was, rate by rate. So the tax given back never comes to more than was
 * charged, and the last of a line given back takes what is left to the cent.
 *
 * The page and its endpoint both import this, so the page shows what it gives
 * back as a person types and the endpoint works it out again.
 *
 * ONLY THESE KEYS CAN BE WRITTEN. A field named in a request is looked up here
 * and nowhere else.
 */
import { Decimal, Ratio, sum } from './decimal.ts';
import { cap, money, parseAll, required, UUID } from './field-rules.ts';
import { taxShares, type TaxRounding } from './tax-rounding.ts';

export const CREDIT_NOTE_FIELDS = { reason: required('Why it is given.', cap(500)) };

/** Why one is voided. */
export const VOID_FIELDS = { reason: required('Why it is voided.', cap(500)) };

/**
 * A line of the invoice, and what is left of it to give back: of its price,
 * and of its share of the tax. `rate` is the rate it was billed at, "0" where
 * it was not taxed.
 */
export type Creditable = {
	id: string;
	rate: string;
	price_left: string;
	tax_left: string;
};

/** What is left of the whole invoice to give back, whatever line it is on. */
export type Room = { price: string; tax: string };

/** What a credit note gives back of one line. */
export type Credit = { invoice_line_id: string; amount: string; tax: string };

/** Where an amount on a line's row is refused: beside that row. */
export const creditOn = (lineId: string) => `credit.${lineId}`;

/**
 * The tax given back with `parts` of lines' prices: each line's part of what
 * is left of its share, in proportion to the part of what is left of its
 * price, rounded rate by rate as the invoice's tax was, and never more than
 * is left of its share. Keyed by the line's id.
 */
export function taxBack(
	parts: readonly { line: Creditable; amount: string }[],
	rounding: TaxRounding,
	places: number
): Map<string, Decimal> {
	const exact = parts.map(({ line, amount }) => ({
		key: line.id,
		rate: line.rate,
		tax: Decimal.from(line.price_left).gt('0')
			? Ratio.of(line.tax_left).mul(amount).div(line.price_left)
			: Ratio.of(0)
	}));
	const shares = taxShares(exact, rounding, places);
	const left = new Map(parts.map((p) => [p.line.id, Decimal.from(p.line.tax_left)]));
	for (const [id, t] of shares) {
		const most = left.get(id)!;
		shares.set(id, Decimal.max(Decimal.ZERO, Decimal.min(t, most)).round(places));
	}
	return shares;
}

/** What `parts` of lines' prices give back, line by line, with their tax. */
export function creditsOf(
	parts: readonly { line: Creditable; amount: string }[],
	rounding: TaxRounding,
	places: number
): Credit[] {
	const tax = taxBack(parts, rounding, places);
	return parts.map((p) => ({
		invoice_line_id: p.line.id,
		amount: Decimal.from(p.amount).toFixed(places),
		tax: tax.get(p.line.id)!.toFixed(places)
	}));
}

/**
 * A credit note as it was written: why, and what it gives back of which lines
 * -- `fields.lines` each line's id with the amount of its price typed beside
 * it. Each line once, none for more than is left of it, together no more than
 * is left of the invoice (`room`), and something given back. A row left empty
 * gives back nothing of its line.
 */
export function parseCreditNote(
	fields: Record<string, unknown>,
	lines: readonly Creditable[],
	room: Room,
	rounding: TaxRounding,
	places: number
): { value: { reason: string; credits: Credit[] } | null; errors: Record<string, string> } {
	const { values, errors } = parseAll(CREDIT_NOTE_FIELDS, fields);
	const raw = fields.lines;
	if (!Array.isArray(raw) || raw.length > 1000)
		return { value: null, errors: { ...errors, credited: 'Expected the lines it gives back.' } };
	const byId = new Map(lines.map((l) => [l.id, l]));
	const parts: { line: Creditable; amount: string }[] = [];
	for (const r of raw as unknown[]) {
		const row = r as Record<string, unknown> | null;
		const id = row && typeof row === 'object' ? row.invoice_line_id : undefined;
		const amount = row && typeof row === 'object' ? row.amount : undefined;
		if (typeof id !== 'string' || !UUID.test(id) || typeof amount !== 'string')
			return {
				value: null,
				errors: { ...errors, credited: 'Expected a line and an amount for each.' }
			};
		const key = creditOn(id);
		const v = amount.trim();
		if (v === '') continue;
		const line = byId.get(id);
		if (!line) {
			errors.credited =
				'A line it gives back is no longer there to give back. Open the page again.';
			continue;
		}
		if (parts.some((p) => p.line.id === id)) {
			errors[key] = 'Each line once.';
			continue;
		}
		const parsed = money(v);
		if (!parsed.ok) errors[key] = parsed.why;
		else if (Decimal.from(v).isZero()) continue;
		else if (Decimal.from(v).gt(line.price_left)) errors[key] = 'More than is left of it.';
		else parts.push({ line, amount: v });
	}
	if (!Object.keys(errors).length && !parts.length)
		errors.credited = 'Something to give back, on a line.';
	if (Object.keys(errors).length) return { value: null, errors };
	if (sum(parts.map((p) => p.amount)).gt(room.price))
		return { value: null, errors: { credited: 'Together, more than the invoice has left.' } };
	const credits = creditsOf(parts, rounding, places);
	if (sum(credits.map((c) => c.tax)).gt(room.tax))
		return { value: null, errors: { credited: 'Together, more tax than the invoice has left.' } };
	return { value: { reason: String(values.reason), credits }, errors: {} };
}

/** What credits come to: of the price, of the tax, and the two together. */
export function creditTotals(credits: readonly Credit[], places: number) {
	const price = sum(credits.map((c) => c.amount));
	const tax = sum(credits.map((c) => c.tax));
	return {
		price: price.toFixed(places),
		tax: tax.toFixed(places),
		total: price.add(tax).toFixed(places)
	};
}
