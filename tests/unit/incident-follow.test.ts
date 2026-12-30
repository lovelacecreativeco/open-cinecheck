// Following an incident up, and rooms that change: whose it is, its booking, its papers, and taking one away safely.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { incidents } from '../../src/plugins/incidents/index';
import { rooms } from '../../src/plugins/rooms/index';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, jo: number, ada: number, item: number, now: Date;
const page = (at = '', o: Json = {}, role = 'admin') => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, String(v));
	return {
		db: pluginDb(s), core: coreFor(sam, s), settings: {}, now, zone: 'UTC', staffId: sam, terms: {}, url: new URL(at, 'http://x/p/'),
		staffRole: role, can: () => role === 'admin', form: f
	} as unknown as PageContext & { form: FormData };
};
const op = async (o: string, a: Json) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };
const said = async (like: string) => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE ${like} ORDER BY id`, s)).map((a) => a.action);
const status = async () => (await all<Json>(sql`SELECT status FROM items WHERE id = ${item}`, s))[0].status;
const report = (o: Json = {}) => op('reportIncident', { kind: 'damage', summary: 'Cracked', item_id: item, ...o });

beforeEach(async () => {
	now = new Date('2026-06-10T14:00:00Z'); vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-follow')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString(),
		staff = async (name: string) =>
			Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, 'admin', ${iso})`, s)).lastInsertRowid);
	sam = await staff('Sam'); jo = await staff('Jo');
	ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${iso})`, s)).lastInsertRowid);
	[item] = await addItems(await modelId('Panel light', 'Lights', s), 2, [], null, s);
	for (const p of ['incidents', 'rooms', 'pricing', 'notify']) await setEnabled(p, true, sam, s);
});

describe('an incident', () => {
	it('is somebody’s to follow up; they hear of it, and it goes on when they leave', async () => {
		const i = await report();
		expect(await op('assignIncident', { id: i.id, staff_id: jo })).toMatchObject({ assigned_to: jo });
		await op('assignIncident', { id: i.id, staff_id: jo });
		expect(await said('incident_assigned')).toEqual(['incident_assigned']);
		expect((await all<Json>(sql`SELECT title FROM p_notify_items WHERE staff_id = ${jo}`, s)).map((x) => x.title)).toEqual([expect.stringContaining(`incident #${i.id}`)]);
		await expect(op('assignIncident', { id: i.id, staff_id: 999 })).rejects.toThrow();
		const h = incidents.hooks!, c = await hookContext(s, {}, sam);
		expect(await h.staffHolds!(c, { staffId: jo } as never)).toMatchObject([{ key: 'incidents', count: 1 }]);
		await h.staffLeaves!(c, { staffId: jo, keys: ['incidents'], to: { id: sam, name: 'Sam' } } as never);
		expect(await op('getIncident', { id: i.id })).toMatchObject({ assigned_to: sam });
		expect(JSON.stringify(await incidents.pages![''].load!(page('?show=mine')))).toContain('Yours to follow up');
	});
	it('is repaired by a supplier: one draft purchase order, to a supplier of that name', async () => {
		await setEnabled('supply', true, sam, s);
		const i = await report(), t = await op('openRepair', { id: i.id, repairer: 'supplier', repairer_name: 'Light Works', estimate_cents: 8500, parts: 'Corner' });
		await op('orderRepair', { id: t.id });
		await op('orderRepair', { id: t.id });
		const orders = (await op('listPurchaseOrders', {})).data;
		expect(orders).toMatchObject([{
			status: 'draft', note: `incident ${i.id} ticket ${t.id}`,
			lines: [{ description: expect.stringContaining('Repair: '), qty: 1, unit_cents: 8500 }, { description: 'Part: Corner', unit_cents: 0 }]
		}]);
		expect((await op('listSuppliers', {})).data).toMatchObject([{ id: orders[0].supplier_id, name: 'Light Works' }]);
		const j = await op('reportIncident', { kind: 'problem', summary: 'Hums', item_id: item + 1 }),
			u = await op('openRepair', { id: j.id, repairer: 'supplier', repairer_name: 'light  works', estimate_cents: 100 });
		await op('orderRepair', { id: u.id });
		expect((await op('listSuppliers', {})).data).toHaveLength(1);
	});
	it('goes on a booking with its borrower, unless money hangs on it', async () => {
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date('2026-07-01T10:00Z'), returnAt: new Date('2026-07-02T10:00Z'), lines: [{ target: { modelId: 1 }, qty: 1 }], staffId: sam }, s);
		if (!b.ok) throw new Error('not booked');
		const i = await report();
		expect(await op('linkIncident', { id: i.id, booking_id: b.id })).toMatchObject({ booking_id: b.id, borrower_id: ada });
		await expect(op('linkIncident', { id: i.id, booking_id: 999 })).rejects.toThrow();
		const t = await op('openRepair', { id: i.id, repairer: 'in_house', estimate_cents: 4000 });
		expect(await op('quoteRepair', { id: t.id })).toMatchObject({ quote_id: expect.any(Number) });
		await op('quoteRepair', { id: t.id });
		expect((await op('listQuotes', {})).data).toMatchObject([{ borrower_id: ada, subtotal_cents: 4000 }]);
		await expect(op('linkIncident', { id: i.id })).rejects.toThrow(/quoted/);
		await expect(op('deleteIncident', { id: i.id })).rejects.toThrow(/stays/);
		const pdf = await op('getRepairPdf', { id: t.id });
		expect(Buffer.from(pdf.base64, 'base64').subarray(0, 4).toString()).toBe('%PDF');
	});
	it('opened by mistake is deleted, and its gear is back; only an administrator may', async () => {
		await expect(report()).resolves.toBeTruthy(); const [a] = (await op('listIncidents', {})).data;
		expect(await status()).toBe('maintenance');
		await op('deleteIncident', { id: a.id });
		expect(await status()).toBe('in_service');
		await expect(op('getIncident', { id: a.id })).rejects.toThrow();
		expect(await said('incident_deleted')).toHaveLength(1);
		const c = await report();
		expect(await incidents.pages!.incident.actions!.remove(page('', { id: c.id }, 'staff'))).toMatchObject({ ok: false });
	});
});

