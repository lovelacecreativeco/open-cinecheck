import { error } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { webPreview } from '$lib/server/web-pictures';

// A picture search result's small picture, fetched by the server (the page never loads an outside address). The address is
// sealed by the search that found it, so nothing else can be asked for here. Staff who may edit the catalog. Never cached:
// a search's results aren't ours to keep.
/**
 * A picture found by the picture search, fetched by this server so that the person’s browser never asks the other
 * site. The address holds a sealed address and works for an hour, and only for pictures this server found.
 * @throws error(403) without `catalog`; error(404) when there is no such thing.
 */
export const GET = async ({ params, locals }) => {
	requirePerm(locals, 'catalog');
	const t = await webPreview(params.seal);
	if (!t) error(404, 'That picture couldn’t be fetched.');
	return new Response(Buffer.from(t.body), { headers: { 'content-type': t.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
};
