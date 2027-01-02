import { redirect } from '@sveltejs/kit';
import { columnsCookie, keepColumns } from '$lib/list';
import { safeNext } from '$lib/server/sso';

// "Columns" over a list: which ones it shows on this device (a cookie), then back to the list as it was.
/**
 * Sends the person to Home. There is nothing to see here.
 * @throws redirect(303) to /admin.
 */
export const load = async () => redirect(303, '/admin');
/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Keeps which columns a list shows on this device: `list` is its name, `usual` and `other` every column it has, `col` the ticked
	 * ones. `reset` puts the usual ones back.
	 * @throws redirect(303) to where the person goes next.
	 */
	default: async ({ request, cookies, url }) => {
		const f = await request.formData(), list = String(f.get('list') ?? '');
		if (/^[a-z][a-z0-9_-]{0,80}$/.test(list)) {
			const name = columnsCookie(list), all = (k: string) => f.getAll(k).map(String).slice(0, 80);
			const kept = f.has('reset') ? '' : keepColumns(new Map([...all('usual').map((k): [string, boolean] => [k, true]), ...all('other').map((k): [string, boolean] => [k, false])]), new Set(all('col')), cookies.get(name));
			if (kept) cookies.set(name, kept, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
			else cookies.delete(name, { path: '/' });
		}
		redirect(303, safeNext(String(f.get('back') ?? '')));
	}
};
