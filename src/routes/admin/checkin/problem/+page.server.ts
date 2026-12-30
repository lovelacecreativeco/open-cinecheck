// "Damaged or missing?" from a check-in's answer or a booking's list: one item, what happened, and it is done.
import { error, fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { problemLink } from '$lib/server/plugins';
import { problemUnit, reportProblem } from '$lib/server/problem';
import { int, text } from '$lib/server/forms';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { can } from '$lib/permissions';

const ids = (url: URL) => ({ itemId: Number(url.searchParams.get('item')) || 0, bookingId: Number(url.searchParams.get('booking')) || null });

/**
 * One piece and its booking, from `?item` and `?booking`. A plugin that follows up damage (Incidents) gets the
 * person sent to its form.
 * @throws error(403) without `checkin`; error(404) when there is no such thing; redirect(303) to where the person
 * goes next.
 */
export const load = async ({ url, locals }) => {
	requirePerm(locals, 'checkin');
	const { itemId, bookingId } = ids(url);
	const unit = Number.isInteger(itemId) ? await problemUnit(itemId) : undefined;
	if (!unit) error(404, 'No such item');
	const link = await problemLink({ itemId, itemCode: unit.code, bookingId }, locals.staff!.id);
	// Damage with a plugin that follows it up (Incidents: photos, repairs, charges) goes straight to its form.
	if (link && !unit.out_on && url.searchParams.get('what') === 'damaged') redirect(303, link.href);
	return { unit, bookingId: bookingId ?? unit.out_on, what: ['damaged', 'missing'].includes(url.searchParams.get('what') ?? '') ? url.searchParams.get('what')! : '', link };
};

/** The forms of this page. docs/api has each one’s fields and answers. */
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
