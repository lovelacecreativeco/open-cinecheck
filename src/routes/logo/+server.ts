import { error } from '@sveltejs/kit';
import { readLogo } from '$lib/server/settings';

/**
 * The program’s logo.
 * @throws error(404) when there is no such thing.
 */
export const GET = async () => {
	const logo = await readLogo();
	if (!logo) error(404, 'No logo');
	return new Response(new Uint8Array(logo.bytes), { headers: { 'content-type': logo.mime, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' } });
};
