import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { recordLinks, recordParts } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { error, fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate, run } from '$lib/server/db';
import { text, int } from '$lib/server/forms';
import { shownCode } from '$lib/item-code';
import { codesOf, codesProblem, codesText, parseCodes, readScan, setCodes, writeCode } from '$lib/server/item-codes';
import { changeKit } from '$lib/server/gear-records';
import { kitShelves, locations } from '$lib/server/locations';
import { breakUpKit, putInKit, takeOutOfKit } from '$lib/server/gear-changes';
import { kitWaits } from '$lib/server/service-status';
import { checkKits } from '$lib/server/kit-contents';
import { kitLooks, modelPictures } from '$lib/server/pictures';

const kitOr404 = async (id: number) => {
	const k = await get<{ id: number; code: string; name: string; status: string; kit_model: string; kit_model_id: number }>(
		sql`SELECT k.id, k.code, k.name, k.status, km.name AS kit_model, km.id AS kit_model_id FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE k.id = ${id}`
	);
	if (!k) error(404, 'No such kit');
	return k;
};
const kitOut = async (id: number) => !!await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${id} AND in_at IS NULL`);

/**
 * One kit: what is in it, its picture, its codes and whether it is out. 404 when there is no such kit.
 * @throws error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	const kit = await kitOr404(Number(params.id));
	const items = await all<{ id: number; code: string; serial: string; status: string; model: string; model_id: number; category: string | null; out: number }>(
		sql`SELECT i.id, i.code, i.serial, i.status, m.name AS model, m.id AS model_id, c.name AS category, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
		    FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN categories c ON c.id = m.category_id WHERE i.kit_id = ${kit.id} ORDER BY m.name, i.code`
	);
	const look = (await kitLooks([kit.id]))[kit.id];
	// The main item first, then the rest as before.
	items.sort((a, b) => Number(b.id === look.mainItemId) - Number(a.id === look.mainItemId));
	const pictures = (await modelPictures({ modelIds: items.map((i) => i.model_id) })).models;
	const codes = await codesOf({ kitId: kit.id });
	return {
		check: (await checkKits([kit.id]))[kit.id] ?? null, waits: await kitWaits(kit.id), kit, items, look, pictures, codes,
		codesText: codesText(codes.map(writeCode)), parts: await recordParts(locals.staff!, { kind: 'kit', id: kit.id }),
		links: can(locals.staff, 'catalog') ? await recordLinks({ kind: 'kit', id: kit.id, code: kit.code }) : [], out: await kitOut(kit.id),
		created: url.searchParams.has('created'), shelves: await kitShelves(kit.id), locations: await locations()
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('kit'),
	/**
	 * Puts a piece in the kit. One that is in another kit is moved only when `move` says so: the page offers it. Refused
	 * while the kit or the piece is out, or when bookings ahead need every loose one.
	 * @returns fail(400) with what to put right, when it was refused; `move` names the piece and its kit, to ask again.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	add: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const kit = await kitOr404(Number(params.id));
		const f = await request.formData(), scanned = text(f, 'code', 200), move = f.get('move') === 'yes';
		const code = await readScan(scanned);
		const it = await get<{ id: number; code: string; model: string }>(sql`SELECT i.id, i.code, m.name AS model FROM items i JOIN models m ON m.id = i.model_id WHERE upper(i.code) = upper(${code})`);
		if (!it) return fail(400, { which: 'add', message: `No item has the code ${shownCode(scanned) || '(nothing scanned)'}.` });
		const r = await putInKit({ kitId: kit.id, itemId: it.id, move }, locals.staff!.id);
		if (r.ok) return { which: 'add', ok: r.message };
		return fail(400, { which: 'add', message: r.message, ...('inKit' in r ? { move: { code: it.code, what: it.model, kit: r.inKit.name } } : {}) });
	},
	/**
	 * Takes the kit apart: its pieces are loose items again and the kit is retired. Refused while it is out or set aside,
	 * and while bookings ahead need it.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	breakUp: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const kit = await kitOr404(Number(params.id));
		if ((await request.formData()).get('sure') !== 'yes') return fail(400, { which: 'breakUp', message: 'Tick the box to say you mean it.' });
		const r = await breakUpKit(kit.id, locals.staff!.id);
		return r.ok ? { which: 'breakUp', ok: r.message } : fail(409, { which: 'breakUp', message: r.message });
	},
	/**
	 * Takes a piece out of the kit. It is a loose item again.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	remove: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const kit = await kitOr404(Number(params.id));
		const itemId = int(await request.formData(), 'item');
		const r = await takeOutOfKit({ kitId: kit.id, itemId: itemId ?? 0 }, locals.staff!.id);
		return r.ok ? { which: 'remove', ok: r.message } : fail(409, { which: 'remove', message: r.message });
	},
	/** Make one of the kit's items its main item (the kit then shows its model's picture and category), or none. */
	main: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const kit = await kitOr404(Number(params.id));
		const itemId = int(await request.formData(), 'item');
		if (!itemId) {
			await run(sql`UPDATE kits SET main_item_id = NULL WHERE id = ${kit.id}`);
			await audit('kit_main_item', 'kit', kit.id, { item: 0 }, locals.staff!.id);
			return { which: 'main', ok: 'No main item now. The kit shows its kind’s own picture, if it has one.' };
		}
		const it = await get<{ id: number; model: string; code: string }>(
			sql`SELECT i.id, m.name AS model, i.code FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${itemId} AND i.kit_id = ${kit.id}`
		);
		if (!it) return fail(400, { which: 'main', message: 'That item isn’t in this kit. Put it in first.' });
		await run(sql`UPDATE kits SET main_item_id = ${it.id} WHERE id = ${kit.id}`);
		await audit('kit_main_item', 'kit', kit.id, { item: it.id }, locals.staff!.id);
		return { which: 'main', ok: `${it.model} (${it.code}) is the main item. The kit shows its picture and category.` };
	},
	/**
	 * Saves what stands on "About this kit": its name, where it is kept, its other codes and its status. All or none.
	 * Its printed label stays good, since a label holds the code and not the name.
	 * @returns fail(400) with what to put right, when it was refused; `typed` gives back what was typed.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	save: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const kit = await kitOr404(Number(params.id)), f = await request.formData(), typed = {
			name: text(f, 'name', 80), location: text(f, 'location', 200), codes: text(f, 'codes', 1000), status: text(f, 'status', 20)
		};
		const no = (field: string, message: string) => fail(400, { which: 'save', field, message, typed });
		if (!['in_service', 'maintenance', 'retired', 'lost'].includes(typed.status)) return no('status', 'Choose a status.');
		return await immediate(async () => {
			const codes = parseCodes(typed.codes, (await codesOf({ kitId: kit.id })).map(writeCode)), why = await codesProblem(codes, { kitId: kit.id });
			if (why) return no('codes', why);
			// Its pieces are moved only when the place was changed, or when they are asked to stand together.
			const was = (await kitShelves(kit.id))[0]?.name ?? '', move = f.has('location') && (typed.location !== was || f.get('together') === 'yes');
			const r = await changeKit(kit.id, {
				name: typed.name === kit.name ? undefined : typed.name, status: typed.status === kit.status ? undefined : typed.status as 'in_service',
				location: move ? typed.location : undefined
			}, locals.staff!.id);
			if (!r.ok) return no(r.field ?? '', r.message);
			if (codesText(codes) !== codesText((await codesOf({ kitId: kit.id })).map(writeCode))) {
				await setCodes({ kitId: kit.id }, codes);
				await audit('kit_codes', 'kit', kit.id, { codes: codesText(codes) }, locals.staff!.id);
			}
			return { which: 'save', ok: move ? 'Saved. The place is on every item in the kit.' : 'Saved.' };
		});
	}
};
