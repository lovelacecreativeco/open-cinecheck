// Label designs with names: as many as you like for each size, one default for each kind of gear, checked again on every
// read so a damaged one prints the built-in way; only someone who may change settings saves or deletes one; the design
// from before there were names is carried over; and a kit's label lists what is really in the kit.
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { kitContents, startingDesign } from '../../src/lib/server/label-design';
import { changeDesign, designById, designNames, designsFor, makeDesign, MAX_DESIGNS, removeDesign, type DesignInput } from '../../src/lib/server/label-designs';
import { BUILT_IN_GRIDS } from '../../src/lib/server/label-grids';
import { qrPath } from '../../src/lib/server/qr';
import { setSetting } from '../../src/lib/server/settings';
import { actions } from '../../src/routes/admin/labels/design/+page.server';
import { freshWhere, onPostgres } from '../fresh-db';

let s: Store, where: string;
const roll = BUILT_IN_GRIDS.roll2x1, sheet = BUILT_IN_GRIDS.sheet30, plain = startingDesign(roll);
beforeEach(async () => {
	s = await openStore((where = await freshWhere('cc-design')));
	useStore(s);
});
const make = async (name: string, input: DesignInput = {}, format = 'roll2x1') => {
	const r = await makeDesign(format, format === 'sheet30' ? sheet : roll, { template: plain, ...input, name }, null, s);
	if (!r.ok) throw new Error(r.message);
	return r.id;
};
const defaults = async () => (await designNames(s)).filter((d) => d.isDefault).map((d) => `${d.format} ${d.kind} ${d.name}`).sort();

const who = (role: 'admin' | 'staff') => ({ staff: { id: null, name: 'Sam', role, perms: role === 'admin' ? ['settings', 'labels'] : ['labels'] } });
const post = (fields: Record<string, string>, role: 'admin' | 'staff' = 'admin', at = 'format=roll2x1') => {
	const form = new FormData();
	for (const [k, v] of Object.entries(fields)) form.set(k, v);
	return { url: new URL(`http://x/admin/labels/design?${at}`), request: new Request('http://x/', { method: 'POST', body: form }), locals: who(role) } as never;
};

