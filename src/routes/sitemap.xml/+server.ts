import { error } from '@sveltejs/kit';
import { sitemapEntries } from '$lib/server/plugins';
import { publicContext } from '$lib/server/public-context';
import { allowFrom } from '$lib/server/rate';
import { ownGearList, readHome } from '$lib/server/site';
import { sitemapXml } from '$lib/seo';

// Installed plugins' indexable pages (their `sitemap`), absolute with ORIGIN. At the root: a sitemap covers only
// addresses under its own folder, and search engines look for it here (robots.txt names it).
/**
 * The public pages, for search engines.
 * @throws error(429) after too many tries.
 */
export const GET = async ({ url, getClientAddress }) => {
	if (!allowFrom('sitemap', getClientAddress(), 30, 60_000)) error(429, 'Too many requests. Wait a minute and try again.');
	const origin = (process.env.ORIGIN ?? url.origin).replace(/\/+$/, '');
	const entries = await sitemapEntries((p, settings) => publicContext(p.id, settings, url, ''));
	if (await ownGearList()) entries.unshift({ path: '/gear' });
	if ((await readHome()).on) entries.unshift({ path: '/' });
	return new Response(sitemapXml(origin, entries), { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
};
