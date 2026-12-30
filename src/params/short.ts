import { TAKEN } from '$lib/home';
import { STAFF_PAGES } from '$lib/addresses';

/** An address outside the app's own (/gear, /cart/checkout): a plugin may have it as a short one. */
export const match = (path: string) => path !== '' && ![...TAKEN, ...STAFF_PAGES].includes(path.split('/')[0]);
