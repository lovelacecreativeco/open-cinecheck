import { cut, moreOf } from '$lib/server/more';
import { emailsAbout } from '$lib/server/email';
import { comesBack } from '$lib/server/email-queue';
import { listGroups } from '$lib/server/rules';
import { requirePerm } from '$lib/server/roles';
import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, run } from '$lib/server/db';
import { combinedInto } from '$lib/server/combined';
import { readBorrower } from '$lib/server/borrowers';
import { deleteRecord } from '$lib/server/catalog';
import { forgetPerson, keptWords, whyKept } from '$lib/server/old-records';
import { can } from '$lib/permissions';
import { aboutLinks, borrowerNotices, recordParts } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { fieldViews, saveFields } from '$lib/server/record-fields';
import { immediate } from '$lib/server/db';
import { audienceOf } from '$lib/templates';
import { HIDDEN_HOLDER, noteStudentIdMiss, setStudentId, shownStudentId, studentIdTriesLeft, studentIdsProblem } from '$lib/server/student-ids';
import { afterGroup, enabledPlugins, groupField } from '$lib/server/plugins';

const or404 = async (id: number) => {
	const b = await get<{ id: number; name: string; email: string; phone: string; group_name: string; notes: string; student_hint: string; has_id: number; forgotten_at: string | null }>(
		sql`SELECT id, forgotten_at, name, email, phone, group_name, notes, student_hint, CASE WHEN student_key IS NULL THEN 0 ELSE 1 END AS has_id FROM borrowers WHERE id = ${id}`
	);
	if (!b) error(404, 'Nobody with that number');
	return b;
};
const GONE_WORDS = 'Their details were taken off for good, so there is nothing to change here.';

