import { adminOnly, requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { applyImport, dropKnownSerials, existingNames, getImport, recentImports, undoImport } from '$lib/server/catalog';
import { planImport, readGearCsv } from '$lib/csv';
import { int } from '$lib/server/forms';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
const say = async (m: string) => sayTerms(m, (await readSettings()).terms);

const MAX_BYTES = 1_000_000;
/** Imports add and take off gear in bulk: administrators only, as on Spreadsheets. */
const ADMIN_ONLY = 'import gear or undo an import.';

/** The sheet, from a file or from what was pasted. Null when it is too large. */
async function csvFrom(f: FormData): Promise<string | null> {
	const file = f.get('file');
	if (file instanceof File && file.size > 0) {
		if (file.size > MAX_BYTES) return null;
		return await file.text();
	}
	const pasted = String(f.get('csv') ?? '');
	return pasted.length > MAX_BYTES ? null : pasted;
}

/** Read the file, then drop rows whose serial is already on that model. */
async function read(text: string) {
	const first = readGearCsv(text);
	const known = await dropKnownSerials(first.rows);
	return { rows: known.rows, columns: first.columns, problems: [...first.problems, ...known.problems].sort((a, b) => a.line - b.line) };
}

/**
 * The last gear imports, and what the last one did.
 * @throws error(403) without `settings`.
 */
export const load = async ({ url, locals }) => {
	requirePerm(locals, 'settings');
		adminOnly(locals.staff, ADMIN_ONLY);
	const id = Number(url.searchParams.get('done'));
	const done = Number.isInteger(id) && id > 0 ? (await getImport(id) ?? null) : null;
	return { done, undone: url.searchParams.get('undone') === '1', recent: (await recentImports()).filter((r) => r.id !== done?.id) };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Reads a simple gear list and says what it would add. Nothing changes.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	check: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		adminOnly(locals.staff, ADMIN_ONLY);
		const text = await csvFrom(await request.formData());
		if (text === null) return fail(400, { error: 'That file is bigger than 1 MB. Split it into smaller files.' });
		if (!text.trim()) return fail(400, { error: 'Choose a CSV file, or paste the spreadsheet’s rows.' });
		const { rows, problems, columns } = await read(text);
		if (!rows.length) return fail(400, { error: 'Nothing in the file could be read.', problems });
		return { preview: planImport(rows, await existingNames()), problems, columns, csv: text };
	},
	/**
	 * Adds the gear.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/import?done=<id>.
	 */
	apply: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const text = String(f.get('csv') ?? '');
		const first = readGearCsv(text);
		if (!first.rows.length) return fail(400, { error: 'Nothing to import. Check the file again.', problems: first.problems });
		const done = await applyImport(first.rows, locals.staff!.id, first.problems.length);
		if (!done.items) return fail(400, { error: 'Nothing new to import: every row is already here.' });
		// Post, then redirect: reloading the answer page can't import the file a second time.
		redirect(303, `/admin/import?done=${done.id}`);
	},
	/**
	 * Takes off what an import added. Refused once any of it has been used.
	 * @returns fail(400 or 404 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/import?done=<id>&undone=1.
	 */
	undo: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = int(f, 'import');
		// One press takes gear off, so it needs a tick, as Cancel and Delete do.
		if (f.get('sure') !== 'yes') return fail(400, { error: 'Tick “Yes, take these items off” first, then press Undo.', undoId: id });
		const r = id ? await undoImport(id, locals.staff!.id) : null;
		if (!r) return fail(404, { error: 'That import isn’t here.' });
		if ('refused' in r) return fail(409, { error: await say(`This import can’t be undone now. ${r.refused}`), undoId: id });
		redirect(303, `/admin/import?done=${id}&undone=1`);
	}
};
