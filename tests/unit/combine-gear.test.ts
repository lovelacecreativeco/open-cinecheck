// Two records of the same gear made one (src/lib/server/combine-gear.ts), with every plugin's tables there. Beside the
// examples, random catalogs: nothing booked, owned, printed or signed for may be lost, and nothing may still name the
// record that went.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, applyImport, modelId, kitModelId } from '../../src/lib/server/catalog';
import { availableFor, countOut, createBooking, findByCode, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { addOption, convertModel, setStock } from '../../src/lib/server/stock';
import { combineChoices, combineGear, combinePreview, likeness } from '../../src/lib/server/combine-gear';
import { combinedInto, earlierNames } from '../../src/lib/server/combined';
import { contentsOf, setContents } from '../../src/lib/server/kit-contents';
import { applySheet, checkSheet, exportSheet } from '../../src/lib/server/sheets';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { mergePeople } from '../../src/lib/server/merge-people';
import { linesPrint, stateOf } from '../../src/plugins/checkout-agreement/index';
import { PLUGINS } from '../../src/plugins/registry';
import { allColumns, freshWhere, onPostgres } from '../fresh-db';

let s: Store;
const now = new Date().toISOString(), H = 3600_000;
beforeAll(() => { process.env.SECRET_KEY = 'a-test-key-of-thirty-two-letters'; });
beforeEach(async () => {
	s = await openStore(await freshWhere('combine'));
	setPluginSource(() => PLUGINS);
});
const everyPlugin = async () => { for (const p of PLUGINS) if (p.id !== 'hours') await setEnabled(p.id, true, null, s); };
const person = async (name = 'Ada Park') => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, '', ${now})`, s)).lastInsertRowid);
const counted = async (name: string, n: number) => {
	const id = await modelId(name, '', s);
	const c = await convertModel(id, 'bulk', null, s);
	if (!c.ok) throw new Error(c.message);
	if (n) await setStock(id, null, n, 0, null, s);
	return id;
};
type Line = { target: { modelId: number; optionId?: number } | { kitModelId: number }; qty: number };
const book = async (lines: Line[], from = 1, who?: number) => {
	const b = await createBooking({ borrowerId: who ?? (await person()), pickupAt: new Date(Date.now() + from * H), returnAt: new Date(Date.now() + (from + 2) * H), lines, staffId: null }, s);
	if (!b.ok) throw new Error(JSON.stringify(b));
	return b.id;
};
const combine = (kind: 'model' | 'kit_model', keep: number, from: number, name: string | null = null) => combineGear(kind, keep, from, name, null, PLUGINS, s);
const rows = (q: string, ...p: unknown[]) => s.query<Record<string, unknown>>(q, p);
const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v)));

describe('combining two models', () => {
	it('moves items and bookings, and one booking with both has one line of them', async () => {
		const a = await modelId('LED panel', 'Lighting', s), b = await modelId('LED Panels', '', s);
		await addItems(a, 2, [], null, s);
		const theirs = await addItems(b, 3, [], null, s);
		const both = await book([{ target: { modelId: a }, qty: 1 }, { target: { modelId: b }, qty: 2 }], 0.1);
		const one = await book([{ target: { modelId: b }, qty: 1 }], 0.1);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${theirs[0]}`, s))!.code;
		expect(await scanOut(both, code, null, new Date(), s)).toMatchObject({ ok: true });
		expect(await combinePreview('model', b, PLUGINS, s)).toEqual([{ what: 'Bookings', n: 2 }, { what: 'Items', n: 3 }]);
		expect(await combine('model', a, b)).toMatchObject({ ok: true, id: a, name: 'LED panel' });
		expect(plain(await rows('SELECT booking_id, model_id, qty FROM booking_lines ORDER BY booking_id'))).toEqual([{ booking_id: both, model_id: a, qty: 3 }, { booking_id: one, model_id: a, qty: 1 }]);
		expect(Number((await rows('SELECT count(*) AS n FROM items WHERE model_id = ?', a))[0].n)).toBe(5);
		expect(await rows('SELECT 1 FROM models WHERE id = ?', b)).toEqual([]);
		// The piece that is out still is, on the line it went out on.
		expect(await verifyLedger(s)).toEqual([]);
		expect(Number((await rows('SELECT count(*) AS n FROM assignments a JOIN booking_lines l ON l.id = a.line_id WHERE l.model_id = ? AND a.in_at IS NULL', a))[0].n)).toBe(1);
		expect(await combinedInto('model', b, s)).toEqual({ id: a, name: 'LED panel' });
	});

	it('keeps what the kept one says, fills what it leaves blank, and can give the one a better name', async () => {
		const a = await modelId('Tripod', '', s), b = await modelId('Tripods, big', 'Grip', s);
		await run(sql`UPDATE models SET description = 'Holds 10 kg' WHERE id = ${b}`, s);
		const at = async (id: number) => (await get<{ at: string }>(sql`SELECT created_at AS at FROM models WHERE id = ${id}`, s))!.at;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('pricing', 'day', 'model', ${a}, ${await at(a)}, '500'), ('pricing', 'day', 'model', ${b}, ${await at(b)}, '900'), ('pricing', 'value', 'model', ${b}, ${await at(b)}, '20000')`, s);
		await run(sql`INSERT INTO rules (rule, scope, scope_id, value, created_at) VALUES ('max_days', 'model', ${a}, 2, ${now}), ('max_days', 'model', ${b}, 5, ${now}), ('lead_hours', 'model', ${b}, 24, ${now})`, s);
		expect(await combine('model', a, b, '  Heavy   tripod ')).toMatchObject({ ok: true, name: 'Heavy tripod' });
		expect(await get(sql`SELECT m.name, m.description, c.name AS category FROM models m JOIN categories c ON c.id = m.category_id`, s)).toEqual({ name: 'Heavy tripod', description: 'Holds 10 kg', category: 'Grip' });
		expect(await rows('SELECT field, value, entity_id FROM record_fields ORDER BY field')).toEqual([{ field: 'day', value: '500', entity_id: a }, { field: 'value', value: '20000', entity_id: a }]);
		expect(await rows('SELECT rule, value FROM rules ORDER BY rule')).toEqual([{ rule: 'lead_hours', value: 24 }, { rule: 'max_days', value: 2 }]);
		expect([...(await earlierNames('model', s))]).toEqual([['tripods, big', { id: a, name: 'Heavy tripod' }], ['tripod', { id: a, name: 'Heavy tripod' }]]);
	});

	it('adds counts and options up, and every label printed goes on working', async () => {
		const a = await counted('Sandbag', 4), b = await counted('Sand bags', 6);
		const big = (await addOption(a, 'Big', null, s)).id!, big2 = (await addOption(b, 'big', null, s)).id!, small = (await addOption(b, 'Small', null, s)).id!;
		await setStock(a, big, 2, 0, null, s);
		await setStock(b, big2, 3, 1, null, s);
		await setStock(b, small, 5, 0, null, s);
		const b1 = await book([{ target: { modelId: a, optionId: big }, qty: 1 }, { target: { modelId: b, optionId: big2 }, qty: 2 }, { target: { modelId: b }, qty: 1 }], 0.1);
		const line = (await rows('SELECT id FROM booking_lines WHERE option_id = ?', big2))[0].id as number;
		expect(await countOut(b1, Number(line), 2, null, null, new Date(), s)).toMatchObject({ ok: true });
		const codes = await rows('SELECT code FROM models WHERE id = ? UNION ALL SELECT code FROM model_options WHERE model_id = ?', b, b);
		expect(codes).toHaveLength(3);
		expect(await combine('model', a, b)).toMatchObject({ ok: true });
		expect(await rows('SELECT on_hand, in_repair FROM models')).toEqual([{ on_hand: 10, in_repair: 0 }]);
		expect(await rows('SELECT id, name, on_hand, in_repair FROM model_options ORDER BY name')).toEqual([{ id: big, name: 'Big', on_hand: 5, in_repair: 1 }, { id: small, name: 'Small', on_hand: 5, in_repair: 0 }]);
		for (const c of codes) expect(await findByCode(String(c.code), s), String(c.code)).toMatchObject({ kind: 'model', id: a });
		expect(await rows('SELECT option_id, qty FROM booking_lines ORDER BY qty')).toEqual([{ option_id: null, qty: 1 }, { option_id: big, qty: 3 }]);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('refuses what can’t be one, and changes nothing', async () => {
		const a = await modelId('Tripod', '', s), b = await counted('Tripods', 3), c = await modelId('Monopod', '', s);
		await addItems(a, 1, [], null, s);
		expect(await combine('model', a, a)).toMatchObject({ ok: false, field: 'with' });
		expect(await combine('model', a, 999)).toMatchObject({ ok: false, field: 'with' });
		expect(await combine('model', a, b)).toMatchObject({ ok: false, message: expect.stringMatching(/is counted/) });
		const d = await modelId('Tripod 2', '', s);
		expect(await combine('model', a, d, 'monopod')).toMatchObject({ ok: false, field: 'name' });
		expect(await combine('model', a, d, '  ')).toMatchObject({ ok: false, field: 'name' });
		// More options than a model can have: some of them are already moved when that shows, and all go back.
		const x = await counted('Gel', 0), y = await counted('Gels', 0);
		for (let i = 0; i < 12; i++) { await addOption(x, `x${i}`, null, s); await addOption(y, `y${i}`, null, s); }
		expect(await combine('model', x, y)).toMatchObject({ ok: false, message: expect.stringMatching(/20 options/) });
		expect(Number((await rows('SELECT count(*) AS n FROM model_options WHERE model_id = ?', y))[0].n)).toBe(12);
		expect((await rows('SELECT id FROM models ORDER BY id')).map((r) => r.id)).toEqual([a, b, c, d, x, y]);
		expect(await rows('SELECT 1 FROM combined_records')).toEqual([]);
	});

	it('an old spreadsheet, an old list and an old id find the one they are now', async () => {
		const a = await modelId('Camera A7', 'Cameras', s), b = await modelId('Cam A7', 'Cameras', s), c = await modelId('A7', 'Cameras', s);
		await addItems(b, 1, ['S1'], null, s);
		const before = await exportSheet('items', s);
		await combine('model', b, c);
		await combine('model', a, b);
		// One after another: the first that went stands for the last.
		expect((await combinedInto('model', c, s))?.id).toBe(a);
		const plan = await checkSheet('items', before, null, new Date(), s);
		expect(plan.rows.map((r) => r.action)).toEqual(['same']);
		// With no code, a piece is known by its model and serial number, under any name the model had.
		expect((await checkSheet('items', 'model,serial\nCam A7,S1\n', null, new Date(), s)).rows.map((r) => r.action)).toEqual(['same']);
		const more = 'model,serial\nA7,S2\nCam A7,S3\n';
		const p = await checkSheet('items', more, null, new Date(), s);
		expect((await applySheet('items', more, p.print, null, new Date(), s)).ok).toBe(true);
		await applyImport([{ line: 2, name: 'cam a7', category: '', serial: 'S4', quantity: 1, kit: '' }, { line: 3, name: 'A7', category: '', serial: 's1', quantity: 1, kit: '' }], null, 0, s);
		expect((await rows('SELECT serial FROM items WHERE model_id = ? ORDER BY serial', a)).map((r) => r.serial)).toEqual(['S1', 'S2', 'S3', 'S4']);
		expect(await rows('SELECT name FROM models')).toEqual([{ name: 'Camera A7' }]);
		// The old name's own row on the Models sheet would rename or change the wrong one: it is said, not guessed.
		const q = await checkSheet('models', 'name,category\nCam A7,Grip\n', null, new Date(), s);
		expect(q.problems.map((x) => x.message).join()).toMatch(/part of Camera A7/);
	});
});

describe('combining two kinds of kit', () => {
	it('moves the kits; what a kit should hold is the kept one’s list, or the other’s when it has none', async () => {
		const cable = await modelId('XLR cable', '', s), clip = await modelId('Clip', '', s);
		const a = await kitModelId('Interview kit', s), b = await kitModelId('Interview kits', s), c = await kitModelId('Sound kit', s);
		for (const [i, k] of [b, b, c].entries()) await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${k}, ${`KIT${i}`}, ${`Kit ${i}`}, ${now})`, s);
		await setContents(b, [{ modelId: cable, qty: 2 }], null, s);
		await setContents(c, [{ modelId: clip, qty: 1 }], null, s);
		expect(await combine('kit_model', a, b)).toMatchObject({ ok: true });
		expect(await contentsOf(a, s)).toEqual([{ modelId: cable, model: 'XLR cable', qty: 2 }]);
		expect(await combine('kit_model', a, c)).toMatchObject({ ok: true });
		expect(await contentsOf(a, s)).toEqual([{ modelId: cable, model: 'XLR cable', qty: 2 }]);
		expect(Number((await rows('SELECT count(*) AS n FROM kits WHERE kit_model_id = ?', a))[0].n)).toBe(3);
	});
	it('a kit that held both models should hold their sum', async () => {
		const a = await modelId('XLR cable', '', s), b = await modelId('XLR cables', '', s), k = await kitModelId('Sound kit', s);
		await setContents(k, [{ modelId: a, qty: 2 }, { modelId: b, qty: 3 }], null, s);
		await combine('model', a, b);
		expect(await contentsOf(k, s)).toEqual([{ modelId: a, model: 'XLR cable', qty: 5 }]);
	});
});

