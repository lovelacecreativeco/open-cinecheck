// The booking hooks: beforeBooking refuses inside the transaction, the after-hooks run once committed and never
// after a rollback, availability rules see who it is for, and plugin events reach Webhooks.
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, immediate, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { availableFor, cancelBooking, createBooking, scanOut } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, saveSettings, pluginEvents } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { borrowingLimits } from '../../src/plugins/borrowing-limits/index';
import { webhooks, allEvents } from '../../src/plugins/webhooks/index';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const seen: string[] = [];
const spy: Plugin = {
	id: 'spy', name: 'Spy', description: 'x', version: 1, migrations: [],
	events: [{ type: 'spy.thing', label: 'A thing', actions: ['spy_thing', 'scan_out'] }],
	hooks: {
		async afterBooking(_c, e) { seen.push(`booked:${e.bookingId}`); },
		async afterCheckout(c, e) { seen.push(`out:${e.itemCode}:${e.borrowerId}`); await c.core.audit('spy_thing', 'booking', e.bookingId, {}); },
		async afterCancel(_c, e) { seen.push(`cancelled:${e.bookingId}`); }
	}
};
const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };

beforeEach(async () => {
	s = await openStore(await freshWhere('hooks'));
	seen.length = 0;
	setPluginSource(() => [borrowingLimits, spy, webhooks]);
});
async function person(name: string) {
	return (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
}

describe('booking hooks', () => {
	it('beforeBooking refuses in words and nothing is written; afterBooking runs once it committed', async () => {
		const m = await modelId('Light', 'Lights', s);
		await addItems(m, 6, [], null, s);
		const ada = await person('Ada');
		await setEnabled('borrowing-limits', true, null, s);
		await setEnabled('spy', true, null, s);
		await saveSettings('borrowing-limits', form({ max_bookings: '2', max_each: '0' }), null, s);
		const book = () => createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const a = await book();
		const b = await book();
		expect(a.ok && b.ok).toBe(true);
		await expect(book()).rejects.toThrow(/already hold 2 bookings, the most one person can at once \(2\)/);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n).toBe(2);
		expect(seen).toEqual([`booked:${(a as { id: number }).id}`, `booked:${(b as { id: number }).id}`]);
		// The limit reached on the second one: an audit entry, ids and a number only.
		const hit = await all<{ entity_id: number; data: string }>(sql`SELECT entity_id, data FROM audit_log WHERE action = 'borrowing_limit_reached'`, s);
		expect(hit).toEqual([{ entity_id: (b as { id: number }).id, data: '{"limit":2}' }]);
		// Cancelled: afterCancel, and they may book again.
		await cancelBooking((a as { id: number }).id, null, s);
		expect(seen.at(-1)).toBe(`cancelled:${(a as { id: number }).id}`);
		expect((await book()).ok).toBe(true);
	});

	it('availability rules see who it is for: at most N of one model per person over the same days', async () => {
		const m = await modelId('Mic', 'Audio', s);
		await addItems(m, 10, [], null, s);
		const ada = await person('Ada');
		const bo = await person('Bo');
		await setEnabled('borrowing-limits', true, null, s);
		await saveSettings('borrowing-limits', form({ max_bookings: '10', max_each: '3' }), null, s);
		const r = await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		expect(r.ok).toBe(true);
		expect(await availableFor({ modelId: m }, at(2), at(10), { borrowerId: ada }, s)).toBe(1);
		expect(await availableFor({ modelId: m }, at(2), at(10), { borrowerId: bo }, s)).toBe(3);
		expect(await availableFor({ modelId: m }, at(30), at(40), { borrowerId: ada }, s)).toBe(3);
		const over = await createBooking({ borrowerId: ada, pickupAt: at(2), returnAt: at(10), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		expect(over.ok).toBe(false);
		// Their own booking, changed: it doesn't count against itself.
		expect(await availableFor({ modelId: m }, at(1), at(24), { excludeBookingId: (r as { id: number }).id }, s)).toBe(3);
	});

	it('afterCheckout runs once per item after the commit, and never for a rolled-back scan', async () => {
		const m = await modelId('Cam', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
		const ada = await person('Ada');
		await setEnabled('spy', true, null, s);
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		seen.length = 0;
		// Inside an outer transaction that then fails: the scan is undone and the hook never heard of it.
		await expect(immediate(async () => {
			expect((await scanOut((b as { id: number }).id, code, null, new Date(), s)).ok).toBe(true);
			expect(seen).toEqual([]);
			throw new Error('rolled back');
		}, s)).rejects.toThrow('rolled back');
		expect(seen).toEqual([]);
		expect((await scanOut((b as { id: number }).id, code, null, new Date(), s)).ok).toBe(true);
		expect(seen).toEqual([`out:${code}:${ada}`]);
	});

	it('plugin events: prefixed with the plugin, offered by Webhooks, and never a core action', async () => {
		await setEnabled('spy', true, null, s);
		await setEnabled('borrowing-limits', true, null, s);
		expect((await pluginEvents(s)).map((e) => e.type).sort()).toEqual(['borrowing-limits.reached', 'spy.thing']);
		const list = await allEvents({ core: coreFor(null, s) });
		const spyEv = list.find((e) => e.type === 'spy.thing')!;
		expect(spyEv.actions).toEqual(['spy_thing']);
		expect(list.find((e) => e.type === 'gear.out')!.actions).toEqual(['scan_out', 'count_out', 'scan_in_undone']);
		void pluginDb;
	});
});

describe('maintenance flags (audit fixes)', () => {
	it('flagging again moves the time and the note, audits ids only, and a booking holding it says so', async () => {
		const { maintenance } = await import('../../src/plugins/maintenance/index');
		const { bookingNotices } = await import('../../src/lib/server/plugins');
		setPluginSource(() => [maintenance]);
		const m = await modelId('Lens', 'Lenses', s);
		const [item] = await addItems(m, 1, [], null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
		const ada = await person('Ada');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect((await scanOut((b as { id: number }).id, code, null, new Date(), s)).ok).toBe(true);
		await setEnabled('maintenance', true, null, s);
		const ctx = { db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin' as const, terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s) };
		await maintenance.pages![''].actions!.flag({ ...ctx, form: form({ code, note: 'scratched glass' }) });
		const first = (await get<{ flagged_at: string }>(sql`SELECT flagged_at FROM p_maintenance_flags`, s))!.flagged_at;
		await new Promise((r) => setTimeout(r, 5));
		await maintenance.pages![''].actions!.flag({ ...ctx, form: form({ code, note: 'cracked' }) });
		const again = (await get<{ flagged_at: string; note: string }>(sql`SELECT flagged_at, note FROM p_maintenance_flags`, s))!;
		expect(again.note).toBe('cracked');
		expect(again.flagged_at > first).toBe(true);
		const notes = await bookingNotices({ bookingId: (b as { id: number }).id, borrowerId: ada, status: 'out' }, s);
		expect(notes[0]).toMatchObject({ tone: 'warn', text: `Lens (${code})` });
		const audit = (await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action LIKE 'item_flag%'`, s)).map((a) => a.data).join(' ');
		expect(audit).not.toMatch(/scratched|cracked/);
	});
});
