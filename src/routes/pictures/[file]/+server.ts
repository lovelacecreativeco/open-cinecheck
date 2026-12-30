import { error } from '@sveltejs/kit';
import { can } from '$lib/permissions';
import { pictureFile } from '$lib/server/pictures';
import { homePhotoFile } from '$lib/server/site';

// A picture of gear, or the home page's photo (home-…), for anyone (it holds nothing about a person; the shop and the kiosk show it signed out). The
// address carries a hash of the bytes, so it never changes: browsers and caches keep it. A photo that is only in the home
// page's draft opens for those who may change it, and no cache between keeps it.
/**
 * A picture of gear, or the home page’s photo. A picture’s address never changes, so browsers and apps can keep it
 * for a year.
 * @throws error(404) when there is no such thing.
 */
export const GET = async ({ params, locals }) => {
	const home = params.file.startsWith('home-') ? await homePhotoFile(params.file, can(locals.staff, 'settings')) : null;
	const f = home ?? (params.file.startsWith('home-') ? null : await pictureFile(params.file));
	if (!f) error(404, 'No such picture');
	return new Response(new Uint8Array(f.body), {
		headers: { 'content-type': f.type, 'cache-control': home?.which === 'home_draft' ? 'private, no-store' : 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' }
	});
};