describe('what plugins keep', () => {
	it('names the kept one everywhere: packages, the shop, carts, prices, audits, certifications', async () => {
		await everyPlugin();
		const other = await modelId('Slate', '', s), a = await modelId('Fresnel', '', s), b = await modelId('Fresnels', '', s), k1 = await kitModelId('Light kit', s), k2 = await kitModelId('Light kits', s);
		const who = await person(), inv = Number((await run(sql`INSERT INTO p_pricing_invoices (borrower_id, status, currency, token, created_at) VALUES (${who}, 'draft', 'USD', 't1', ${now})`, s)).lastInsertRowid);
		const pk = Number((await run(sql`INSERT INTO p_packages_list (name, created_at) VALUES ('Grip', ${now})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO p_packages_parts (package_id, target, model_id, kit_model_id, qty) VALUES (${pk}, ${`m${a}`}, ${a}, NULL, 300), (${pk}, ${`m${b}`}, ${b}, NULL, 400), (${pk}, ${`k${k2}`}, NULL, ${k2}, 1), (${pk}, ${`m${other}`}, ${other}, NULL, 1)`, s);
		await addItems(a, 2, [], null, s);
		await addItems(b, 2, [], null, s);
		const bk = await book([{ target: { modelId: a }, qty: 1 }, { target: { modelId: b }, qty: 1 }]);
		const [la, lb] = (await rows('SELECT id FROM booking_lines ORDER BY id')).map((r) => Number(r.id));
		await run(sql`INSERT INTO p_packages_on (booking_id, package_id, name, qty, parts, created_at) VALUES (${bk}, ${pk}, 'Grip', 1, ${JSON.stringify([{ modelId: a, optionId: null, kitModelId: null, qty: 1, name: 'Fresnel' }, { modelId: b, optionId: null, kitModelId: null, qty: 1, name: 'Fresnels' }, { modelId: null, optionId: null, kitModelId: k2, qty: 1, name: 'Light kits' }])}, ${now})`, s);
		const words = (kind: string, table: string, id: number, said: string) => run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'shop_description', ${kind}, id, created_at, ${said} FROM ${sql.table(table)} WHERE id = ${id}`, s);
		for (const [kind, table, id, said] of [['model', 'models', a, 'Kept words'], ['model', 'models', b, 'Other words'], ['kit_model', 'kit_models', k2, 'Kit words']] as const) await words(kind, table, id, said);
		await run(sql`INSERT INTO p_storefront_pictures (target, photo_id) VALUES (${`m${b}`}, 7)`, s);
		await run(sql`INSERT INTO p_storefront_cart_lines (cart_id, target, qty, added_at) VALUES (1, ${`m${a}`}, 1, ${now}), (1, ${`m${b}`}, 2, ${now}), (2, ${`m${b}`}, 4, ${now})`, s);
		await run(sql`INSERT INTO p_storefront_held (token_hash, borrower_id, from_day, to_day, lines, insurance, created_at, expires_at) VALUES ('h', ${who}, '2030-01-01', '2030-01-02', ${JSON.stringify([{ target: `m${b}`, qty: 1 }, { target: `m${a}`, qty: 2 }, { target: `p${b}`, qty: 1 }])}, '', ${now}, ${now})`, s);
		await run(sql`INSERT INTO p_pricing_lines (invoice_id, kind, label, qty, unit_cents, amount_cents, target, from_lines) VALUES (${inv}, 'rental', 'Fresnels', 2, 1, 2, ${`m${b}`}, ${JSON.stringify([{ line: la, n: 1 }, { line: lb, n: 1 }])})`, s);
		await run(sql`INSERT INTO p_certifications_certs (name, created_at) VALUES ('Lights', ${now})`, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'certifications', 'needs_1', 'model', id, created_at, '1' FROM models WHERE id = ${b}`, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'certifications', 'needs_1', 'kit_model', id, created_at, '1' FROM kit_models WHERE id = ${k2}`, s);
		await run(sql`INSERT INTO p_audits_runs (scope, scope_id, scope_name, created_at) VALUES ('model', ${b}, 'Fresnels', ${now}), ('category', ${b}, 'A category', ${now})`, s);
		// Off, its records are changed all the same: it may be switched on again.
		await setEnabled('packages', false, null, s);
		expect(await combine('model', a, b)).toMatchObject({ ok: true });
		expect(await combine('kit_model', k1, k2)).toMatchObject({ ok: true });
		expect(await rows('SELECT target, model_id, kit_model_id, qty FROM p_packages_parts ORDER BY target')).toEqual([{ target: `k${k1}`, model_id: null, kit_model_id: k1, qty: 1 }, { target: `m${other}`, model_id: other, kit_model_id: null, qty: 1 }, { target: `m${a}`, model_id: a, kit_model_id: null, qty: 500 }].sort((x, y) => (x.target < y.target ? -1 : 1)));
		expect(JSON.parse(String((await rows('SELECT parts FROM p_packages_on'))[0].parts))).toEqual([{ modelId: a, optionId: null, kitModelId: null, qty: 2, name: 'Fresnel' }, { modelId: null, optionId: null, kitModelId: k1, qty: 1, name: 'Light kits' }]);
		expect(await rows('SELECT target, blurb, photo_id FROM p_storefront_products ORDER BY blurb')).toEqual([{ target: `m${a}`, blurb: 'Kept words', photo_id: 7 }, { target: `k${k1}`, blurb: 'Kit words', photo_id: null }]);
		expect(await rows('SELECT cart_id, target, qty FROM p_storefront_cart_lines ORDER BY cart_id')).toEqual([{ cart_id: 1, target: `m${a}`, qty: 3 }, { cart_id: 2, target: `m${a}`, qty: 4 }]);
		expect(JSON.parse(String((await rows('SELECT lines FROM p_storefront_held'))[0].lines))).toEqual([{ target: `m${a}`, qty: 3 }, { target: `p${b}`, qty: 1 }]);
		const l = (await rows('SELECT label, target, from_lines FROM p_pricing_lines'))[0];
		// What a paper says stays: only what it points at moves.
		expect([l.label, l.target, JSON.parse(String(l.from_lines))]).toEqual(['Fresnels', `m${a}`, [{ line: la, n: 2 }]]);
		const made = async (t: string, id: number) => (await rows(`SELECT created_at AS at FROM ${t} WHERE id = ?`, id))[0].at;
		expect(await rows('SELECT entity, entity_id, made FROM p_certifications_needs ORDER BY entity')).toEqual([{ entity: 'kit_model', entity_id: k1, made: await made('kit_models', k1) }, { entity: 'model', entity_id: a, made: await made('models', a) }]);
		expect(await rows('SELECT scope, scope_id FROM p_audits_runs ORDER BY scope')).toEqual([{ scope: 'category', scope_id: b }, { scope: 'model', scope_id: a }]);
	});

	it('what someone signed for still counts as signed, and a real change still doesn’t', async () => {
		await everyPlugin();
		const a = await modelId('Fresnel', '', s), b = await modelId('Fresnels', '', s), who = await person('Ada Park'), twice = await person('A. Park');
		await addItems(a, 3, [], null, s);
		await addItems(b, 3, [], null, s);
		const bk = await book([{ target: { modelId: b }, qty: 2 }, { target: { modelId: a }, qty: 1 }], 1, twice), db = pluginDb(s);
		await run(sql`INSERT INTO p_checkout_agreement_texts (version, title, body, created_at) VALUES (9, 'Agreement', 'Bring it back', ${now})`, s);
		await run(sql`INSERT INTO p_checkout_agreement_signatures (booking_id, version, lines_print, lines, return_at, name, no_draw, ticks, signed_at) VALUES (${bk}, 9, ${await linesPrint(db, bk)}, '[]', ${now}, 'Ada Park', 1, 1, ${now})`, s);
		expect((await stateOf(db, bk)).status).toBe('signed');
		await combine('model', a, b);
		expect((await stateOf(db, bk)).status).toBe('signed');
		expect(await mergePeople(who, twice, null, PLUGINS, s)).toMatchObject({ ok: true });
		expect((await stateOf(db, bk)).status).toBe('signed');
		await run(sql`UPDATE booking_lines SET qty = 2`, s);
		expect((await stateOf(db, bk)).status).toBe('stale');
	});

	it('every plugin column that names gear without the database knowing is declared', async () => {
		await everyPlugin();
		const declared = new Set(PLUGINS.flatMap((p) => (p.gearColumns ?? []).map((c) => `${c.table}.${c.column}`)));
		const cols = await allColumns(s);
		const asks = cols.filter((x) => x.t.startsWith('p_') && /^(target|targets|entity_id|scope_id|parts|lines|from_lines|data|gear)$/.test(x.c)).map((x) => `${x.t}.${x.c}`);
		// These hold no record of gear: a list as it was printed or signed, sizes on a sheet of labels, words, a photo, a run as it went, a number to reach.
		const none = ['p_checkout_agreement_signatures.lines', 'p_dashboards_goals.target', 'p_incidents_tickets.parts', 'p_label_stocks_stocks.lines', 'p_productions_drafts.data', 'p_workflows_runs.data'];
		expect(asks.filter((x) => !declared.has(x)).sort()).toEqual(none);
		for (const d of declared) expect(cols.map((x) => `${x.t}.${x.c}`)).toContain(d);
	});
});

describe('finding the other one', () => {
	it('knows names that are nearly the same', () => {
		for (const [a, b] of [['LED Panel', 'led-panels'], ['Sony FX-3', 'sony fx3'], ['C stand', 'C-Stand'], ['Panel, LED', 'LED panel']]) expect(likeness(a, b), a).toBe(1);
		expect(likeness('Sony FX3', 'Sony FX6')).toBeLessThan(0.5);
		expect(likeness('Tripod', 'Camera')).toBe(0);
		expect(likeness('三脚架', '三脚架')).toBe(1);
	});
	it('offers names like it first, and only ones kept the same way', async () => {
		const a = await modelId('LED panel', '', s);
		await modelId('LED panels', '', s);
		await modelId('Camera', '', s);
		await counted('Led Panel (counted)', 2);
		expect((await combineChoices('model', a, '', s)).map((x) => x.name)).toEqual(['LED panels']);
		expect((await combineChoices('model', a, 'cam', s)).map((x) => x.name)).toEqual(['Camera']);
	});
});

describe('any two, at random', () => {
	const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
	it('loses nothing, books nothing twice and leaves no trace of the one that went', async () => {
		await everyPlugin();
		for (let seed = 1; seed <= 12; seed++) {
			const r = rng(seed * 7919), n = (k: number) => Math.floor(r() * k), bulk = r() < 0.5;
			const ids: number[] = [];
			const opts = new Map<number, number[]>();
			for (let i = 0; i < 3; i++) {
				const name = `Thing ${seed} ${'abc'[i]}`;
				const id = bulk ? await counted(name, 5 + n(9)) : await modelId(name, '', s);
				if (!bulk) await addItems(id, 5 + n(4), [], null, s);
				ids.push(id);
				if (bulk) for (const o of ['S', 'M', 'L'].filter(() => r() < 0.6)) {
					const oid = (await addOption(id, r() < 0.5 ? o : o.toLowerCase(), null, s)).id!;
					await setStock(id, oid, 5 + n(9), 0, null, s);
					opts.set(id, [...(opts.get(id) ?? []), oid]);
				}
			}
			for (let i = 0; i < 4; i++) {
				const lines: Line[] = ids.filter(() => r() < 0.7).map((id) => ({ target: { modelId: id, ...(opts.get(id) && r() < 0.6 ? { optionId: opts.get(id)![n(opts.get(id)!.length)] } : {}) }, qty: 1 }));
				if (!lines.length) continue;
				const id = await book(lines, 0.1);
				for (const l of await rows('SELECT id, model_id FROM booking_lines WHERE booking_id = ?', id)) {
					if (r() < 0.5) continue;
					if (bulk) await countOut(id, Number(l.id), 1, null, null, new Date(), s);
					else await scanOut(id, String((await rows('SELECT i.code FROM items i WHERE i.model_id = ? AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL)', l.model_id))[0].code), null, new Date(), s);
				}
			}
			const [keep, from] = r() < 0.5 ? [ids[0], ids[1]] : [ids[1], ids[0]], pair = `(${keep}, ${from})`;
			const facts = async () => ({
				items: await rows(`SELECT id, code, status FROM items WHERE model_id IN ${pair} ORDER BY id`),
				hand: Number((await rows(`SELECT sum(on_hand) AS n FROM (SELECT on_hand FROM models WHERE id IN ${pair} UNION ALL SELECT on_hand FROM model_options WHERE model_id IN ${pair}) x`))[0].n),
				booked: plain(await rows(`SELECT booking_id, sum(qty) AS n FROM booking_lines WHERE model_id IN ${pair} GROUP BY booking_id ORDER BY booking_id`)),
				moves: plain(await rows(`SELECT id, booking_id, kind, qty FROM bulk_moves WHERE model_id IN ${pair} ORDER BY id`)),
				out: plain(await rows(`SELECT a.id, a.booking_id, a.item_id FROM assignments a JOIN booking_lines l ON l.id = a.line_id WHERE l.model_id IN ${pair} ORDER BY a.id`)),
				third: plain(await rows('SELECT booking_id, option_id, qty FROM booking_lines WHERE model_id = ? ORDER BY id', ids[2]))
			});
			const free = async (id: number) => (await availableFor({ modelId: id }, new Date(Date.now() + H), new Date(Date.now() + 2 * H), {}, s)) as unknown;
			const before = await facts(), codes = await rows(`SELECT code FROM models WHERE id IN ${pair} AND code IS NOT NULL UNION ALL SELECT code FROM model_options WHERE model_id IN ${pair} AND code IS NOT NULL`);
			const f = [await free(keep), await free(from)].map((x) => (typeof x === 'number' ? x : Number((x as { free: number }).free)));
			const done = await combine('model', keep, from);
			expect(done, `seed ${seed}`).toMatchObject({ ok: true });
			expect(await facts(), `seed ${seed}`).toEqual(before);
			expect(await verifyLedger(s), `seed ${seed}`).toEqual([]);
			if (!bulk) expect(Number((await free(keep)) as number), `seed ${seed}`).toBe(f[0] + f[1]);
			for (const c of codes) expect(await findByCode(String(c.code), s), `seed ${seed}`).toMatchObject({ kind: 'model', id: keep });
			// Nothing names it any more, in any column called after gear.
			for (const { t, c } of (await allColumns(s)).filter((x) => ['model_id', 'main_model_id'].includes(x.c))) expect(await rows(`SELECT 1 FROM "${t}" WHERE "${c}" = ?`, from), `${t}.${c}`).toEqual([]);
			// Postgres refuses a name of what is gone as it is written; SQLite is asked.
			if (!onPostgres()) expect(await all(sql`SELECT * FROM pragma_foreign_key_check`, s)).toEqual([]);
		}
	});
});
