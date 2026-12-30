// A booking's list as a PDF: what to pull, what went out, what is still out, or all of what is booked (`?kind=`).
import { error } from '@sveltejs/kit';
import { missingFile } from '$lib/server/missing';
import { readSettings } from '$lib/server/settings';
import { gearList, LIST_KINDS, listPdf, type ListKind } from '$lib/server/gear-lists';

/**
 * The pull list (`?kind=pull`), the checkout list (`out`) or what is still out (`due`) of a booking, or all of what is on it (`booked`), to print. One with
 * nothing on it says so.
 * @throws error(401) when nobody is signed in; error(404) for a booking or a kind there isn't; error(500) when it couldn't be made.
 */
export const GET = async (event) => {
	const { params, url, locals } = event;
	if (!locals.staff) error(401, 'Sign in first.');
	const kind = url.searchParams.get('kind') as ListKind;
	const list = LIST_KINDS.includes(kind) && /^[1-9]\d{0,8}$/.test(params.id) ? await gearList(Number(params.id), kind) : null;
	if (!list) return missingFile(event, 'There is no such list.', { label: (await readSettings()).terms.bookings.toLowerCase(), href: '/admin/bookings' });
	const r = await listPdf(list, { url: `${url.origin}/admin/bookings/${list.booking.id}` });
	if (!r.ok) error(500, r.message);
	return new Response(r.pdf as BodyInit, {
		headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${r.filename}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
	});
};
