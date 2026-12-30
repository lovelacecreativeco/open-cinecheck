// Whether this page has its scripts. Every page works without them; a few controls (Copy, Print, a list that narrows as you
// type) only make sense with them, so they are drawn once this says so. The first drawing is the same as without scripts,
// and the page after it, opened by a link, has them from the start.

/** `on` is false on the server and until the page has started; the layout around every page turns it on. */
export const js = $state({ on: false });
