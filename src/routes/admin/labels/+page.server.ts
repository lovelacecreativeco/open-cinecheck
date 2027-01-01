import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { int } from '$lib/server/forms';
import { can } from '$lib/permissions';
import { BLANKS_MAX, blankSheets, dropBlanks, makeBlanks } from '$lib/server/label-blanks';
import { sql } from 'kysely';
import { cut } from '$lib/server/more';
import { all, audit, get } from '$lib/server/db';
import { findByCode } from '$lib/server/scan-out';
import { labelsFor, SCOPE_KEYS, scopeFrom } from '$lib/server/label-data';
import { labelCards } from '$lib/server/label-cards';
import { formatChoices, STOCK_COOKIE } from '$lib/server/label-formats';
import { gridOf } from '$lib/server/label-grids';
import { trimIn } from '$lib/label-template';
import { readSettings } from '$lib/server/settings';
import { dropLabels, labelCount, labelsWaiting, printedLately, putBack, queueLabels } from '$lib/server/label-queue';

/**
 * Finds what was typed to put another label with the ones that were ticked: a code, or a kit's name.
 * @returns Its place in the address, or why there is none.
 */
async function another(typed: string): Promise<[string, number] | string> {
	const hit = await findByCode(typed);
	if (hit?.kind === 'model') return `“${typed}” is counted. Print its label from its model’s page.`;
	if (hit) return [hit.kind === 'kit' ? 'kits' : 'ids', hit.id];
	const kit = await get<{ id: number }>(sql`SELECT id FROM kits WHERE status NOT IN ('retired', 'lost') AND lower(name) = ${typed.toLowerCase()} ORDER BY id LIMIT 1`);
	return kit ? ['kits', kit.id] : `Nothing has the code or the kit name “${typed.slice(0, 60)}”.`;
}

/**
 * What is to be printed (`?ids`, `?kits`, `?item`, `?kit`, `?model`, `?what=kits`, `?what=waiting` for the print list, or
 * everything), the label sheets and rolls to choose from (`?format`, or the one printed on last), and for that one a
 * picture of each way to print, drawn from the labels that were chosen. `?add` puts one more with those that were
 * ticked: a code, or a kit's name.
 * @throws error(403) without `labels`; redirect(303) to the address that names them, once `?add` or the Kits page's ticks are read.
 */
