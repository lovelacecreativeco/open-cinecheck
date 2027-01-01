// Links to pictures as people give them (a spreadsheet's cell, the API), and the names of the sites they may come from.
// Pure: what is fetched, and when, is lib/server/picture-links.ts.

/** The most sites the list can hold. */
export const SITES_MAX = 200;

/** A site's name as it is kept and compared: small letters, without “www.”. */
export const siteName = (host: string): string => host.trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/**
 * A site as somebody typed it: `example.com`, `*.example.com`, or a whole address copied from it.
 * @param raw What was typed.
 * @returns Its name, or null when it isn't a site on the public internet (a number, a name without a dot).
 */
export function readSite(raw: string): string | null {
	const t = raw.trim().replace(/^\*\./, '');
	if (!t || t.length > 2000 || /\s/.test(t)) return null;
	const whole = /^https?:\/\//i.test(t) ? t : `https://${t}`;
	if (!URL.canParse(whole)) return null;
	const u = new URL(whole);
	const name = siteName(u.hostname);
	if (u.username || u.password || name.length > 253) return null;
	return /^[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(?=[a-z0-9-]*[a-z])[a-z0-9-]{2,}$/.test(name) && !/\.(local|localhost|internal|lan|home|arpa)$/.test(name) ? name : null;
}

/** Whether a site is on the list: one there covers itself and every name under it (`example.com` covers `images.example.com`). */
export const siteAllowed = (list: readonly string[], host: string): boolean => {
	const name = siteName(host);
	return list.some((s) => name === s || name.endsWith(`.${s}`));
};

/**
 * The addresses in one cell. Several are told apart by where the next one starts, so a comma or a space inside an
 * address stays in it.
 * @param cell What the cell holds.
 * @returns Each piece as an address to try, in order; one with no `https://` in front gets it when it looks like an address.
 */
export function linksIn(cell: string): string[] {
	return cell
		.split(/[\s,;|]+(?=https?:\/\/)/i)
		.map((x) => x.trim().replace(/[\s,;|]+$/, ''))
		.filter(Boolean)
		.map((x) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S/i.test(x) ? `https://${x}` : x));
}

/**
 * What is said beside a picture of where it came from: its site, and its address without what follows a question mark,
 * which is often a key that lets the picture out.
 * @param url The link it was fetched by.
 * @returns The words and the address; no address when it is too long to keep.
 */
export function creditFor(url: string): { text: string; url: string } {
	const u = new URL(url), from = u.origin + u.pathname;
	return { text: siteName(u.hostname), url: from.length > 500 ? '' : from };
}
