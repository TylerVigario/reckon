/**
 * THE CLIENT'S LINK (0028): /invoice/<token>, which opens one sent invoice
 * without signing in, and /credit-note/<token>, one credit note. The token is
 * 32 random bytes, written in base64url, so a link cannot be guessed or
 * counted towards; it is the whole of what lets the page open, so nothing else
 * about the invoice or the credit note is in it.
 */

/** The pages a link opens, and the data SvelteKit fetches for them: nothing wider. */
export const CLIENT_PAGE = /^\/(invoice|credit-note)\/[A-Za-z0-9_-]{20,64}(\/__data\.json)?$/;

/**
 * Where a link reckon emails opens (#lib/server/links): a page of its own,
 * whoever is signed in, as sign-in is.
 */
export const LINK_PAGE = /^\/link(\/__data\.json)?$/;

/** The link to an invoice, on the origin the request came in on. */
export const clientLink = (origin: string, token: string) => `${origin}/invoice/${token}`;

/** The link to a credit note, on the origin the request came in on. */
export const creditNoteLink = (origin: string, token: string) => `${origin}/credit-note/${token}`;