export const load = async ({ url, locals, cookies }) => {
	requirePerm(locals, 'labels');
	const typed = (url.searchParams.get('add') ?? '').trim(), more = typed ? await another(typed) : null;
	// The Kits page sends its ticks as `ids` like every list, with `of=kits` beside them.
	if (url.searchParams.get('of') === 'kits' || Array.isArray(more)) {
		const p = new URLSearchParams([...url.searchParams].filter(([k]) => k === 'format' || SCOPE_KEYS.includes(k)).map(([k, v]) => [k === 'ids' && url.searchParams.get('of') === 'kits' ? 'kits' : k, v]));
		if (Array.isArray(more)) p.append(more[0], String(more[1]));
		redirect(303, `/admin/labels?${p}`);
	}
	const scope = scopeFrom(url.searchParams);
	const labels = await labelsFor(scope), count = labels.length;
	const named =
		scope.kind === 'model' ? (await get<{ name: string }>(sql`SELECT name FROM models WHERE id = ${scope.id}`))?.name
		: scope.kind === 'item' ? (await get<{ name: string }>(sql`SELECT code AS name FROM items WHERE id = ${scope.id}`))?.name
		: scope.kind === 'kit' ? (await get<{ name: string }>(sql`SELECT name FROM kits WHERE id = ${scope.id}`))?.name
		: null;
	const models = await all<{ id: number; name: string }>(sql`SELECT id, name FROM models ORDER BY lower(name)`);
	const choices = await formatChoices();
	const admin = locals.staff?.role === 'admin';
	const pick = (id: string | null | undefined) => choices.formats.find((f) => f.id === id);
	const stock = pick(url.searchParams.get('format')) ?? pick(cookies.get(STOCK_COOKIE)) ?? choices.formats[0], grid = gridOf(stock.id, stock.stock)!, s = await readSettings();
	const waiting = await labelCount();
	const list = scope.kind === 'waiting' ? cut(url, await labelsWaiting()) : null;
	const lately = await printedLately(), blanks = await blankSheets();
	// “Next: add somebody and check something out” is for a shop that never did.
	const first = !(await get(sql`SELECT id FROM bookings WHERE status IN ('out', 'returned') LIMIT 1`));
	const kits = scope.kind === 'items' || scope.kind === 'picked' ? await all<{ name: string }>(sql`SELECT name FROM kits WHERE status NOT IN ('retired', 'lost') ORDER BY lower(name) LIMIT 500`) : [];
	return {
		kits: kits.map((k) => k.name), missed: typeof more === 'string' ? more : null,
		blanks, first, made: url.searchParams.has('made') && scope.kind === 'blank', waiting, list, lately, scope, count, named, models,
		formats: choices.formats.map((f) => ({ k: f.id, label: f.label, sheet: f.sheet, perPage: f.perPage })),
		stock: { id: stock.id, sheet: stock.sheet, perPage: stock.perPage, w: grid.labelW, h: grid.labelH, page: stock.sheet ? null : `${trimIn(grid.pageW)} × ${trimIn(grid.pageH)} in` }, look: s.look, mayChange: can(locals.staff, 'settings'), cards: await labelCards(labels, stock, s.name),
		manage: admin ? [...choices.manage, ...choices.off.map((p) => ({ label: `Another roll or sheet? Turn on ${p.name}`, href: `/admin/settings/plugins#plugin-${p.id}` }))] : [], query: url.searchParams.toString()
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Puts the labels the page shows on the print list, to print later with the others.
	 * @returns How many were added.
	 * @throws error(403) without `labels`.
	 */
	add: async ({ request, locals }) => {
		requirePerm(locals, 'labels');
		const f = await request.formData(), p = new URLSearchParams();
		for (const [k, v] of f) if (typeof v === 'string') p.append(k, v);
		const scope = scopeFrom(p);
		if (scope.kind === 'all' || scope.kind === 'waiting' || scope.kind === 'blank') return fail(400, { message: 'Choose which labels first.' });
		const codes = (await labelsFor(scope)).map((l) => l.code);
		const ids = codes.length
			? await all<{ kind: string; id: number }>(
				sql`SELECT 'item' AS kind, id FROM items WHERE code IN (${sql.join(codes.slice(0, 1000))}) UNION ALL SELECT 'kit', id FROM kits WHERE code IN (${sql.join(codes.slice(0, 1000))})`
			)
			: [];
		const n = await queueLabels({ items: ids.filter((r) => r.kind === 'item').map((r) => r.id), kits: ids.filter((r) => r.kind === 'kit').map((r) => r.id) }, locals.staff!.id);
		if (n) await audit('labels_queued', 'labels', null, { labels: n }, locals.staff!.id);
		return { ok: true, message: n ? `${n} ${n === 1 ? 'label is' : 'labels are'} on the print list now.` : 'On the print list already.' };
	},
	/**
	 * Makes a sheet of blank labels, to stick on gear before it is in the list.
	 * @returns fail(400) for a number that can't be.
	 * @throws error(403) without `labels`; redirect(303) to the sheet, ready to print.
	 */
	blank: async ({ request, locals }) => {
		requirePerm(locals, 'labels');
		const n = int(await request.formData(), 'many');
		if (!n || n < 1 || n > BLANKS_MAX) return fail(400, { message: `Make from 1 to ${BLANKS_MAX} blank labels at a time.` });
		redirect(303, `/admin/labels?blank=${(await makeBlanks(n, locals.staff!.id)).at}&made=1`);
	},
	/**
	 * Throws away what is left of a sheet of blank labels.
	 * @returns fail(409) when all of them are on gear.
	 * @throws error(403) without `labels`.
	 */
	dropBlank: async ({ request, locals }) => {
		requirePerm(locals, 'labels');
		const n = await dropBlanks(String((await request.formData()).get('at') ?? ''), locals.staff!.id);
		return n ? { ok: true, message: `${n} blank ${n === 1 ? 'label' : 'labels'} thrown away. Scanning one says it isn’t known.` } : fail(409, { message: 'None of those are left.' });
	},
	/**
	 * Takes one label off the print list, or all of them, without printing.
	 * @returns fail(400) when nothing was named or the box isn’t ticked.
	 * @throws error(403) without `labels`.
	 */
	drop: async ({ request, locals }) => {
		requirePerm(locals, 'labels');
		const f = await request.formData();
		const one = (k: string) => (/^\d{1,9}$/.test(String(f.get(k) ?? '')) ? [Number(f.get(k))] : []);
		if (f.get('all') === 'yes') return { ok: true, message: `${await dropLabels('all', locals.staff!.id)} taken off the print list.` };
		const items = one('item'), kits = one('kit');
		if (!items.length && !kits.length) return fail(400, { message: 'Tick the box to say you mean all of them.' });
		return { ok: true, message: (await dropLabels({ items, kits }, locals.staff!.id)) ? 'Taken off the print list.' : 'It wasn’t on the list any more.' };
	},
	/**
	 * Puts back what was printed at one time, when the printer jammed or the sheet was wrong.
	 * @returns fail(409) when there is nothing to put back.
	 * @throws error(403) without `labels`.
	 */
	back: async ({ request, locals }) => {
		requirePerm(locals, 'labels');
		const n = await putBack(String((await request.formData()).get('at') ?? ''));
		return n ? { ok: true, message: `${n} ${n === 1 ? 'label is' : 'labels are'} on the print list again.` } : fail(409, { message: 'Those are on the list again already, or too long ago.' });
	}
};
