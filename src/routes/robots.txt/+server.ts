import { indexablePaths } from '$lib/server/plugins';
import { ownGearList, readHome } from '$lib/server/site';
import { robotsTxt } from '$lib/seo';

// Everything stays out of search (staff pages are behind sign-in anyway) except the home page and the public pages installed plugins
// mark indexable (a shop), which /sitemap.xml lists. At the root because that is the only place crawlers look.
/**
 * What search engines may read: the home page, the gear list and the shop’s pages while each is on, and nothing
 * else.
 */
export const GET = async () => {
	// Pictures of gear go with the shop's pages (a product's picture), so they are allowed whenever a shop is.
	const shop = await indexablePaths();
	const home = (await readHome()).on;
	const allow = [...(home ? ['/$'] : []), ...((await ownGearList()) ? ['/gear'] : []), ...shop, ...(shop.length || home ? ['/pictures/'] : [])];
	const origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '');
	return new Response(robotsTxt(origin, allow, allow.length > 0), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
};