/**
 * One person: details, bookings, what they have out, and what plugins say about them. 404 when there is no such
 * person.
 * @throws error(403) without `borrowers`; error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	requirePerm(locals, 'borrowers');
	const now = await combinedInto('borrower', Number(params.id));
	if (now) redirect(303, `/admin/borrowers/${now.id}`);
	const borrower = await or404(Number(params.id));
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings WHERE borrower_id = ${borrower.id}`))!.n), 'more', 10);
	// Asked for together: none needs another’s answer, and on Postgres each is a trip of its own. What is `gone` (out
	// now) is over every booking, not only the ones shown.
	const [bookings, gone, settings, told, field, sent, back, links, fields, parts] = await Promise.all([
		all<{ id: number; status: string; pickup_at: string; return_at: string; out: number }>(
			sql`SELECT b.id, b.status, b.pickup_at, b.return_at, (SELECT count(*) FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id) AS out
			    FROM bookings b WHERE b.borrower_id = ${borrower.id} ORDER BY b.pickup_at DESC, b.id LIMIT ${more.shown}`
		),
		get<{ n: number }>(
			sql`SELECT (SELECT count(*) FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE b.borrower_id = ${borrower.id} AND a.in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm JOIN bookings b ON b.id = bm.booking_id WHERE b.borrower_id = ${borrower.id}) AS n`
		),
		readSettings(),
		borrowerNotices({ borrowerId: borrower.id }),
		groupField(),
		emailsAbout({ borrowerId: borrower.id }, 200),
		comesBack(borrower.email ?? ''),
		aboutLinks({ kind: 'borrower', id: borrower.id }, (p) => can(locals.staff, `${p}.use`)),
		fieldViews('borrower', borrower.id, locals.staff!),
		recordParts(locals.staff!, { kind: 'borrower', id: borrower.id })
	]);
	const terms = settings.terms;
	// A school keeps student IDs; anywhere else the box shows only once someone has one (a roster brought it in).
	const school = audienceOf(settings.template) === 'school' || (await enabledPlugins()).some((p) => p.plugin.id === 'rosters');
	const studentId = school || Number(borrower.has_id) ? { shown: shownStudentId(borrower.student_hint, !!Number(borrower.has_id)), problem: studentIdsProblem() } : null;
	const say = (m: string) => sayTerms(m, terms);
	// What switched-on plugins want staff to know about this person (an agreement to sign, say).
	const notices = told.map((n) => ({ ...n, title: say(n.title), text: n.text ? say(n.text) : undefined }));
	// Whoever had a booking can't be deleted; their details can go once nothing is open.
	const stays = more.total && can(locals.staff, 'settings') && !borrower.forgotten_at ? await whyKept(borrower.id) : null;
	return {
		back, links, parts, stays, emails: cut(url, sent, 'more-emails', 5), groupField: field, groupNames: field?.names ?? (await listGroups()).map((g) => g.name), borrower, bookings, more,
		outNow: Number(gone!.n), notices, created: url.searchParams.has('created'), merged: url.searchParams.has('merged'),
		signed: url.searchParams.get('signed'), studentId, fields
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('borrower'),
	/**
	 * Deletes someone who never had a booking.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `borrowers`; redirect(303) to /admin/borrowers.
	 */
	delete: async ({ request, params, locals }) => {
		requirePerm(locals, 'borrowers');
		const f = await request.formData();
		if ((await or404(Number(params.id))).forgotten_at) return fail(409, { deleteError: GONE_WORDS });
		if (f.get('sure') !== 'yes') return fail(400, { deleteError: 'Tick the box to say you mean it.' });
		const why = await deleteRecord('borrower', Number(params.id), locals.staff!.id);
		if (why) return fail(409, { deleteError: why });
		redirect(303, '/admin/borrowers');
	},
	/**
	 * Takes this person's details off for good, for someone who had bookings: those stay, without the name.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; error(404) when there is no such person.
	 */
	forget: async ({ request, params, locals }) => {
		requirePerm(locals, 'settings');
		const b = await or404(Number(params.id)), f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { forgetError: 'Tick the box to say you mean it.' });
		const r = await forgetPerson(b.id, locals.staff!.id);
		return r.ok ? { forgotten: true } : fail(409, { forgetError: keptWords(r.why) });
	},
	/** Give this person a student ID, or clear it. Kept scrambled: only the end of it shows again. */
	studentId: async ({ request, params, locals }) => {
		requirePerm(locals, 'borrowers');
		const b = await or404(Number(params.id));
		const f = await request.formData();
		if (b.forgotten_at) return fail(409, { idError: GONE_WORDS });
		const raw = String(f.get('student_id') ?? '').slice(0, 80);
		if (!raw.trim() && f.get('clear') !== 'yes') return fail(400, { idError: 'Type their student ID, or tick Remove it.' });
		// Saving always works. A clash names who holds the ID, so it counts as a lookup that missed; after too many in
		// a minute the clash still refuses the ID but no longer names anyone, so IDs can't be found by setting them.
		const tries = studentIdTriesLeft(locals.staff!.id);
		const r = await setStudentId(b.id, f.get('clear') === 'yes' ? '' : raw, locals.staff!.id);
		if (!r.ok) {
			if (!r.message.startsWith('That student ID belongs')) return fail(400, { idError: r.message });
			noteStudentIdMiss(locals.staff!.id);
			return fail(400, { idError: tries ? r.message : HIDDEN_HOLDER });
		}
		return { idSaved: f.get('clear') === 'yes' ? 'Removed.' : r.hint ? `Saved. It shows as •••• ${r.hint}.` : 'Saved. It is too short to show any of it.' };
	},
	/**
	 * Saves the person's details, with any fields plugins add.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `borrowers`; error(404) when there is no such thing.
	 */
	save: async ({ request, params, locals }) => {
		requirePerm(locals, 'borrowers');
		const b = await or404(Number(params.id));
		const f = await request.formData();
		const { values, errors } = readBorrower(f, b.phone);
		if (b.forgotten_at) return fail(409, { values, errors: { name: GONE_WORDS }, typed: {} });
		const typed = Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)]));
		if (Object.keys(errors).length) return fail(400, { values, errors, typed });
		const bad = await immediate(async () => {
			const r = await saveFields('borrower', b.id, f, locals.staff!, locals.staff!.id);
			if (Object.keys(r.errors).length) return r.errors;
			// A save that changes nothing isn't a change: it would start whatever waits for one.
			const changed = [
				...(['name', 'email', 'phone', 'group_name', 'notes'] as const).filter((k) => values[k] !== b[k]).map((k) => (k === 'group_name' ? 'group' : k)),
				...(r.changed ? ['more'] : [])
			];
			if (!changed.length) return null;
			await run(sql`UPDATE borrowers SET name = ${values.name}, email = ${values.email}, phone = ${values.phone}, group_name = ${values.group_name}, notes = ${values.notes} WHERE id = ${b.id}`);
			await audit('borrower_saved', 'borrower', b.id, { fields: changed.join(',') }, locals.staff!.id);
			return null;
		});
		if (bad) return fail(400, { values, errors: bad, typed });
		if (values.group_name !== b.group_name) await afterGroup({ borrowerIds: [b.id], group: values.group_name }, locals.staff!.id);
		return { saved: true };
	}
};
