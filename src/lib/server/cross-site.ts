// Which writes may come from another site. SvelteKit's own check lists the kinds of form it refuses; this one lists the
// only two places that take a write from elsewhere, so a new kind of form, or a new endpoint that forgets to ask, is
// refused until someone adds it here.

/** What a page elsewhere can send without the browser asking first. */
const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];
/** The API (a key, never a cookie): it takes JSON, so a form can only be a mistake. */
const WITH_KEY = /^\/api\/v1(\/|$)/;
/** Incoming posts from another system: a signature or a secret, never a sign-in. Some systems can only post a form. */
const INCOMING = /^\/in\//;

/** Does this request have to be refused? `path` is the address as the router reads it, `origin` the Origin header. */
export function fromElsewhere(o: { method: string; path: string; type: string | null; origin: string | null; own: string }): boolean {
	if (o.method === 'GET' || o.method === 'HEAD' || o.method === 'OPTIONS') return false;
	if (o.origin === o.own) return false;
	if (INCOMING.test(o.path)) return false;
	return !WITH_KEY.test(o.path) || FORM_TYPES.includes((o.type ?? '').split(';')[0].trim().toLowerCase());
}
