import { readSettings } from '$lib/server/settings';
import { paletteCss } from '$lib/palette';

// The program's colors from Settings, as a stylesheet: CSP allows style-src 'self', never a style attribute.
// Main, second and third colors, each with a text version checked at 4.5:1 on every light and dark surface.
/** The program’s own colors as CSS variables, for light and dark. */
export const GET = async () => {
	const { palette } = await readSettings();
	return new Response(paletteCss(palette), { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' } });
};
