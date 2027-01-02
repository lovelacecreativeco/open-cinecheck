// Record fields: values a plugin adds to models, kit models, items and borrowers. Typed values read the same way on a
// record's page, in a bulk bar and on a sheet; a blank box on the page empties, a blank box in bulk or on a sheet
// leaves alone, and "-" or the Clear tick empties. Fields only administrators change are skipped for anyone else.
// A value belongs to the record that was there when it was set (a reused id never inherits it), and the Pricing
// plugin's old rates move onto the records when it updates.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { bulkFields, fieldViews, listColumns, readFields, saveFields, tickedIds, valuesOf, writeFields } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { fieldFacts, moneyCents, readValue, shownText, usableField } from '../../src/lib/record-fields';
import type { Plugin, RecordField } from '../../src/lib/plugin-api';
import { pricing } from '../../src/plugins/pricing/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const now = () => new Date().toISOString();
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

const FIELDS: RecordField[] = [
	{ key: 'rate', on: ['model', 'kit_model'], label: 'Rate', type: 'money', column: true },
	{ key: 'shelf', on: ['model', 'item'], label: 'Shelf', type: 'text' },
	{ key: 'fragile', on: ['item'], label: 'Fragile', type: 'yesno' },
	{ key: 'size', on: ['item', 'borrower'], label: 'Size', type: 'select', options: [{ value: 's', label: 'Small' }, { value: 'l', label: 'Large' }] },
	{ key: 'budget', on: ['model'], label: 'Budget code', type: 'number', admin: true, min: 1, max: 9999 }
];
const tester: Plugin = { id: 'tester', name: 'Tester', description: 'Fields for the tests.', version: 1, settings: [], migrations: [], fields: FIELDS } as unknown as Plugin;

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-fields'));
	useStore(s);
	setPluginSource(() => [tester, pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${now()})`, s);
	await setEnabled('tester', true, 1, s);
});

describe('reading a typed value', () => {
	it('money, numbers, ticks, choices; blank and "-"', () => {
		const [rate, , fragile, size, budget] = FIELDS;
		expect(moneyCents('$1,250.50')).toBe(125050);
		expect(moneyCents('25')).toBe(2500);
		expect(moneyCents('2.5.0')).toBeNull();
		expect(['.50', '12,50', '1,500', '1,5', '-3', '1.200,00', '12.345.678,9'].map(moneyCents)).toEqual([50, 1250, 150000, 150, null, 120000, 1234567890]);
		expect(readValue(rate, '25.5', true)).toEqual({ set: '2550' });
		expect(readValue(rate, 'lots', true)).toHaveProperty('error');
		expect(readValue(rate, '', true)).toEqual({ clear: true });
		expect(readValue(rate, '', false)).toEqual({ leave: true });
		expect(readValue(rate, '-', false)).toEqual({ clear: true });
		expect(readValue(fragile, 'Yes', false)).toEqual({ set: '1' });
		expect(readValue(fragile, 'no', false)).toEqual({ clear: true });
		expect(readValue(size, 'large', false)).toEqual({ set: 'l' });
		expect(readValue(size, 'huge', false)).toHaveProperty('error');
		expect(readValue(budget, '0', false)).toHaveProperty('error');
		expect(readValue(budget, '12', false)).toEqual({ set: '12' });
		expect(shownText(rate, '2550', 'USD')).toBe('$25.50');
		expect(shownText(size, 'l')).toBe('Large');
		expect(usableField({ ...rate, key: 'Bad Key' })).toBe(false);
		expect(usableField({ ...size, options: [] })).toBe(false);
	});
});

describe('a record’s page', () => {
	it('saves, empties on a blank box, and leaves an administrator’s field to administrators', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		expect((await saveFields('model', m, form({ f_tester__rate: '12.00', f_tester__shelf: 'B2', f_tester__budget: '40' }), 'staff', 1, s)).changed).toBe(2);
		expect((await valuesOf('model', [m], s)).get(m)).toEqual({ f_tester__rate: '1200', f_tester__shelf: 'B2' });
		const views = await fieldViews('model', m, 'staff', s);
		expect(views.find((v) => v.name === 'f_tester__budget')!.locked).toBe(true);
		expect((await saveFields('model', m, form({ f_tester__rate: '', f_tester__shelf: 'B2', f_tester__budget: '40' }), 'admin', 1, s)).changed).toBe(2);
		expect((await valuesOf('model', [m], s)).get(m)).toEqual({ f_tester__shelf: 'B2', f_tester__budget: '40' });
		// A bad value saves nothing and names the field.
		const bad = await saveFields('model', m, form({ f_tester__rate: 'cheap', f_tester__shelf: 'C9' }), 'admin', 1, s);
		expect(bad.errors.f_tester__rate).toMatch(/amount/);
		expect((await valuesOf('model', [m], s)).get(m)!.f_tester__shelf).toBe('B2');
		// The audit counts; it never holds a value.
		const a = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'fields_saved'`, s);
		expect(a.length).toBe(2);
		expect(JSON.stringify(a)).not.toMatch(/B2|1200|40/);
	});

	it('an unticked tick on the page empties it', async () => {
		const m = await modelId('Light', 'Lighting', s);
		const i = Number((await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'L1', 'in_service', ${now()})`, s)).lastInsertRowid);
		await saveFields('item', i, form({ f_tester__fragile: 'yes' }), 'staff', 1, s);
		expect((await valuesOf('item', [i], s)).get(i)).toEqual({ f_tester__fragile: '1' });
		await saveFields('item', i, form({}), 'staff', 1, s);
		expect((await valuesOf('item', [i], s)).get(i)).toBeUndefined();
	});

	it('a value never follows a reused id to a new record', async () => {
		const m = await modelId('Slider', 'Grip', s);
		await saveFields('model', m, form({ f_tester__rate: '9' }), 'admin', 1, s);
		await run(sql`DELETE FROM models WHERE id = ${m}`, s);
		await run(sql`INSERT INTO models (id, name, created_at) VALUES (${m}, 'Other', ${new Date(Date.now() + 5000).toISOString()})`, s);
		expect((await valuesOf('model', [m], s)).get(m)).toBeUndefined();
		expect((await listColumns('model', [m], 'admin', s)).cells[m].f_tester__rate).toBe('');
	});
});

describe('bulk', () => {
	it('blank leaves alone, Clear empties, and only real ticked rows change', async () => {
		const a = await modelId('A', 'X', s);
		const b = await modelId('B', 'X', s);
		await saveFields('model', a, form({ f_tester__rate: '1', f_tester__shelf: 'top' }), 'admin', 1, s);
		const f = form({ f_tester__rate: '5', f_tester__shelf: '', f_tester__budget: '77' });
		f.append('ids', String(a));
		f.append('ids', String(b));
		f.append('ids', '99999');
		f.append('ids', 'nope');
		const ids = await tickedIds('model', f, s);
		expect(ids).toEqual([a, b].sort((x, y) => x - y));
		// A student worker's post: the administrator's field is skipped.
		const plan = await readFields('model', f, 'staff', true, s);
		expect(plan.writes.map((w) => w.l.field.key)).toEqual(['rate']);
		expect(await writeFields('model', ids, plan, s)).toBe(2);
		const v = await valuesOf('model', ids, s);
		expect(v.get(a)).toEqual({ f_tester__rate: '500', f_tester__shelf: 'top' });
		expect(v.get(b)).toEqual({ f_tester__rate: '500' });
		// Clear empties on all of them; the same values again change nothing.
		const c = form({ f_tester__shelf__clear: 'yes', f_tester__rate: '5' });
		expect(await writeFields('model', ids, await readFields('model', c, 'admin', true, s), s)).toBe(1);
		expect((await valuesOf('model', [a], s)).get(a)).toEqual({ f_tester__rate: '500' });
		expect((await bulkFields('model', 'staff', s)).map((x) => x.name)).toEqual(['f_core__brand', 'f_tester__rate', 'f_tester__shelf']);
	});
});

describe('sheets', () => {
	it('carry the fields out and back, and Undo puts the old value back', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		await saveFields('model', m, form({ f_tester__rate: '25', f_tester__shelf: 'A1' }), 'admin', 1, s);
		const out = await exportSheet('models', s);
		expect(out.split('\n')[0]).toMatch(/rate.*shelf.*budget/i);
		expect(out).toMatch(/Camera.*25\.00.*A1/);
		// Checked back unchanged: nothing to do.
		const same = await checkSheet('models', out, 1, new Date(), s);
		expect(same.changed).toBe(0);
		expect(same.problems).toEqual([]);
		// A new rate, a cleared shelf, a bad budget on a second row.
		const header = out.split('\n')[0];
		const cols = header.split(',').map((c) => c.trim().toLowerCase());
		const row = (name: string, vals: Record<string, string>) => cols.map((c) => (c === 'name' ? name : c === 'category' ? 'Cameras' : (vals[c] ?? ''))).join(',');
		const text = [header, row('Camera', { rate: '30', shelf: '-' }), row('Lens', { budget: 'lots' })].join('\n');
		const plan = await checkSheet('models', text, 1, new Date(), s);
		expect(plan.problems.map((p) => p.line)).toEqual([3]);
		expect(plan.problems[0].message).toMatch(/Budget code/);
		const r = await applySheet('models', text, plan.print, 1, new Date(), s);
		expect(r.ok).toBe(true);
		expect((await valuesOf('model', [m], s)).get(m)).toEqual({ f_tester__rate: '3000' });
		const u = await undoSheet((r as { id: number }).id, 1, new Date(), s);
		expect(u).not.toHaveProperty('refused');
		expect((await valuesOf('model', [m], s)).get(m)).toEqual({ f_tester__rate: '2500', f_tester__shelf: 'A1' });
	});
});

describe('Pricing moves its old rates onto the records, and its value to the core', () => {
	it('every rate and value is kept, and invoices still read them', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		const gone = await modelId('Gone', 'Cameras', s);
		// The plugin as it was before the move.
		setPluginSource(() => [tester, { ...pricing, migrations: pricing.migrations.slice(0, 2) }]);
		await setEnabled('pricing', true, 1, s);
		const made = (id: number) => get<{ created_at: string }>(sql`SELECT created_at FROM models WHERE id = ${id}`, s).then((r) => r!.created_at);
		await run(sql`INSERT INTO p_pricing_rates (target, day_cents, replacement_cents, made) VALUES (${'m' + m}, 2500, 90000, ${await made(m)})`, s);
		await run(sql`INSERT INTO p_pricing_rates (target, day_cents, replacement_cents, made) VALUES (${'m' + gone}, NULL, 1000, ${await made(gone)})`, s);
		// The update.
		setPluginSource(() => [tester, pricing]);
		await setEnabled('pricing', true, 1, s);
		const v = await valuesOf('model', [m, gone], s);
		expect(v.get(m)).toMatchObject({ f_pricing__day_rate: '2500', f_core__value: '90000' });
		expect(v.get(gone)).toEqual({ f_core__value: '1000' });
		const rate = await get<{ day_cents: number; replacement_cents: number }>(sql`SELECT day_cents, replacement_cents FROM p_pricing_rates WHERE target = ${'m' + m}`, s);
		expect({ day: Number(rate!.day_cents), value: Number(rate!.replacement_cents) }).toEqual({ day: 2500, value: 90000 });
	});
});

describe('who sets a price', () => {
	it('staff see Pricing’s day rate and value but cannot change them; an administrator can', async () => {
		await setEnabled('pricing', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		await saveFields('model', m, form({ f_pricing__day_rate: '33.33', f_core__value: '900' }), 'admin', 1, s);
		const r = await saveFields('model', m, form({ f_pricing__day_rate: '0.01', f_core__value: '1' }), 'staff', 1, s);
		expect(r.changed).toBe(0);
		expect((await valuesOf('model', [m], s)).get(m)).toEqual({ f_pricing__day_rate: '3333', f_core__value: '90000' });
		expect((await fieldViews('model', m, 'staff', s)).filter((v) => v.name.startsWith('f_pricing__')).every((v) => v.locked)).toBe(true);
		expect((await bulkFields('model', 'staff', s)).some((v) => JSON.stringify(v).includes('f_pricing__'))).toBe(false);
	});
});

describe('what a record says about its fields', () => {
	it('says what is filled in, sentences last, and names the rest in one line', () => {
		const long = 'A full-frame mirrorless body with two batteries and a card.';
		expect(fieldFacts([{ label: 'About', shown: long }, { label: 'Brand', shown: '' }, { label: 'Rate', shown: '$25.00' }, { label: 'Lab', shown: '' }])).toEqual([
			{ label: 'Rate', value: '$25.00' }, { label: 'About', value: long, row: true }, { label: 'Not filled in', value: 'Brand, Lab', row: true }
		]);
		expect(fieldFacts([])).toEqual([]);
	});
	it('keeps two fields of the same name apart', () => {
		expect(fieldFacts([{ label: 'Brand', shown: 'Canon' }, { label: 'Brand', shown: 'House' }])).toEqual([{ label: 'Brand', value: 'Canon' }, { label: 'Brand', value: 'House' }]);
	});
	it('an amount is shown in the money the place uses, once something says which that is', async () => {
		const m = await modelId('Camera', 'Cameras', s), shown = async () => (await fieldViews('model', m, 'admin', s)).find((f) => f.name === 'f_tester__rate')!.shown;
		await setEnabled('pricing', false, 1, s);
		await saveFields('model', m, form({ f_tester__rate: '12.00' }), 'admin', 1, s);
		expect(await shown()).toBe('12.00');
		await setEnabled('pricing', true, 1, s);
		expect(await shown()).toBe('$12.00');
	});
});
