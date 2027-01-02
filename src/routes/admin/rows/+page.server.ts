import { redirect } from '@sveltejs/kit';
import { sizeOf } from '$lib/more';
import { ROWS_COOKIE } from '$lib/server/more';
import { safeNext } from '$lib/server/sso';

// "At a time: 10 25 50 100" under a long list: how many rows lists show, on this device (a cookie), then back to the
// list from its start.
/**
 * Sends the person to Home. There is nothing to see here.
 * @throws redirect(303) to /admin.
 */
export const load = async () => redirect(303, '/admin');
/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Sets how many rows long lists show on this device, in a cookie.
	 * @throws redirect(303) to where the person goes next.
	 */
	default: async ({ request, cookies, url }) => {
		const f = await request.formData();
		cookies.set(ROWS_COOKIE, String(sizeOf(String(f.get('rows') ?? ''))), { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
		redirect(303, safeNext(String(f.get('back') ?? '')));
	}
};
