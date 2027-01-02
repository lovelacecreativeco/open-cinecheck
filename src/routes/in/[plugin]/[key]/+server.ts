import { error } from '@sveltejs/kit';
import { enabledPlugins, pluginDb } from '$lib/server/plugins';
import { coreFor } from '$lib/server/plugin-core';
import { sameApp } from '$lib/addresses';
import { readSettings } from '$lib/server/settings';
import { readCapped } from '$lib/server/body';
import { allowFrom } from '$lib/server/rate';

// Posts from other services (src/lib/plugin-api.md, "Incoming posts"): a payment confirmation, inbound mail. No sign-in:
// the plugin checks the sender's signature on the raw body before it believes anything.
const MAX_BODY = 1_000_000;

/**
 * Hands the post to the plugin with its raw body, since that is what a signature is made over. A plugin that fails
 * is a 500, so the sender tries again.
 */
async function handle(event: Parameters<import('./$types').RequestHandler>[0]) {
	const { plugin, key } = event.params;
	if (!allowFrom(`in:${plugin}`, event.getClientAddress(), 120, 60_000)) return new Response('Too many requests', { status: 429 });
	const on = (await enabledPlugins()).find((p) => p.plugin.id === plugin);
	const h = on?.plugin.incoming && Object.hasOwn(on.plugin.incoming, key) ? on.plugin.incoming[key] : undefined;
	if (!on || typeof h !== 'function') error(404, 'Not found');
	const len = Number(event.request.headers.get('content-length') ?? 0);
	if (len > MAX_BODY) return new Response('Too large', { status: 413 });
	const body = event.request.method === 'GET' ? '' : await readCapped(event.request, MAX_BODY);
	if (body === null) return new Response('Too large', { status: 413 });
	const p = await readSettings();
	try {
		const out = await h({
			db: pluginDb(),
			core: coreFor(null),
			settings: on.settings,
			url: event.url,
			rest: '',
			now: new Date(),
			zone: p.timeZone,
			terms: { ...p.terms },
			program: p.name,
			method: event.request.method,
			body,
			headers: Object.fromEntries([...event.request.headers].map(([k, v]) => [k.toLowerCase(), v]))
		});
		if (out.location && (sameApp(out.location) || /^https:\/\//.test(out.location))) return new Response(null, { status: 303, headers: { location: out.location, 'cache-control': 'no-store' } });
		return new Response(out.body ?? '', { status: out.status, headers: { 'content-type': out.type ?? 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
	} catch (e) {
		console.error(`[plugin ${plugin}] incoming "${key}" failed: ${(e as Error).message}`);
		return new Response('Error', { status: 500 });
	}
}

/** Where other services send word to a plugin: a payment made, a message pressed. */
export const POST = handle;
/** Where other services send word to a plugin: a payment made, a message pressed. */
export const GET = handle;
