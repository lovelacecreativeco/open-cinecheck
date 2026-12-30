import { find } from '$lib/server/find';

/** Find, as a page of its own: it works without JavaScript, and shows what the box over the page shows. */
export const load = async ({ url, locals }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const { exact, groups } = await find(q, locals.staff);
	return { q, exact, groups };
};
