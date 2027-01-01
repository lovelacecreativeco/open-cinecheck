import { fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { runCommand, whoseCard } from '$lib/server/scan-commands';
import { ID_CARD } from '$lib/server/custody';
import { lookUp, recentScans, scanStation, undoneScan } from '$lib/server/scan';
import { notBack } from '$lib/server/custody';
import { scanLinks, scanNotes, stoppedScan } from '$lib/server/plugins';
import { can } from '$lib/permissions';
import { int, text } from '$lib/server/forms';
import { problemHref } from '$lib/stock';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { earlierFrom, earlierView } from '$lib/server/earlier';

// The page needs checkin too: someone who may not check in is refused, not shown a box whose post would be refused.
/**
 * The last scans this person made, and the times scans may be recorded at. `?look` only looks things up.
 * @throws error(403) without `checkin`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'checkin');
	return {
		look: url.searchParams.has('look'), earlier: earlierView(url, locals.staff),
		recent: (await recentScans(locals.staff!.id)).map((r) => ({ ...r, still_out: Number(r.still_out), moved_on: Number(r.moved_on) > 0 })),
		undone: (await undoneScan(Number(url.searchParams.get('undone')) || 0)) ?? null
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * The one box for any label. Gear that is out comes back. A label for gear that is in goes to where it can be
	 * checked out. With `?look` in the address nothing is checked in: the page of whatever was scanned opens. An ID card
	 * says whose it is, and a code of the command card does what it says.
	 * @throws error(403) without `checkin`; redirect(303) to where the person goes next.
	 */
	scan: async ({ request, locals, url }) => {
		requirePerm(locals, 'checkin');
		const code = text(await request.formData(), 'code', 200), told = await runCommand(code, locals.staff!);
		if (told) return { result: told };
		if (url.searchParams.has('look')) {
			const a = await lookUp(code);
			if (a.kind === 'go') redirect(303, a.href);
			const who = a.kind === 'no' ? await whoseCard(code, locals.staff!) : null;
			if (who) redirect(303, `/admin/borrowers/${who.id}`);
			return {
				result: { ok: false, verdict: 'verdict' in a ? sayTerms(a.verdict, (await readSettings()).terms) : '', message: 'message' in a ? sayTerms(a.message, (await readSettings()).terms) : '' }
			};
		}
		const e = earlierFrom(url, locals.staff);
		if (!e.ok) return { result: { ok: false, verdict: 'Not checked in', message: e.message } };
		const stop = await stoppedScan('in', null, code);
		if (stop) return { result: { ...stop, list: stop.list } };
		const a = await scanStation(code, locals.staff!.id, undefined, undefined, e.earlier);
		if (a.kind === 'go') redirect(303, a.href);
		const t = (await readSettings()).terms;
		if (a.kind === 'in') return {
			result: {
				ok: true, verdict: a.verdict, message: sayTerms(a.message, t), who: a.who ? `from ${a.who}` : undefined, again: a.again,
				problem: a.itemId ? problemHref(a.itemId, a.bookingId) : undefined,
				notes: a.itemId && a.bookingId ? (await scanNotes({ way: 'in', bookingId: a.bookingId, itemIds: [a.itemId], kitId: null })).map((x) => sayTerms(x, t)) : []
			},
			bookingId: a.bookingId
		};
		// Somebody's ID card: theirs is the page to open, for staff who may.
		const who = a.kind === 'no' ? await whoseCard(code, locals.staff!) : null;
		if (who) return {
			result: {
				ok: false, calm: true, verdict: who.name, message: a.message === ID_CARD ? 'That is their ID card, not gear.' : a.message,
				action: { label: 'Open their page', href: `/admin/borrowers/${who.id}` }
			}
		};
		const more = a.about ? await scanLinks({ ...a.about, may: (p) => can(locals.staff, p) }) : [];
		return {
			result: {
				ok: false, calm: a.kind === 'info' && a.calm, verdict: a.about?.found ? a.verdict : sayTerms(a.verdict, t),
				message: more.length && a.about?.found === null ? `No item or kit has the tag ${a.about.code}.` : sayTerms(a.message, t),
				action: a.link, more: more.map(({ label, href }) => ({ label, href }))
			}
		};
	},
	// “It isn’t back after all”: answered here either way, beside the pile being scanned.
	/**
	 * Undoes a check-in: the piece was not back after all.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `checkin`; redirect(303) to /admin/scan?undone=<id>.
	 */
	notback: async ({ request, locals }) => {
		requirePerm(locals, 'checkin');
		const id = int(await request.formData(), 'assignment') ?? 0;
		const r = await notBack(id, locals.staff!.id);
		if (r.ok) redirect(303, `/admin/scan?undone=${id}`);
		return fail(409, { notback: { id, message: sayTerms(r.message, (await readSettings()).terms) } });
	}
};
