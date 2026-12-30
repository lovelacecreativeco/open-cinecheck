// A test page: every place on one page filled with a sample label, each outlined, to hold against the real sheet (or
// roll) before printing on it. Codes are TEST-1, TEST-2…, never in the catalog.
import { error } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { formatChoices } from '$lib/server/label-formats';
import { gridOf } from '$lib/server/label-grids';
import { testPage } from '$lib/server/label-print';

/**
 * One sheet of made-up labels as they print now (`design`: a saved design's number or `look:classic`), with outlines.
 * @throws error(403) without `labels`; error(404) when there is no such thing.
 */
export const GET = async ({ url, locals }) => {
	requirePerm(locals, 'labels');
	const f = (await formatChoices()).formats.find((x) => x.id === (url.searchParams.get('format') ?? 'sheet30')), grid = f ? gridOf(f.id, f.stock) : null;
	const pdf = f && grid ? await testPage(f.id, grid, url.searchParams.get('design')) : null;
	if (!pdf) error(404, 'That label format or design isn’t offered now.');
	return new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="label-test.pdf"', 'cache-control': 'no-store' } });
};
