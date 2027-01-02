// "Damaged or missing?" from a check-in's answer or a booking's list: one item, what happened, and it is done.
import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all } from '$lib/server/db';
import { requirePerm } from '$lib/server/roles';
import { problemLink } from '$lib/server/plugins';
import { problemUnit, reportProblem } from '$lib/server/problem';
import { int, text } from '$lib/server/forms';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { can } from '$lib/permissions';
import { problemHref } from '$lib/stock';

const ids = (url: URL) => ({ itemId: Number(url.searchParams.get('item')) || 0, bookingId: Number(url.searchParams.get('booking')) || null });

/**
 * One piece and its booking, from `?item` and `?booking`, or `?booking` with the `assignment` ticked on its list. When
 * that leaves several, `which` lists them and `unit` is null. A plugin that follows up damage (Incidents) gets the
 * person sent to its form.
 * @throws error(403) without `checkin`; error(404) when there is no such thing; redirect(303) to where the person
 * goes next.
 */
export const load = async ({ url, locals }) => {
	requirePerm(locals, 'checkin');
	const { itemId, bookingId } = ids(url);
	// From a booking's list: the piece ticked there, or its only one; with several, which one is asked.
	if (!itemId && bookingId) {
		const ticked = url.searchParams.getAll('assignment').map(Number).filter(Number.isInteger);
		const out = await all<{ id: number; item_id: number; code: string; model: string }>(
			sql`SELECT a.id, a.item_id, i.code, m.name AS model FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
			    WHERE a.booking_id = ${bookingId} AND a.in_at IS NULL ORDER BY a.id`
		);
		const some = out.filter((x) => ticked.includes(x.id)), which = some.length ? some : out;
		if (!which.length) redirect(303, `/admin/bookings/${bookingId}`);
		if (which.length > 1) return { unit: null, which: which.map((x) => ({ itemId: x.item_id, code: x.code, model: x.model })), bookingId, what: '', link: null };
		redirect(303, problemHref(which[0].item_id, bookingId, null));
	}
	const unit = Number.isInteger(itemId) ? await problemUnit(itemId) : undefined;
	if (!unit) error(404, 'No such item');
	const link = await problemLink({ itemId, itemCode: unit.code, bookingId }, locals.staff!.id);
	// Damage with a plugin that follows it up (Incidents: photos, repairs, charges) goes straight to its form.
	if (link && !unit.out_on && url.searchParams.get('what') === 'damaged') redirect(303, link.href);
	return { unit, which: [], bookingId: bookingId ?? unit.out_on, what: ['damaged', 'missing'].includes(url.searchParams.get('what') ?? '') ? url.searchParams.get('what')! : '', link };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Marks a piece damaged or missing, so it is out of service, and names the bookings that leaves short.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `checkin`.
	 */
	default: async ({ request, url, locals }) => {
		requirePerm(locals, 'checkin');
		const f = await request.formData();
		const what = text(f, 'what', 10), note = text(f, 'note', 250);
		if (what !== 'damaged' && what !== 'missing') return fail(400, { ok: false, message: 'Choose what happened.', note, what });
		const p = await readSettings();
		const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: p.timeZone });
		const r = await reportProblem(
			{ itemId: ids(url).itemId, bookingId: int(f, 'booking'), what, note, day, booking: p.terms.booking.toLowerCase(), anyItem: can(locals.staff, 'catalog') },
			locals.staff!.id
		);
		if (!r.ok) return fail(409, { ok: false, message: sayTerms(r.message, p.terms), note, what });
		return { ok: true, message: sayTerms(r.message, p.terms), note, what, short: r.short.map((b) => ({ id: b.bookingId, borrower: b.borrower, needs: b.needs, free: b.free })) };
	}
};
