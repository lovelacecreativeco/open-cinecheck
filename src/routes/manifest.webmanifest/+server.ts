import { readSettings } from '$lib/server/settings';
import { appIcon } from '$lib/server/app-icon';

// What a phone reads to put the staff side on its home screen. minimal-ui keeps a way back on screen, which a printed
// label or an invoice needs.
/** The program’s name, icon and first page, for a phone’s home screen. */
export const GET = async () => {
	const { name } = await readSettings(), icon = await appIcon();
	const about = {
		id: '/admin', name, short_name: name.length > 12 ? name.split(' ')[0].slice(0, 12) : name, start_url: '/admin', scope: '/', display: 'minimal-ui',
		background_color: '#ffffff', icons: [{ src: '/app-icon', type: icon.type, sizes: `${icon.size}x${icon.size}`, purpose: icon.own ? 'any' : 'any maskable' }]
	};
	return new Response(JSON.stringify(about), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-cache' } });
};
