import { error, isHttpError, type RequestEvent } from '@sveltejs/kit';
import { askOf, telOf } from '$lib/home';
import { lower } from '$lib/terms';
import { findGear, kindsOf, publicGear } from '$lib/server/gear-list';
import { cut } from '$lib/server/more';
import { actPublic, askedAt, limitPublic, loadPublic } from '$lib/server/public-page';
import { readSettings } from '$lib/server/settings';
import { frontOf, ownGearList, readHome } from '$lib/server/site';

/** The program's own list of gear, for one without a shop. */
async function gearList({ url, cookies, getClientAddress, setHeaders }: Pick<RequestEvent, 'url' | 'cookies' | 'getClientAddress' | 'setHeaders'>) {
	limitPublic(getClientAddress, 'gear', true);
	const [p, h, site, gear] = await Promise.all([readSettings(), readHome(), frontOf({ url, cookies }), publicGear()]);
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80), asked = url.searchParams.get('kind') ?? '';
	const kinds = kindsOf(gear), kind = kinds.some((k) => k.value === asked) ? asked : '';
	const found = findGear(gear, q, kind), { rows, more } = cut(url, found);
	setHeaders({ 'cache-control': 'private, no-cache' });
	return {
		site, brand: { name: p.name, href: '/' },
		list: {
			title: p.terms.gear, lead: `What you can borrow at the ${lower(p.terms.room)}.`, ask: askOf(h, p.terms), mail: h.email, tel: h.phone ? telOf(h.phone) : null, q, kind,
			kinds: kinds.map(({ value, label }) => ({ value, label })), all: gear.length, found: found.length, items: rows, more
		}
	};
}

// Short public addresses (/gear, /cart, /account): the page of the installed plugin that names it (`addresses`), or the
// program's own gear list. What isn't here still has the menu on top, so a visitor with a full cart isn't stranded.
/**
 * The short public addresses (`/gear`, `/packages`, `/cart`, `/about`, `/locations`, `/account`): the page of the
 * installed plugin that names it, or the program's own list of gear at `/gear`. 404 when nothing has it.
 * @throws an error() with the reason.
 */
export const load = async (e) => {
	try {
		if (/^\/gear\/?$/.test(e.url.pathname) && (await ownGearList())) return await gearList(e);
		return await loadPublic(e, await askedAt(e.url.pathname));
	} catch (x) {
		if (isHttpError(x) && x.status !== 429) error(x.status, x.body.message, { ...x.body, site: await frontOf(e) });
		throw x;
	}
};
/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = { act: async (e) => actPublic(e, await askedAt(e.url.pathname)) };
