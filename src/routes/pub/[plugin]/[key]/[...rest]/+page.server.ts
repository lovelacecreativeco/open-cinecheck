import { actPublic, loadPublic } from '$lib/server/public-page';

// A plugin's public page at its long address: one with a short address goes on to it (src/routes/[...short=short]).
/**
 * A page a plugin shows to anyone, by its long address. One with a short address is sent there. 404 when the
 * plugin is off or has no such page, 429 after too many looks from one network.
 */
export const load = (e) => loadPublic(e, e.params);
/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = { act: (e) => actPublic(e, e.params) };