describe('designs with names', () => {
	it('one prints by itself for each size and kind, and a new default takes the place of the last', async () => {
		const a = await make('Ours', { isDefault: true }), b = await make('Cables', { kind: 'item', isDefault: true });
		await make('Sheet one', { isDefault: true }, 'sheet30');
		expect(await defaults()).toEqual(['roll2x1 any Ours', 'roll2x1 item Cables', 'sheet30 any Sheet one']);
		const c = await make('Newer', { isDefault: true });
		expect(await defaults()).toEqual(['roll2x1 any Newer', 'roll2x1 item Cables', 'sheet30 any Sheet one']);
		// Changing what it is for makes it the default there, and leaves no default behind.
		await changeDesign(c, roll, { kind: 'item' }, null, s);
		expect(await defaults()).toEqual(['roll2x1 item Newer', 'sheet30 any Sheet one']);
		expect((await designById(b, roll, s))!.isDefault).toBe(false);
		expect((await designsFor('roll2x1', roll, s)).map((d) => d.name)).toEqual(['Newer', 'Cables', 'Ours']);
		expect((await designById(a, roll, s))!.template).toEqual(plain);
	});

	it('says what prints instead when the default is deleted', async () => {
		const any = await make('Ours', { isDefault: true }), kit = await make('Cases', { kind: 'kit', isDefault: true }), spare = await make('Spare');
		expect(await removeDesign(spare, null, s)).toMatchObject({ instead: null });
		expect(await removeDesign(kit, null, s)).toMatchObject({ name: 'Cases', instead: 'Ours' });
		expect(await removeDesign(any, null, s)).toMatchObject({ instead: 'the built-in layout' });
		expect(await removeDesign(any, null, s)).toBeNull();
	});

	it('refuses a name twice, whatever its capitals, an empty one, a wrong kind, and too many', async () => {
		const id = await make('Ours');
		for (const name of ['ours', ' OURS ']) expect(await makeDesign('roll2x1', roll, { name, template: plain }, null, s)).toMatchObject({ ok: false, field: 'name' });
		await make('Ours', {}, 'sheet30');
		expect(await changeDesign(id, roll, { name: '  ' }, null, s)).toMatchObject({ ok: false, field: 'name' });
		expect(await changeDesign(id, roll, { kind: 'van' }, null, s)).toMatchObject({ ok: false, field: 'kind' });
		expect(await changeDesign(id + 50, roll, { name: 'X' }, null, s)).toMatchObject({ ok: false, field: 'id' });
		for (let i = 1; i < MAX_DESIGNS; i++) await run(sql`INSERT INTO label_designs (name, format, kind, template, is_default, made_at, updated_at) VALUES (${`D${i}`}, 'roll2x1', 'any', '{}', 0, 'x', 'x')`, s);
		expect(await makeDesign('roll2x1', roll, { name: 'One more', template: plain }, null, s)).toMatchObject({ ok: false, message: expect.stringContaining('the most there can be') });
	});

	it('two people making a default at once leave exactly one', async () => {
		// Two processes on SQLite wait for each other; two connections in one process can’t, so there they share one.
		const other = onPostgres() ? await openStore(where) : s;
		const made = await Promise.all(Array.from({ length: 12 }, (_, i) => makeDesign('roll2x1', roll, { name: `D${i}`, template: plain, isDefault: true }, null, i % 2 ? s : other)));
		expect(made.every((r) => r.ok)).toBe(true);
		expect(await defaults()).toHaveLength(1);
		expect(await designNames(s)).toHaveLength(12);
	});

	it('the database itself refuses two defaults for one size and kind', async () => {
		const a = await make('A', { isDefault: true }), b = await make('B');
		await expect(run(sql`UPDATE label_designs SET is_default = 1 WHERE id = ${b}`, s)).rejects.toThrow();
		expect((await designById(a, roll, s))!.isDefault).toBe(true);
	});

	it('that is damaged or empty has no drawing, so the built-in layout prints', async () => {
		const id = await make('Ours', { isDefault: true });
		for (const bad of ['{not json', '{}', '{"elements":[]}', '{"elements":[{"type":"script"}]}']) {
			await run(sql`UPDATE label_designs SET template = ${bad} WHERE id = ${id}`, s);
			expect((await designById(id, roll, s))!.template, bad).toBeNull();
		}
	});

	it('the one design per size from before is carried over, and prints as it did', async () => {
		await setSetting('label_design:roll2x1', JSON.stringify(plain));
		await setSetting('label_design:label-stocks:7', JSON.stringify(plain));
		await setSetting('label_designers', 'not one');
		const step = readFileSync(`migrations/${onPostgres() ? 'postgres' : 'sqlite'}/060_label_designs.sql`, 'utf8');
		await s.script(step.slice(step.indexOf('INSERT INTO label_designs')));
		expect(await defaults()).toEqual(['label-stocks:7 any Our label', 'roll2x1 any Our label']);
		expect((await designsFor('roll2x1', roll, s))[0].template).toEqual(plain);
	});
});

