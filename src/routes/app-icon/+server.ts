import { appIcon } from '$lib/server/app-icon';

/** The picture a phone puts on its home screen: the program’s logo when it is square, else a plain mark. */
export const GET = async () => {
	const icon = await appIcon();
	return new Response(new Uint8Array(icon.bytes), { headers: { 'content-type': icon.type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' } });
};
