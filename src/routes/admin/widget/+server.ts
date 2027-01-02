// One widget's contents as JSON: a slow one after Home has opened, and the preview in "Add a widget".
import { error } from '@sveltejs/kit';
import { widgetNow } from '$lib/server/widgets';

/**
 * `key`, and the `choice` and `size` to show it in.
 * @throws error(404) when this person has no such widget.
 */
export const GET = async ({ url, locals }) => {
	const me = locals.staff!, q = (k: string) => url.searchParams.get(k);
	const w = await widgetNow({ id: me.id, role: me.role, all: me.all, perms: me.perms }, String(q('key') ?? '').slice(0, 160), { choice: q('choice'), size: q('size') });
	if (!w) error(404, 'That widget isn’t here any more.');
	return Response.json(w, { headers: { 'cache-control': 'private, no-store' } });
};
