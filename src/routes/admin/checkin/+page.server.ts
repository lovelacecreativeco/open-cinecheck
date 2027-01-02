import { requirePerm } from '$lib/server/roles';
import { scanIn } from '$lib/server/custody';
import { stoppedScan } from '$lib/server/plugins';
import { problemHref } from '$lib/stock';
import { text } from '$lib/server/forms';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { earlierFrom, earlierView } from '$lib/server/earlier';

// The page itself needs checkin too: someone who may not check in is refused, not shown a scan
// box whose post would be refused.
/**
 * Whether scans are being recorded at an earlier time, from `?came` and `?why`.
 * @throws error(403) without `checkin`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'checkin');
	return { earlier: earlierView(url, locals.staff) };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Checks in one label, whichever booking it is out on. With `?came` and `?why` in the address, at that earlier time,
	 * for someone who holds `backdate`.
	 * @throws error(403) without `checkin`.
	 */
	default: async ({ request, locals, url }) => {
		requirePerm(locals, 'checkin');
		const e = earlierFrom(url, locals.staff);
		if (!e.ok) return { result: { ok: false, message: e.message, verdict: 'Not checked in' } };
		const code = text(await request.formData(), 'code', 200), stop = await stoppedScan('in', null, code);
		if (stop) return { result: stop };
		const r = await scanIn(code, locals.staff!.id, { earlier: e.earlier });
		const t = (await readSettings()).terms;
		if (!r.ok) return { result: { ok: false, message: sayTerms(r.message, t), verdict: 'Not checked in', action: r.action } };
		return {
			result: {
				ok: true, message: sayTerms(r.rest ?? r.message, t), verdict: r.what ? `${r.what} is back` : 'Checked in',
				who: r.borrower ? `from ${r.borrower}` : undefined, again: r.again,
				problem: r.itemId ? problemHref(r.itemId, r.bookingId) : undefined
			},
			bookingId: r.bookingId
		};
	}
};
