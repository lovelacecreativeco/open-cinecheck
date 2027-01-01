// Settings → Pictures from links: the sites pictures may be fetched from when a spreadsheet (or a program with an API
// key) gives a link to one, what waits for a site, and what couldn't be fetched. The queue is server/picture-links.ts.
import { fail, redirect } from '@sveltejs/kit';
import { int } from '$lib/server/forms';
import { requirePerm } from '$lib/server/roles';
import { cut, moreOf } from '$lib/server/more';
import { allowSites, dropSite, fetchSoon, forgetLinks, linksDue, linksStand, pictureLinks, pictureSites, retryLinks } from '$lib/server/picture-links';

const HERE = '/admin/settings/pictures';
/** Starts on what can go now, then shows the page again. */
const back = async (what: string) => {
	if (await linksDue()) fetchSoon();
	redirect(303, `${HERE}?${what}`);
};

/**
 * The allowed sites, and how the queue stands.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings');
	const stand = await linksStand();
	const more = moreOf(url, stand.failed);
	const failed = stand.failed ? await pictureLinks({ state: 'failed', limit: more.shown }) : [];
	const sites = cut(url, await pictureSites(), 'more-sites'), held = cut(url, stand.held, 'more-held');
	return {
		sites: sites.rows, moreSites: sites.more, held: held.rows, moreHeld: held.more, going: stand.going, more,
		failed: failed.map((l) => ({ ...l, href: l.model_id ? `/admin/models/${l.model_id}` : `/admin/kits/models/${l.kit_model_id}` }))
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Allows one or more sites. Links that waited for one go.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/pictures?added=<links that go now>.
	 */
	allow: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const site = String((await request.formData()).get('site') ?? '');
		const r = await allowSites(site, locals.staff!.id);
		if (!r.ok) return fail(400, { error: r.message, site });
		await back(`added=${r.released}`);
	},
	/**
	 * Takes a site off the list. Pictures already here stay.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/pictures?removed=1.
	 */
	remove: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		await dropSite(String((await request.formData()).get('site') ?? ''), locals.staff!.id);
		await back('removed=1');
	},
	/**
	 * Tries again: one link (`link`), or every one that couldn't be fetched.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/pictures?again=<how many>.
	 */
	again: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		await back(`again=${await retryLinks(int(await request.formData(), 'link'))}`);
	},
	/**
	 * Gives up on links: one (`link`), those waiting for a site (`site`), or every one that couldn't be fetched.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/pictures?forgot=<how many>.
	 */
	forget: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData(), id = int(f, 'link'), site = String(f.get('site') ?? '');
		await back(`forgot=${await forgetLinks(id ? { id } : site ? { site } : { failed: true })}`);
	}
};
