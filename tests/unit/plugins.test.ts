import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut, availableFor } from '../../src/lib/server/custody';
import { enabledPlugins, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { maintenance } from '../../src/plugins/maintenance/index';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);

beforeEach(async () => {
	s = await openStore(await freshWhere('cc'));
	setPluginSource(() => [maintenance]);
});

async function setup() {
	const m = await modelId('Camcorder', 'Cameras', s);
	const [item] = await addItems(m, 1, [], null, s);
	const who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
	const b = await createBooking({ borrowerId: who, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
	if (!b.ok) throw new Error('booking failed');
	const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
	return { m, item, code, bookingId: b.id };
}

describe('plugins', () => {
	it('does nothing while off, and its migration runs once when switched on', async () => {
		expect(await enabledPlugins(s)).toEqual([]);
		expect(await setEnabled('maintenance', true, null, s)).toBe(true);
		await setEnabled('maintenance', false, null, s);
		await setEnabled('maintenance', true, null, s); // a second switch-on must not re-run CREATE TABLE
		expect((await enabledPlugins(s)).map((p) => p.plugin.id)).toEqual(['maintenance']);
		expect(await setEnabled('nope', true, null, s)).toBe(false);
	});

	it('a flagged item cannot go out while the plugin is on, and can once it is off', async () => {
		const { item, code, bookingId } = await setup();
		await setEnabled('maintenance', true, null, s);
		await maintenance.pages![''].actions!.flag({ db: pluginDb(s), form: form({ code, note: 'lens loose' }), staffId: 1, staffRole: 'admin', settings: {}, url: new URL('http://x/'), terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s) });
		const refused = await scanOut(bookingId, code, null, new Date(), s);
		expect(refused.ok).toBe(false);
		expect(refused.message).toMatch(/flagged for maintenance \(lens loose\)/);
		await setEnabled('maintenance', false, null, s);
		expect((await scanOut(bookingId, code, null, new Date(), s)).ok).toBe(true);
		expect(item).toBeGreaterThan(0);
	});

	it('an availability rule can only lower what is free', async () => {
		const { m } = await setup();
		const limiter: Plugin = { id: 'cap', name: 'Cap', description: '', version: 1, migrations: [], hooks: { availabilityRules: () => 0 } };
		setPluginSource(() => [limiter]);
		const before = await availableFor({ modelId: m }, at(48), at(72), {}, s);
		await setEnabled('cap', true, null, s);
		expect(before).toBe(1);
		expect(await availableFor({ modelId: m }, at(48), at(72), {}, s)).toBe(0);
	});
});

function form(v: Record<string, string>) {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
}
