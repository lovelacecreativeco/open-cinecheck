import { apiRequest } from '$lib/server/plugins';
import { networkKey } from '$lib/server/public-context';
import { readCapped } from '$lib/server/body';
import type { RequestHandler } from './$types';

// The REST API's door (opencinecheck.com/docs/developers/api). The core only passes the request on to the installed plugin that answers it
// (the API plugin): keys, scopes, limits and every endpoint are the plugin's. No sign-in cookie is read, so a
// browser's session can never act here. Another site's page can read an answer only when that plugin says so: for a website
// key, from a site it is for (opencinecheck.com/docs/developers/shop-api).
const MAX_BODY = 1_000_000;
/** Adding a picture of gear, or a customer's certificate: 3 MB of it, written as base64. */
const MAX_PICTURE = 4_500_000;
const ALLOWED_HEADERS = /^(allow|retry-after|www-authenticate|x-ratelimit-[a-z]+|vary|access-control-(allow-origin|allow-methods|allow-headers|expose-headers|max-age))$/;

// An answer with no body at all (202 to a notification) has none, not "null".
const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
	new Response(body === undefined ? null : JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }
	});

/**
 * One request to the API, whatever its method. The size is checked before the body is read, and only the headers
 * named above go out.
 */
const handle: RequestHandler = async (event) => {
	const picture = event.request.method === 'POST' && /^((kit-)?models\/\d+\/pictures|shop\/checkout|shop\/me\/certificates)\/?$/.test(event.params.path ?? '');
	const most = picture ? MAX_PICTURE : MAX_BODY;
	const large = () =>
		json(413, { error: { code: 'too_large', message: picture ? 'The body is over 4.5 MB. The picture or file in it may be up to 3 MB.' : 'The body is over 1 MB. Send less at once.' } });
	if (Number(event.request.headers.get('content-length') ?? 0) > most) return large();
	const body = event.request.method === 'GET' || event.request.method === 'HEAD' ? '' : await readCapped(event.request, most);
	if (body === null) return large();
	let address: string;
	try {
		address = event.getClientAddress();
	} catch {
		address = 'unknown';
	}
	try {
		const out = await apiRequest(
			{
				method: event.request.method,
				path: event.params.path ?? '',
				query: event.url.searchParams,
				headers: Object.fromEntries([...event.request.headers].map(([k, v]) => [k.toLowerCase(), v])),
				body,
				network: networkKey(address)
			},
			event.url.origin
		);
		if (!out) return json(404, { error: { code: 'api_off', message: 'The API isn’t switched on. An administrator installs the API plugin under Settings → Plugins.' } });
		const headers: Record<string, string> = {};
		for (const [k, v] of Object.entries(out.headers ?? {})) if (ALLOWED_HEADERS.test(k.toLowerCase())) headers[k.toLowerCase()] = String(v).slice(0, 300);
		const status = Number.isInteger(out.status) && out.status >= 200 && out.status <= 599 ? out.status : 500;
		return json(status, out.json, headers);
	} catch (e) {
		console.error(`[api] ${event.request.method} /api/v1/${event.params.path ?? ''} failed: ${(e as Error).message}`);
		return json(500, { error: { code: 'server_error', message: 'The server couldn’t finish this request. Try again; if it keeps happening, an administrator can read the server’s log.' } });
	}
};

/**
 * Reads through the API. Every method goes through `handle`; the API plugin decides what an address means.
 * @returns JSON in every case, refusals too: 404 `api_off` while the plugin isn't installed, 413 `too_large` for a
 * body over the limit.
 */
export const GET = handle;
/** Adds or does something through the API. See GET. */
export const POST = handle;
/** Replaces something through the API. See GET. */
export const PUT = handle;
/** Changes parts of something through the API. See GET. */
export const PATCH = handle;
/** Removes something through the API. See GET. */
export const DELETE = handle;
/** A browser asks whether another site's page may send a request: 204 with who may, or 403. See GET. */
export const OPTIONS = handle;
