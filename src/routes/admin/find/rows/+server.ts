import { json } from '@sveltejs/kit';
import { find } from '$lib/server/find';

/** What the Find box shows while somebody types: the same as the page, as JSON. Never kept by the browser. */
export const GET = async ({ url, locals }) => json(await find(url.searchParams.get('q') ?? '', locals.staff), { headers: { 'cache-control': 'no-store' } });
