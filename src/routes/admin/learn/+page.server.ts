import { GUIDES } from '$lib/guides';
import { searchGuides } from '$lib/server/guides';

/** Education: every guide, and a search over all of them. Any staff member may read. */
export const load = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	return { q, guides: GUIDES.map((g) => ({ ...g })), found: q ? searchGuides(q) : [] };
};