describe('the designer’s form', () => {
	const good = JSON.stringify(plain);
	it('needs a code to scan, and arrives whole; a refused one keeps what was saved', async () => {
		const id = await make('Ours'), at = `format=roll2x1&design=${id}`;
		const bare = JSON.stringify({ elements: plain.elements.filter((e) => e.type !== 'qr') });
		expect(await actions.save(post({ template: bare, name: 'Ours', kind: 'any' }, 'admin', at))).toMatchObject({ status: 400, data: { error: expect.stringContaining('needs its QR code'), field: 'template' } });
		expect(await actions.save(post({ template: '[{', name: 'Ours' }, 'admin', at))).toMatchObject({ status: 400 });
		expect(await actions.save(post({ template: `[${' '.repeat(130_001)}]`, name: 'Ours' }, 'admin', at))).toMatchObject({ status: 400, data: { error: 'That design is too big to save.' } });
		expect((await designById(id, roll, s))!.template).toEqual(plain);
		await expect(actions.save(post({ template: good, name: 'Renamed', kind: 'kit', is_default: 'on' }, 'admin', at))).rejects.toMatchObject({ status: 303, location: expect.stringContaining(`design=${id}`) });
		expect(await designById(id, roll, s)).toMatchObject({ name: 'Renamed', kind: 'kit', isDefault: true });
	});

	it('saves, copies and deletes only for someone who may change settings, on a size that is offered', async () => {
		const id = await make('Ours', { isDefault: true }), at = `format=roll2x1&design=${id}`, sent = { template: good, name: 'Mine', kind: 'any' };
		for (const act of ['save', 'copy', 'remove'] as const) await expect(actions[act](post(sent, 'staff', at))).rejects.toMatchObject({ status: 403 });
		await expect(actions.save(post(sent, 'admin', 'format=nope'))).rejects.toMatchObject({ status: 404 });
		expect(await designNames(s)).toHaveLength(1);
		await expect(actions.copy(post({}, 'admin', at))).rejects.toMatchObject({ status: 303 });
		await expect(actions.copy(post({}, 'admin', at))).rejects.toMatchObject({ status: 303 });
		expect((await designNames(s)).map((d) => [d.name, d.isDefault])).toEqual([['Ours', true], ['Ours copy', false], ['Ours copy 2', false]]);
		await expect(actions.remove(post({}, 'admin', at))).rejects.toMatchObject({ status: 303 });
		expect(await designNames(s)).toHaveLength(2);
	});

	it('somebody who may only print tries a look, and is asked which labels before it is used once', async () => {
		expect(await actions.show(post({ template: good, look: 'code', name: 'x', kind: 'any' }, 'staff'))).toMatchObject({ template: { from: { look: 'code' } } });
		expect(await actions.once(post({ template: good, name: 'x', kind: 'any' }, 'staff'))).toMatchObject({ status: 400, data: { error: expect.stringContaining('Choose which labels') } });
	});
});

describe('what a label says', () => {
	it('a kit’s label lists what is in it by model, without retired or lost gear', async () => {
		const [cam, bat] = [await modelId('Camera', 'Cameras', s), await modelId('Battery', 'Power', s)];
		const km = (await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Camera kit', 'x')`, s)).lastInsertRowid;
		const kit = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${km}, 'KIT-1', 'Camera kit 1', 'x')`, s)).lastInsertRowid;
		await addItems(cam, 1, [], null, s);
		await addItems(bat, 3, [], null, s);
		await run(sql`UPDATE items SET kit_id = ${kit}`, s);
		const codes = await all<{ id: number; code: string }>(sql`SELECT id, code FROM items WHERE model_id = ${bat} ORDER BY id`, s);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${codes[0].id}`, s);
		await run(sql`UPDATE items SET status = 'retired' WHERE id = ${codes[1].id}`, s);
		const list = (await kitContents(['KIT-1', 'KIT-2'], s)).get('KIT-1')!;
		expect(list.map((x) => x.name)).toEqual(['Battery', 'Camera']);
		expect(list[0].code).toBe(codes[2].code);
		expect((await kitContents([], s)).size).toBe(0);
	});

	it('the designer’s QR draws the same squares the print does', async () => {
		const { default: QRCode } = await import('qrcode');
		const { path, n } = qrPath('CAM-0042');
		const on = new Set<string>();
		for (const m of path.matchAll(/M(\d+) (\d+)h(\d+)v1/g)) for (let i = 0; i < +m[3]; i++) on.add(`${+m[1] + i},${m[2]}`);
		const real = QRCode.create('CAM-0042', { errorCorrectionLevel: 'M' }).modules;
		expect(n).toBe(real.size);
		for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) expect(on.has(`${c},${r}`)).toBe(!!real.get(r, c));
	});
});
