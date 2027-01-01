import { readSettings } from '$lib/server/settings';
import { bellFor, enabledPlugins, waitingFor } from '$lib/server/plugins';
import { guideLinks, menuLinks } from '$lib/server/left-bar';
import { readHome } from '$lib/server/site';
import { sourceUrl } from '$lib/server/source';
import { sql } from 'kysely';
import { all } from '$lib/server/db';
import { tintsFor } from '$lib/tints';

/** Each category's own color, oldest first, so adding one never changes another's. */
const categoryTints = async () => tintsFor((await all<{ name: string }>(sql`SELECT name FROM categories ORDER BY id LIMIT 200`)).map((c) => c.name));

/** What every page needs: the program's name, colors and words, who is signed in, and what the menu shows them. */
export const load = async ({ locals, url, cookies }) => {
	const s = await readSettings(), inside = !!locals.staff && !locals.kiosk;
	return {
		front: inside && (await readHome()).on, source: sourceUrl(), program: {
			name: s.name, hasLogo: s.hasLogo, logoClear: s.logoClear, logoAlt: s.logoAlt, look: s.look
		}, timeZone: s.timeZone, terms: s.terms, shop: s.template === 'rental',
		demo: locals.demo ?? null, staff: locals.staff, kiosk: locals.kiosk, kioskHome: locals.kioskHome, path: url.pathname, search: url.search, scheme: cookies.get('cc_scheme') ?? 'device', bar: cookies.get('cc_bar') === 'names', folds: cookies.get('cc_menu') ?? '',
		menu: locals.staff ? await menuLinks(locals.staff, s) : [], guides: inside ? guideLinks() : [],
		scanWays: locals.staff
			? (await enabledPlugins()).filter((p) => p.plugin.scanWay).map((p) => ({ plugin: p.plugin.id, label: p.plugin.scanWay! }))
			: [], waiting: inside ? await waitingFor(locals.staff!) : [], tints: locals.staff ? await categoryTints() : undefined, bell: inside ? await bellFor(locals.staff!) : null
	};
};