describe('a room', () => {
	it('is changed, taken out of use and put back by saying which, and deleted only when nobody booked it', async () => {
		const r = await op('addRoom', { name: 'Studio A', notes: 'Ten seats' });
		expect(await op('updateRoom', { id: r.id, notes: 'Twelve seats' })).toMatchObject({ name: 'Studio A', notes: 'Twelve seats' });
		expect(await op('updateRoom', { id: r.id, name: 'Studio 1' })).toMatchObject({ name: 'Studio 1', notes: 'Twelve seats' });
		for (let n = 0; n < 2; n++) expect(await op('setRoomInUse', { id: r.id, in_use: false })).toMatchObject({ active: false });
		expect(await op('setRoomInUse', { id: r.id, in_use: true })).toMatchObject({ active: true });
		await op('bookRoom', { room_id: r.id, start_at: '2026-06-12T10:00:00Z', end_at: '2026-06-12T12:00:00Z', who: 'A club' });
		await expect(op('deleteRoom', { id: r.id })).rejects.toThrow(/Take it out of use/);
		const x = await op('addRoom', { name: 'Typo' }); await op('deleteRoom', { id: x.id });
		expect(await said('room_%')).toEqual(['room_added', 'room_changed', 'room_changed', 'room_out_of_use', 'room_in_use', 'room_asked', 'room_approved', 'room_added', 'room_deleted']);
		expect(await rooms.pages!.manage.actions!.toggle(page('', { id: r.id }))).toMatchObject({ ok: true, message: expect.stringContaining('out of use') });
	});
});
