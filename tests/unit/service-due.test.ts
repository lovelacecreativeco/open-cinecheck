import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, all } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { maintenance, serviceDue, dueItems, setInterval } from '../../src/plugins/maintenance/index';
import { nextServices } from '../../src/plugins/maintenance/due';
import { freshWhere } from '../fresh-db';

describe('service intervals', () => {
	it('the rule: checkouts or days, whichever first', () => {
		expect(serviceDue({ checkouts: 4, days: 10 }, { checkouts: 5, days: null })).toBeNull();
		expect(serviceDue({ checkouts: 5, days: 10 }, { checkouts: 5, days: null })).toMatch(/5 checkouts/);
		expect(serviceDue({ checkouts: 0, days: 90 }, { checkouts: 5, days: 90 })).toMatch(/90 days/);
		expect(serviceDue({ checkouts: 9, days: 9 }, { checkouts: null, days: null })).toBeNull();
	});
	it('an item comes due after its checkouts, and logging a service starts the count again', async () => {
		const s = await openStore(await freshWhere('service'));
		setPluginSource(() => [maintenance]);
		await setEnabled('maintenance', true, null, s);
		const m = await modelId('Mic', 'Audio', s);
		await addItems(m, 1, [], null, s);
		const code = (await all<{ code: string }>(sql`SELECT code FROM items`, s))[0].code;
		const who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const db = pluginDb(s);
		await setInterval(db, m, 2, null);
		for (let i = 0; i < 2; i++) {
			expect(await dueItems(db, new Date())).toHaveLength(0);
			const now = Date.now();
			const b = await createBooking({ borrowerId: who, pickupAt: new Date(now - 60_000), returnAt: new Date(now + 3600_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
			expect((await scanOut((b as { id: number }).id, code, null, new Date(), s)).ok).toBe(true);
			expect((await scanIn(code, null, {}, s)).ok).toBe(true);
		}
		expect(await dueItems(db, new Date())).toEqual([expect.objectContaining({ code, why: expect.stringMatching(/2 checkouts/) })]);
		await db.run(`INSERT INTO p_maintenance_log (item_id, kind, note, at) VALUES ((SELECT id FROM items), 'service', '', ?)`, new Date(Date.now() + 1000).toISOString());
		expect(await dueItems(db, new Date())).toHaveLength(0);
	});
});

describe('the next service, on a label', () => {
	it('counts from the last service, or the day it was added; by checkouts alone there is no day', async () => {
		const s = await openStore(await freshWhere('service-label'));
		setPluginSource(() => [maintenance]);
		await setEnabled('maintenance', true, null, s);
		const db = pluginDb(s), mic = await modelId('Mic', 'Audio', s), cam = await modelId('Camera', 'Cameras', s);
		await addItems(mic, 2, [], null, s);
		await addItems(cam, 1, [], null, s);
		await run(sql`UPDATE items SET created_at = '2026-01-01T18:00:00.000Z'`, s);
		const [a, b, c] = (await all<{ id: number }>(sql`SELECT id FROM items ORDER BY id`, s)).map((r) => r.id);
		await setInterval(db, mic, 5, 30);
		await setInterval(db, cam, 5, null);
		await db.run("INSERT INTO p_maintenance_log (item_id, kind, note, at) VALUES (?, 'service', '', '2026-02-01T18:00:00.000Z')", b);
		expect(await nextServices(db, { items: [a, b, c], kits: [] })).toEqual({ items: { [a]: 'Next service Sat, Jan 31, 2026', [b]: 'Next service Tue, Mar 3, 2026' }, kits: {} });
		// The designer asks only for the names; nothing is read.
		const { labelFields } = await import('../../src/lib/server/label-pieces');
		expect((await labelFields(s)).filter((f) => f.key.startsWith('maintenance.'))).toEqual([expect.objectContaining({ key: 'maintenance.next_service', label: 'Next service', group: 'Maintenance flags' })]);
	});
});

describe('service intervals in the models spreadsheet', () => {
	it('with Maintenance on, the models template has its two columns, and they read back from an interval', async () => {
		const { freshWhere } = await import('../fresh-db');
		const { openStore, useStore } = await import('../../src/lib/server/db');
		const { setEnabled, setPluginSource, pluginDb } = await import('../../src/lib/server/plugins');
		const { sheetExtras, exportSheet } = await import('../../src/lib/server/sheets');
		const s = await openStore(await freshWhere('cc-service-sheet'));
		useStore(s);
		setPluginSource(() => [maintenance]);
		expect((await sheetExtras('models', s))!.cols.map((c) => c.key)).toEqual(['brand', 'value']);
		await setEnabled('maintenance', true, null, s);
		const ex = (await sheetExtras('models', s))!;
		expect(ex.cols.map((c) => c.key)).toEqual(['brand', 'value', 'service_checkouts', 'service_days']);
		const db = pluginDb(s);
		await db.run(`INSERT INTO models (name, created_at) VALUES ('Camcorder', '2026-01-01T00:00:00Z')`);
		await setInterval(db, 1, 25, 90);
		expect(await db.get(`SELECT checkouts, days FROM p_maintenance_intervals WHERE model_id = 1`)).toEqual({ checkouts: 25, days: 90 });
		const csv = await exportSheet('models', s);
		expect(csv.split(/\r?\n/)[0]).toMatch(/service_checkouts,service_days$/);
		expect(csv).toMatch(/Camcorder.*,25,90/);
	});
});
