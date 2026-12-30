import { requirePerm } from '$lib/server/roles';
import { labelsFor, scopeFrom } from '$lib/server/label-data';
import { sampleSvg } from '$lib/server/labels';
import { resolveFormat } from '$lib/server/label-formats';
import { readSettings } from '$lib/server/settings';

/**
 * The first of the chosen labels as a picture in the built-in layout, for the Labels page. `format` is the label stock, `code` another one of them. It is an empty picture when nothing is chosen.
 * @throws error(403) without `labels`.
 */
export const GET = async ({ url , locals }) => {
	requirePerm(locals, 'labels');
	const labels = await labelsFor(scopeFrom(url.searchParams)), code = url.searchParams.get('code'), f = await resolveFormat(url.searchParams.get('format'));
	const svg = await sampleSvg(code ? labels.find((l) => l.code === code) : labels[0], (await readSettings()).name, f?.format, url.searchParams.has('fit'));
	return new Response(svg, {
		headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" }
	});
};
