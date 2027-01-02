// What the changing parts of an address may be (SvelteKit's param matchers).
import { defineParams } from '@sveltejs/kit/params';
import { TAKEN } from '$lib/home';
import { STAFF_PAGES } from '$lib/addresses';

/** The kinds of part a folder of src/routes may ask for, as `[name=kind]`. */
export const params = defineParams({
	/** An address outside the app's own (/gear, /cart/checkout): a plugin may have it as a short one. */
	short: (path) => (path !== '' && ![...TAKEN, ...STAFF_PAGES].includes(path.split('/')[0]) ? path : undefined)
});
