import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitModelId, modelId } from '../../src/lib/server/catalog';
import { addPicture, kitLooks, kitModelLooks } from '../../src/lib/server/pictures';
import { SAMPLES } from '../../src/lib/server/sample-pictures';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { get } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';

let s: Store;
const photo = () => [...SAMPLES.values()][0];
const none = { mainItemId: null, picture: null, category: null, categoryFrom: null };
beforeEach(async () => {
	s = await openStore(await freshWhere('cc'));
});

async function lightKit() {
	const km = await kitModelId('Light kit', s);
	const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${km}, 'KIT001', 'Light kit 1', '2026-12-14T00:00:00Z')`, s)).lastInsertRowid);
	const head = await modelId('1200 lamp head', 'Lighting', s);
	const stand = await modelId('C-stand', 'Grip', s);
	const [h] = await addItems(head, 1, [], kit, s);
	const [st] = await addItems(stand, 1, [], kit, s);
	return { km, kit, head, stand, h, st };
}

describe('a kit’s main item', () => {
	it('gives the kit its model’s picture and category', async () => {
		const k = await lightKit();
		expect(await addPicture({ kind: 'model', id: k.head }, photo(), 'Lamp head, front', null, s)).toMatchObject({ ok: true });
		expect((await kitLooks([k.kit], s))[k.kit]).toEqual(none);
		await run(sql`UPDATE kits SET main_item_id = ${k.h} WHERE id = ${k.kit}`, s);
		const look = (await kitLooks([k.kit], s))[k.kit];
		expect(look).toMatchObject({ mainItemId: k.h, category: 'Lighting', categoryFrom: 'item' });
		expect(look.picture?.alt).toBe('Lamp head, front');
	});

	it('falls back to the kit model’s own picture when the main item’s model has none', async () => {
		const k = await lightKit();
		await addPicture({ kind: 'kit', id: k.km }, photo(), 'The case, open', null, s);
		await run(sql`UPDATE kits SET main_item_id = ${k.st} WHERE id = ${k.kit}`, s);
		const look = (await kitLooks([k.kit], s))[k.kit];
		expect(look.category).toBe('Grip');
		expect(look.picture?.alt).toBe('The case, open');
	});

	it('stops counting once the item leaves the kit, by any route', async () => {
		const k = await lightKit();
		await run(sql`UPDATE kits SET main_item_id = ${k.h} WHERE id = ${k.kit}`, s);
		await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${k.h}`, s);
		expect((await kitLooks([k.kit], s))[k.kit]).toEqual(none);
	});
});

describe('a kit model’s main model', () => {
	it('gives the kit model its category, and its picture when it has none of its own', async () => {
		const k = await lightKit();
		expect((await kitModelLooks([k.km], s))[k.km]).toEqual({ mainModelId: null, mainModel: null, picture: null, category: null });
		await addPicture({ kind: 'model', id: k.head }, photo(), 'Lamp head, front', null, s);
		await run(sql`UPDATE kit_models SET main_model_id = ${k.head} WHERE id = ${k.km}`, s);
		const look = (await kitModelLooks([k.km], s))[k.km];
		expect(look).toMatchObject({ mainModelId: k.head, mainModel: '1200 lamp head', category: 'Lighting' });
		expect(look.picture?.alt).toBe('Lamp head, front');
		// A picture of its own (the case) comes first.
		await addPicture({ kind: 'kit', id: k.km }, photo(), 'The case, open', null, s);
		expect((await kitModelLooks([k.km], s))[k.km].picture?.alt).toBe('The case, open');
	});

	it('is what a kit shows until the kit has a main item of its own', async () => {
		const k = await lightKit();
		await addPicture({ kind: 'model', id: k.head }, photo(), 'Lamp head, front', null, s);
		await run(sql`UPDATE kit_models SET main_model_id = ${k.head} WHERE id = ${k.km}`, s);
		const inherited = (await kitLooks([k.kit], s))[k.kit];
		expect(inherited).toMatchObject({ mainItemId: null, category: 'Lighting', categoryFrom: 'kind' });
		expect(inherited.picture?.alt).toBe('Lamp head, front');
		await run(sql`UPDATE kits SET main_item_id = ${k.st} WHERE id = ${k.kit}`, s);
		const own = (await kitLooks([k.kit], s))[k.kit];
		expect(own).toMatchObject({ mainItemId: k.st, category: 'Grip', categoryFrom: 'item' });
		// The stand has no picture, so the kit keeps its kind's.
		expect(own.picture?.alt).toBe('Lamp head, front');
	});
});

describe('the spreadsheets carry them', () => {
	const apply = async (k: 'items' | 'kit_models', csv: string) => {
		const plan = await checkSheet(k, csv, null, new Date(), s);
		const r = await applySheet(k, csv, plan.print, null, new Date(), s);
		return { plan, r };
	};
	it('sets a main item from the Items sheet, says when it can’t, exports it back, and Undo puts it back', async () => {
		const k = await lightKit();
		const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
		const { plan, r } = await apply('items', `code,kit_main\n${await code(k.h)},yes\n`);
		expect(plan.rows[0]).toMatchObject({ action: 'change', changes: ['the main item of Light kit 1'] });
		expect((await kitLooks([k.kit], s))[k.kit].mainItemId).toBe(k.h);
		const lines = (await exportSheet('items', s)).split('\r\n');
		expect(lines[0]).toContain(',kit,kit_main,location,other_codes,notes');
		const hc = await code(k.h);
		expect(lines.find((l) => l.startsWith(`${hc},`))).toContain(',KIT001,yes,');
		expect((await checkSheet('items', await exportSheet('items', s), null, new Date(), s)).changed).toBe(0);
		const out = await checkSheet('items', `code,model,kit,kit_main\n${await code(k.st)},,-,yes\nNEW1,C-stand,,yes\n`, null, new Date(), s);
		expect(out.problems.map((p) => p.message)).toEqual([expect.stringContaining('isn’t in a kit'), 'A main item needs a kit: name its kit in the kit column.']);
		if (!r.ok) throw new Error();
		expect(await undoSheet(r.id, null, new Date(), s)).toMatchObject({});
		expect((await kitLooks([k.kit], s))[k.kit].mainItemId).toBeNull();
	});

	it('sets a kit model’s main model from its sheet, by a model already here', async () => {
		const k = await lightKit();
		const { plan } = await apply('kit_models', 'name,main_model\nLight kit,1200 lamp head\nNew kit,No such model\n');
		expect(plan.rows[0]).toMatchObject({ action: 'change', changes: ['main model (none) → 1200 lamp head'] });
		expect(plan.problems[0].message).toBe('No model is called No such model. Bring it in on the Models sheet first, or check the spelling.');
		expect((await kitModelLooks([k.km], s))[k.km].mainModelId).toBe(k.head);
		expect(await exportSheet('kit_models', s)).toContain('Light kit,1200 lamp head');
		await apply('kit_models', 'name,main_model\nLight kit,-\n');
		expect((await kitModelLooks([k.km], s))[k.km].mainModelId).toBeNull();
	});
});