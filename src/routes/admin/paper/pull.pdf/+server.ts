// Everybody's pull list of one day in one PDF, to get the day's gear ready from.
import { error } from '@sveltejs/kit';
import { sheetDay } from '$lib/server/day-sheet';
import { pullListsPdf } from '$lib/server/gear-lists';
import { missingFile } from '$lib/server/missing';

/**
 * The pull lists of everybody who still has gear to pick up today, or on `?day=YYYY-MM-DD`, in the order they come:
 * one file, a new page for each. The first 60.
 * @throws error(401) when nobody is signed in; error(404) when nothing is left to get ready that day; error(500) when it couldn't be made.
 */
export const GET = async (event) => {
	if (!event.locals.staff) error(401, 'Sign in first.');
	const now = new Date(), day = sheetDay(event.url.searchParams.get('day'), now);
	const r = await pullListsPdf(day, { now, origin: event.url.origin });
	if (!r.ok) error(500, r.message);
	if (!r.pdf) return missingFile(event, 'Nothing is left to get ready for that day.', { label: 'Home', href: '/admin' });
	return new Response(r.pdf as BodyInit, {
		headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="pull-lists.pdf"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
	});
};
