import { adminOnly, requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { fail, redirect } from '@sveltejs/kit';
import { siteWords, takeVerb, type Terms } from '$lib/terms';
import { readSettings } from '$lib/server/settings';
import { decodeSheet, isSheetKey, sheetLooksLike, PEOPLE_SHEETS, sheetFor, SHEETS, type SheetKey } from '$lib/sheets';
import { type ApplyCheck, applyTicked, ratePrices, asPlainList, asTicked, tickCheck, checkSheetKey, keepCheck, keptCheckPlan, recentSheetImports, sheetImport, sheetRowCount, undoSheet } from '$lib/server/sheets';
import { modelExtras, recheckKept, sheetExtras } from '$lib/server/sheets';
import { forgetMatches, matchList, saveMatches, SHEET_FIELD_KIND } from '$lib/server/sheet-matches';
import { allowSites, fetchSoon, linksDue, linksStand } from '$lib/server/picture-links';
import { siteAllowed } from '$lib/picture-links';
import { int } from '$lib/server/forms';
import { sheetLimits } from '$lib/sheet-limits';

/** Importing and undoing change the whole catalog and every borrower: administrators only (Settings' rule). */
const ADMIN_ONLY = 'import or undo a spreadsheet. Ask one, or export what you need.';
const LIST_OF: Record<SheetKey, string> = {
	categories: '/admin/models', models: '/admin/models', kit_models: '/admin/kits/models', kits: '/admin/kits', items: '/admin/items',
	borrowers: '/admin/borrowers', bookings: '/admin/bookings'
};
const pickSheet = (v: string | null): SheetKey => (isSheetKey(v) ? v : 'items');

async function csvFrom(f: FormData): Promise<string | null> {
	const file = f.get('file');
	if (file instanceof File && file.size > 0) return file.size > sheetLimits.bytes ? null : decodeSheet(new Uint8Array(await file.arrayBuffer()));
	const pasted = String(f.get('csv') ?? '');
	return pasted.length > sheetLimits.bytes ? null : pasted;
}

/** The sheet's columns, then the ones switched-on plugins add (a day rate on Models). */
async function specWithExtras(k: ReturnType<typeof pickSheet>, staffId: number | null) {
	const base = sheetFor(k);
	const ex = await sheetExtras(k, undefined, staffId);
	return ex?.cols.length ? { ...base, columns: [...base.columns, ...ex.cols] } : base;
}

/** The program's own words on the page: the tabs and messages say Customers and Rentals where the
 *  program does. File names and column names stay the built-in ones, so files still move between programs. */
const TITLE_TERM: Partial<Record<SheetKey, keyof Terms>> = { borrowers: 'borrowers', bookings: 'bookings' };
const titled = (k: SheetKey, title: string, t: Terms) => (TITLE_TERM[k] ? t[TITLE_TERM[k]!] : title);
const said = (m: string, t: Terms) => siteWords(m, t);

/**
 * One spreadsheet (`?sheet=`): its columns, the last imports, and what the last one did.
 * @throws error(403) without `reports`.
 */
export const load = async ({ url, locals }) => {
	requirePerm(locals, 'reports');
	const terms = (await readSettings()).terms;
	const sheet = pickSheet(url.searchParams.get('sheet'));
	const id = Number(url.searchParams.get('done'));
	const done = Number.isInteger(id) && id > 0 ? ((await sheetImport(id)) ?? null) : null;
	const leftRows = (url.searchParams.get('left') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 1).slice(0, 20);
	return {
		sheet,
		leftRows,
		/** Where the imported records are listed (and, for gear, labeled). */
		listOf: LIST_OF,
		sheets: SHEETS.map((s) => ({ key: s.key, title: titled(s.key, s.title, terms) })),
		// Our own words on the sheet (its names, what each column holds) in the site's words; column keys stay as they are.
		spec: (({ about, match, never, one, many, columns, ...rest }) =>
			({
				...rest, one: siteWords(one, terms), many: siteWords(many, terms),
				columns: columns.map((c) => ({ ...c, about: siteWords(c.about, terms), format: siteWords(c.format, terms) })),
				about: siteWords(about, terms).replace(/\bborrow\b/, takeVerb(terms)), match: siteWords(match, terms),
				never: never && siteWords(never, terms)
			}))({ ...(await specWithExtras(sheet, locals.staff!.id)), title: titled(sheet, sheetFor(sheet).title, terms) }),
		/** The order to bring sheets in when moving in, in the program's words. */
		movingIn: siteWords('Moving in? Bring in categories, models, kit models, kits, items, borrowers, then bookings, in that order.', terms),
		done,
		/** How the pictures it asked for stand. */
		donePictures: done && !done.undone_at ? await linksStand(done.id) : null,
		recent: (await recentSheetImports()).filter((r) => r.id !== done?.id),
		isAdmin: can(locals.staff, 'settings'),
		rows: await sheetRowCount(sheet),
		maxRows: sheetLimits.rows,
		maxMb: sheetLimits.bytes / 1_000_000,
		people: PEOPLE_SHEETS,
		/** What earlier files on this sheet were matched to, and whether a heading can become a custom field here. */
		matches: await matchList(sheet),
		forgot: url.searchParams.has('forgot'),
		makesFields: !!SHEET_FIELD_KIND[sheet],
		/** Columns of the Models sheet an Items file may carry (a day rate): they go on the model. */
		onModel: (await modelExtras(sheet, undefined, locals.staff!.id)).cols.map((c) => ({ key: c.key, label: c.label }))
	};
};

/** What the page lists: the first rows that add or change something and the first problems, with the totals. A
 * 20,000-row check would otherwise send every row to the browser. */
const SHOWN = 200;
function forPage<P extends { list?: Array<{ name: string; qty: number }>; rows: Array<{ action: string }>; problems: Array<{ line: number; message: string }> }>(plan: P, t: Terms) {
	return {
		...plan, rows: plan.rows.filter((r) => r.action !== 'same').slice(0, SHOWN),
		problems: plan.problems.slice(0, SHOWN).map((p) => ({ ...p, message: said(p.message, t) })), problemTotal: plan.problems.length,
		...(plan.list ? { list: plan.list.slice(0, SHOWN), listTotal: plan.list.length } : {})
	};
}

/** “Does each piece need its own label?”: each model asked about, ticked as only counted or not. */
function ticks(f: FormData) {
	const ticked = new Set(f.getAll('counted').map(String));
	return Object.fromEntries(f.getAll('asked').map((m) => [String(m).toLowerCase(), ticked.has(String(m)) ? ('counted' as const) : ('items' as const)]));
}

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Reads a file and says what it would do. Nothing changes. The check is kept for a day.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	check: async ({ request, url, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const sheet = pickSheet(String(f.get('sheet') ?? url.searchParams.get('sheet')));
		const given = await csvFrom(f);
		const text = given && sheet === 'items' ? await asPlainList(given, undefined, locals.staff!.id) : given;
		if (text === null) return fail(400, { sheet, error: `That file is bigger than ${sheetLimits.bytes / 1_000_000} MB. Split it into smaller files.` });
		if (!text.trim()) return fail(400, { sheet, error: 'Choose a CSV file, or paste the spreadsheet’s rows.' });
		const plan = await asTicked(await keepCheck(sheet, text, locals.staff!.id), locals.staff!.id);
		// Checked on the wrong tab: say which sheet its columns fit instead of dressing it as a plan, even when the
		// plan isn't empty (people's names read as models on the Items tab).
		const looksLike = sheetLooksLike(sheet, text);
		return { sheet, plan: forPage(plan, (await readSettings()).terms), looksLike };
	},
	/**
	 * Shows the plan of a check whose columns look like another sheet's.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	anyway: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const check = int(f, 'check');
		const kept = check ? await keptCheckPlan(check, locals.staff!.id) : null;
		const plan = kept && (await asTicked(kept, locals.staff!.id));
		const sheet = (check && (await checkSheetKey(check))) || pickSheet(String(f.get('sheet')));
		if (!plan) return fail(409, { sheet, error: 'That check isn’t here any more (checks are kept for a day). Choose the file and check it again.' });
		return { sheet, plan: forPage(plan, (await readSettings()).terms), looksLike: null };
	},
	/**
	 * Imports a checked file, once. Refused when the data changed since the check, with the new plan.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without an administrator; redirect(303) to /admin/sheets?sheet=<sheet>&done=<id>.
	 */
	apply: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const check = int(f, 'check');
		const sheet = (check && (await checkSheetKey(check))) || pickSheet(String(f.get('sheet')));
		const r: ApplyCheck = check ? await applyTicked(check, ticks(f), locals.staff!.id, undefined, undefined, f.getAll('same').map(String), f.getAll('title').map(String)) : { ok: false, why: 'gone' };
		if (!r.ok) {
			if (r.why === 'nothing') return fail(409, { sheet, plan: r.plan && forPage(r.plan, (await readSettings()).terms), error: '' });
			const error =
				r.why === 'used'
					? 'This check was imported already, so nothing was imported again. Check the file again if you mean to import it a second time.'
					: r.why === 'gone'
						? 'That check isn’t here any more (checks are kept for a day). Choose the file and check it again.'
						: r.why === 'since'
							? 'Something was imported since you checked this file (in another tab, or by someone else), so nothing was imported. Here is what it would do now: check it again, then Apply.'
						: r.why === 'changed'
							? 'The data changed since you checked this file, so nothing was imported. Here is what it would do now: check it again, then Apply.'
							: 'Nothing to import: every row is here already, or has a problem.';
			return fail(409, { sheet, plan: r.plan && forPage(r.plan, (await readSettings()).terms), error });
		}
		if (await linksDue()) fetchSoon();
		// Post, then redirect: reloading the answer can't import the file twice.
		// The rows it left out, by number only, so the answer can still name them.
		const left = [...new Set(r.plan.problems.map((p) => p.line).filter((l) => l > 1))].slice(0, 20);
		redirect(303, `/admin/sheets?sheet=${sheet}&done=${r.id}${left.length && !r.plan.list ? `&left=${left.join(',')}` : ''}`);
	},
	/**
	 * Allows the ticked sites pictures may come from, and shows the same check again.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	allow: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData(), check = int(f, 'check'), staff = locals.staff!.id;
		const sheet = (check && (await checkSheetKey(check))) || pickSheet(String(f.get('sheet')));
		const kept = check ? await keptCheckPlan(check, staff) : null, plan = kept && (await asTicked(kept, staff));
		if (!plan) return fail(409, { sheet, error: 'That check isn’t here any more (checks are kept for a day). Choose the file and check it again.' });
		const terms = (await readSettings()).terms, sites = f.getAll('site').map(String);
		const r = await allowSites(sites.join(' '), staff);
		if (!r.ok) return fail(400, { sheet, plan: forPage(plan, terms), looksLike: null, error: sites.length ? r.message : 'Tick a site to allow first.' });
		if (await linksDue()) fetchSoon();
		return { sheet, plan: forPage({ ...plan, pictures: plan.pictures && { ...plan.pictures, sites: plan.pictures.sites.map((x) => ({ ...x, allowed: siteAllowed(r.sites, x.site) })) } }, terms), looksLike: null };
	},
	/** The ticks without Apply: which lines are headings, which names are models already here, and which new models are only counted. */
	keep: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const check = int(f, 'check');
		const same = f.getAll('same').map(String);
		const titles = f.getAll('title').map(String);
		// What was asked and isn't ticked: said not to be so, and shown that way.
		const apart = [...f.getAll('alike').map(String).filter((x) => !same.includes(x)), ...f.getAll('heading').map(String).filter((x) => !titles.includes(x))];
		const done = check ? await tickCheck(check, ticks(f), same, locals.staff!.id, undefined, undefined, titles) : null;
		const plan = done && (await asTicked(done, locals.staff!.id, apart));
		if (!plan) return fail(409, { sheet: 'items' as const, error: 'That check isn’t here any more (checks are kept for a day). Choose the file and check it again.' });
		return { sheet: 'items' as const, plan: forPage(plan, (await readSettings()).terms), looksLike: null, kept: true, joined: plan.joined, apart };
	},
	/** Prices on a plain list that didn't say "a day": the ticked ones are day rates. */
	rates: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const check = int(f, 'check');
		const again = check ? await ratePrices(check, f.getAll('rate').map(String), locals.staff!.id) : null;
		const plan = again && (await asTicked(again, locals.staff!.id));
		if (!plan) return fail(409, { sheet: 'items' as const, error: 'That check isn’t here any more (checks are kept for a day). Choose the file and check it again.' });
		return { sheet: 'items' as const, plan: forPage(plan, (await readSettings()).terms), looksLike: null };
	},
	/** The matching step: keep what each unknown heading and status word is, then read the kept file again with it. */
	match: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const check = int(f, 'check');
		const sheet = (check && (await checkSheetKey(check))) || pickSheet(String(f.get('sheet')));
		const list = (prefix: string) => [...f.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
		const headings = list('said_').map((i) =>
			({ said: String(f.get(`said_${i}`) ?? '').slice(0, 120), to: String(f.get(`to_${i}`) ?? '') })).filter((h) => h.said && h.to !== 'ask').map((h) => (h.to === 'forget' ? { ...h, to: '' } : h));
		const words = list('word_').map((i) =>
			({ col: String(f.get(`wcol_${i}`) ?? ''), said: String(f.get(`word_${i}`) ?? '').slice(0, 120), to: String(f.get(`wto_${i}`) ?? '') })).filter((w) => w.said && w.to);
		const problems = await saveMatches(sheet, headings, words, locals.staff!.id);
		if (problems.length) return fail(400, { sheet, error: `Nothing was matched. ${problems.join(' ')}` });
		const again = check ? await recheckKept(check, locals.staff!.id) : null;
		const plan = again && (await asTicked(again, locals.staff!.id));
		if (!plan) return fail(409, { sheet, error: 'Matched, and kept for the next file. That check isn’t here any more (checks are kept for a day): choose the file and check it again.' });
		return { sheet, plan: forPage(plan, (await readSettings()).terms), looksLike: null, matched: true };
	},
	/**
	 * Forgets the headings and words matched for one spreadsheet.
	 * @throws error(403) without an administrator; redirect(303) to /admin/sheets?sheet=<sheet>&forgot=<n>#matches-h.
	 */
	forget: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const sheet = pickSheet(String(f.get('sheet')));
		const n = await forgetMatches(sheet, locals.staff!.id);
		redirect(303, `/admin/sheets?sheet=${sheet}&forgot=${n}#matches-h`);
	},
	/**
	 * Undoes an import. What has been used since is kept and named.
	 * @returns fail(400 or 404 or 409) with what to put right, when it was refused.
	 * @throws error(403) without an administrator; redirect(303) to
	 * /admin/sheets?sheet=<sheet>&done=<id>&removed=<removed>&restored=<restored>&kept=<kept>.
	 */
	undo: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = int(f, 'import');
		const sheet = pickSheet(String(f.get('sheet')));
		if (f.get('sure') !== 'yes') return fail(400, { sheet, error: 'Tick “Yes, undo it” first, then press Undo.', undoId: id });
		const r = id ? await undoSheet(id, locals.staff!.id) : null;
		if (!r) return fail(404, { sheet, error: 'That import isn’t here.' });
		if ('refused' in r) return fail(409, { sheet, error: `Nothing was undone. ${r.refused}`, undoId: id });
		// Kept values come with their reasons (they may name a booking), so they answer here, not in the address.
		if (r.notes.length) return { sheet, undid: r };
		redirect(303, `/admin/sheets?sheet=${sheet}&done=${id}&removed=${r.removed}&restored=${r.restored}&kept=${r.kept}`);
	}
};
