import { error } from '@sveltejs/kit';
import { enabledPlugins } from '$lib/server/plugins';
import { publicContext } from '$lib/server/public-context';
import { allowFrom } from '$lib/server/rate';
import { fileResponse } from '$lib/server/file-response';
import type { RequestHandler } from './$types';

// A plugin's file anyone with the link may download (src/lib/plugin-api.md, "Public files"): the borrower's PDF of their
// invoice. No one is signed in; the address carries its own proof (a token). Rate-limited like public pages, 404
// while the plugin is off or for an address that leads nowhere.
/**
 * A file a plugin gives the public: an invoice by its private link, a picture in the shop.
 * @throws error(404) when there is no such thing; error(429) after too many tries; error(500) when it couldn’t be
 * made.
 */
export const GET: RequestHandler = async ({ params, url, getClientAddress, cookies }) => {
	const on = (await enabledPlugins()).find((p) => p.plugin.id === params.plugin);
	// A shop's photos (keys it names in `indexFiles`) are many to a page: a looser limit than private files.
	const open = !!on?.plugin.indexFiles?.includes(params.key);
	if (!allowFrom(`pubfile${open ? 'open' : ''}:${params.plugin}`, getClientAddress(), open ? 600 : 30, 60_000)) error(429, 'Too many requests. Wait a minute and try again.');
	const files = on?.plugin.publicFiles;
	const make = files && Object.hasOwn(files, params.key) ? files[params.key] : undefined;
	if (!on || !make) error(404, 'There is no such file.');
	let out;
	try {
		// The plugin's own cookies come too (a customer portal's session decides whose file it is).
		out = await make(await publicContext(on.plugin.id, on.settings, url, params.rest, cookies, getClientAddress()));
	} catch (e) {
		console.error(`[plugin ${on.plugin.id}] public file "${params.key}" failed: ${(e as Error).message}`);
		error(500, 'This file couldn’t be made. Try again later.');
	}
	if ('missing' in out) error(404, String(out.missing).slice(0, 200));
	const name = String(out.filename).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || 'download.pdf';
	return fileResponse(out, name, url.searchParams.get('view') === '1');
};
