// Search-engine pieces for public pages that opt in (`index: true` on a plugin's public page; src/lib/plugin-api.md, "Pages
// people find"). Pure and unit-tested (tests/unit/storefront.test.ts): what a plugin says about its page is cleaned here, and
// structured data is written so that nothing in it can close the data block it sits in.
import { oneLine as line } from './text.ts';
import type { PublicHead } from './plugin-api.ts';

/** What goes into a public page's head, checked and cut to length. */
export interface CleanHead {
	title: string;
	description: string;
	canonical: string | null;
	image: string | null;
	type: 'website' | 'product';
	/** Each a full `<script type="application/ld+json">…</script>`, safe to write into the page as it is. */
	jsonLd: string[];
	noindex: boolean;
	brand: { name: string; href: string } | null;
}


/** JSON for a data block in HTML: `<`, `>` and `&` as \u escapes (no `</script>` or `<!--` can appear), and the two
 *  line separators JavaScript reads as line ends. Only plain data survives (functions and the like are dropped). */
export function jsonForHtml(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

/** A path inside `prefix` (no scheme, no `//`, no `..`, no query), or null. */
export function ownPath(v: unknown, prefix: string): string | null {
	if (typeof v !== 'string') return null;
	const p = v.trim();
	if (!p.startsWith(prefix) || p.includes('..') || /[\s?#<>"'\\]/.test(p) || p.startsWith('//')) return null;
	return p.slice(0, 500);
}

/**
 * What a page's `head` comes to: lengths capped, links kept inside the plugin's own addresses and made absolute with
 * the app's origin (none without one), structured data serialized safely.
 * @param head What the plugin's page gave. Nothing is fine.
 * @param o Whose page it is, the app's address, and the title when it gave none.
 * @returns What goes in the page's head, all of it safe to print.
 */
export function cleanHead(
	head: PublicHead | undefined | null,
	o: { plugin: string; origin: string; fallbackTitle: string; /** Is this short address one of the plugin's own? */ short?: (path: string) => boolean }
): CleanHead {
	const h = (head && typeof head === 'object' ? head : {}) as PublicHead;
	const origin = o.origin.replace(/\/+$/, '');
	const own = (v: unknown) => ownPath(v, `/pub/${o.plugin}/`) ?? (typeof v === 'string' && o.short?.(v.trim()) ? ownPath(v, '/') : null);
	const abs = (p: string | null) => (p && origin ? origin + p : null);
	const jsonLd = (Array.isArray(h.jsonLd) ? h.jsonLd : [])
		.filter((x) => x && typeof x === 'object' && !Array.isArray(x))
		.slice(0, 20)
		.map((x) => `<script type="application/ld+json">${jsonForHtml(x)}</script>`);
	return {
		title: line(h.title, 70) || o.fallbackTitle,
		description: line(h.description, 300),
		canonical: abs(own(h.canonical)),
		image: abs(ownPath(h.image, `/pub/${o.plugin}/files/`)),
		type: h.type === 'product' ? 'product' : 'website',
		jsonLd,
		noindex: h.noindex === true,
		brand: h.brand && line(h.brand.name, 80) && own(h.brand.href) ? { name: line(h.brand.name, 80), href: own(h.brand.href)! } : null
	};
}

const xml = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** /sitemap.xml: each path made absolute with the origin, escaped, at most 5,000, no repeats. */
export function sitemapXml(origin: string, entries: Array<{ path: string; lastmod?: string }>): string {
	const base = origin.replace(/\/+$/, '');
	const seen = new Set<string>();
	const urls: string[] = [];
	for (const e of entries) {
		if (seen.has(e.path) || urls.length >= 5000) continue;
		seen.add(e.path);
		urls.push(`  <url><loc>${xml(base + e.path)}</loc>${e.lastmod && /^\d{4}-\d{2}-\d{2}$/.test(e.lastmod) ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`);
	}
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}${urls.length ? '\n' : ''}</urlset>\n`;
}

/** /robots.txt: everything stays out of search except the indexable public pages installed plugins name; the sitemap
 *  is named when there is an origin and anything to list. */
export function robotsTxt(origin: string, allow: string[], sitemap: boolean): string {
	const lines = ['User-agent: *', ...allow.map((p) => `Allow: ${p}`), 'Disallow: /'];
	if (sitemap && origin) lines.push('', `Sitemap: ${origin.replace(/\/+$/, '')}/sitemap.xml`);
	return lines.join('\n') + '\n';
}
