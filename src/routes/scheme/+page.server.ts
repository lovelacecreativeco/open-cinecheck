import { redirect } from '@sveltejs/kit';
import { safePath } from '$lib/server/sso';

// How the pages look on this device (cookies), then back where you were: the Theme picker on Your account, or in a
// public page's footer (light, dark or the device's own), and the button at the foot of the left bar (icons only, or each with its name).
/**
 * Sends the person to the home page. There is nothing to see here.
 * @throws redirect(303) to /.
 */
export const load = async () => redirect(303, '/');
/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Sets light, dark or the device's own colors on this device, or how wide the left bar is, each in a cookie.
	 * @throws redirect(303) to where the person goes next.
	 */
	default: async ({ request, cookies, url }) => {
		const f = await request.formData();
		const v = String(f.get('scheme') ?? ''), keep = { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 } as const;
		if (f.has('bar')) {
			if (f.get('bar') === 'names') cookies.set('cc_bar', 'names', keep);
			else cookies.delete('cc_bar', { path: '/' });
		} else if (v === 'light' || v === 'dark') cookies.set('cc_scheme', v, keep);
		else cookies.delete('cc_scheme', { path: '/' });
		redirect(303, safePath(String(f.get('next') ?? ''), '/'));
	}
};
