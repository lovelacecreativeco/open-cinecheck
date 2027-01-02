import { error } from '@sveltejs/kit';
import { cleanBlocks } from '$lib/server/blocks-clean';
import { laterBlocks, pageFor } from '$lib/server/plugin-page';
import { pluginRole } from '$lib/permissions';
import type { RequestHandler } from './$types';

// A chart its page left for later (src/lib/plugin-api.md, `later`): the page opens first, then asks for its charts here, one
// after another as they come near the screen. The same people may read it as may open the page.
/**
 * One chart of a plugin’s page. The page opens first and then asks for its charts here, one after another, so that
 * several big questions never reach the database at once.
 * @throws error(403) when this person may not; error(404) when there is no such thing; error(500) when it couldn’t
 * be made.
 */
export const GET: RequestHandler = async (event) => {
	const { on, page } = await pageFor(event);
	// The plugin sees the page's own address, with the days or the search it was opened with.
	const url = new URL(event.url);
	url.pathname = `/p/${event.params.plugin}${event.params.sub ? `/${event.params.sub}` : ''}`;
	let made;
	try {
		made = await laterBlocks({ params: event.params, locals: event.locals, url }, on, page, event.params.block);
	} catch (e) {
		console.error(`[plugin ${on.plugin.id}] later "${event.params.block.slice(0, 60)}" failed: ${(e as Error).name}: ${String((e as Error).message).slice(0, 300)}`);
		error(500, 'That didn’t load.');
	}
	if (!made) error(404, 'No such chart.');
	return Response.json({ blocks: cleanBlocks(made, pluginRole(event.locals.staff, on.plugin.id) === 'admin') }, { headers: { 'cache-control': 'no-store' } });
};
