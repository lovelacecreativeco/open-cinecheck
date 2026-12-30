// A reserved booking that can't be filled any more is found, said once, and said again when there is enough (shortages.ts);
// and the small addresses that came with it.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, createBooking, type Target } from '../../src/lib/server/custody';
import { lookForShortages, noteShortages, waysOut } from '../../src/lib/server/shortages';
import { bookingNotices, pageLinks, pluginPages, hookContext, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { create, flowRow, publish } from '../../src/plugins/workflows/store';
import { PLUGINS } from '../../src/plugins/registry';

type Json = Record<string, unknown>;
let s: Store, sam: number, ada: number, light: number, items: number[];
const H = 3_600_000, now = new Date();
const at = (h: number) => new Date(now.getTime() + h * H);
const op = async (o: string, a: Json = {}) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };
const said = async () => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE 'booking@_short%' ESCAPE '@' ORDER BY id`, s)).map((r) => r.action);
const book = async (target: Target, qty: number, from: number, to: number) => {
	const r = await createBooking({ borrowerId: ada, pickupAt: at(from), returnAt: at(to), lines: [{ target, qty }], staffId: sam }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};

beforeEach(async () => {
	s = await openStore(await freshWhere('short'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	sam = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid;
	ada = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid;
	light = await modelId('LED panel', 'Lights', s);
	items = await addItems(light, 3, [], null, s);
});

describe('bookings that become short', () => {
	it('says so once, again when the pickup is near, and once when there is enough', async () => {
		const b = await book({ modelId: light }, 3, 48, 72);
		expect(await noteShortages(now, s)).toBe(0);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${items[0]}`, s);
		expect(await noteShortages(now, s)).toBe(1);
		expect(await noteShortages(now, s)).toBe(1);
		expect(await said()).toEqual(['booking_short']);
		expect(await get(sql`SELECT booking_id, needs, free, soon FROM booking_shortages`, s)).toEqual({ booking_id: b, needs: 3, free: 2, soon: 0 });
		await noteShortages(at(25), s);
		await noteShortages(at(26), s);
		expect(await said()).toEqual(['booking_short', 'booking_short_soon']);
		await run(sql`UPDATE items SET status = 'in_service'`, s);
		expect(await noteShortages(at(27), s)).toBe(0);
		expect(await said()).toEqual(['booking_short', 'booking_short_soon', 'booking_short_over']);
	});

	it('says nothing more of one that is cancelled, and never of a full one', async () => {
		const b = await book({ modelId: light }, 2, 48, 72);
		await book({ modelId: light }, 1, 48, 72);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id IN (${items[0]}, ${items[1]})`, s);
		// Two bookings want three and one is left: both are short, and neither alone could be filled beside the other.
		expect(await noteShortages(now, s)).toBe(2);
		await cancelBooking(b, sam, s);
		expect(await noteShortages(now, s)).toBe(0);
		expect((await said()).filter((x) => x === 'booking_short_over')).toHaveLength(1);
	});

	it('looks every ten minutes, not every minute', async () => {
		await book({ modelId: light }, 3, 48, 72);
		await lookForShortages(now, s);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${items[0]}`, s);
		await lookForShortages(new Date(now.getTime() + 60_000), s);
		expect(await said()).toEqual([]);
		await lookForShortages(new Date(now.getTime() + 11 * 60_000), s);
		expect(await said()).toEqual(['booking_short']);
	});

	it('is said once: plugins put their way out with it, and no notice of their own beside it', async () => {
		for (const p of ['supply', 'incidents', 'waitlist']) await setEnabled(p, true, null, s);
		const b = await book({ modelId: light }, 3, 48, 72);
		const { id } = await op('reportIncident', { item_id: items[0], kind: 'damage', summary: 'Cracked', anyway: true });
		const w = await waysOut(b, () => true, now, s);
		expect(w!.links.map((l) => l.label)).toEqual(expect.arrayContaining(['Subrent 1 × LED panel from a supplier', `Repair: LED panel, incident #${id}`]));
		expect(w!.links.find((l) => /^Subrent/.test(l.label))!.href).toContain(`booking=${b}&model=${light}&qty=1`);
		expect((await waysOut(b, () => false, now, s))!.links).toEqual([]);
		const said = await bookingNotices({ bookingId: b, status: 'reserved', borrowerId: ada }, s);
		expect(said.filter((n) => /short/i.test(n.title))).toEqual([]);
	});

	it('names what is free instead, on the page and in the API', async () => {
		const other = await modelId('Fresnel', 'Lights', s), b = await book({ modelId: light }, 3, 48, 72);
		await addItems(other, 4, [], null, s);
		expect(await waysOut(b, () => true, now, s)).toBeNull();
		expect(((await op('shortWithoutItem', { id: items[0] })).bookings as Json[])).toMatchObject([{ booking_id: b, needs: 3, free: 2 }]);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${items[0]}`, s);
		expect(((await op('shortWithoutItem', { id: items[0] })).bookings as Json[])).toEqual([]);
		expect(await op('listShortages')).toMatchObject({ shortages: [{ booking_id: b, borrower: 'Ada', gear: 'LED panel', needs: 3, free: 2, soon: false }] });
		expect(await op('getWaysOut', { id: b })).toMatchObject({ shortages: [{ free: 2 }], instead: [{ name: 'LED panel', like: [{ name: 'Fresnel', free: 4 }] }] });
	});
});

describe('the small steps beside it', () => {
	it('adds items like one, and deletes what never went out', async () => {
		const made = (await op('duplicateItem', { id: items[0], count: 2 })).item_ids as number[];
		expect(made).toHaveLength(2);
		expect(await op('deleteItem', { id: made[0] })).toEqual({ deleted: true, id: made[0] });
		await expect(op('deleteModel', { id: light })).rejects.toThrow(/still has 4 items/);
		await book({ modelId: light }, 1, 48, 72);
		await expect(op('deleteBorrower', { id: ada })).rejects.toThrow(/history/);
		expect(((await op('listBookings', { model_id: light })).data as Json[])).toHaveLength(1);
		expect(((await op('listBookings', { item_id: items[0] })).data as Json[])).toHaveLength(0);
	});

	it('knows who can work when, and what vacation is left', async () => {
		await setEnabled('staffing', true, null, s);
		const times = [{ weekday: 1, start_minute: 540, end_minute: 720 }];
		expect(await op('setAvailability', { id: sam, times, wish_minutes: 600 })).toEqual({ staff_id: sam, times, wish_minutes: 600 });
		expect(await op('getAvailability', { id: sam })).toEqual({ staff_id: sam, times, wish_minutes: 600 });
		await expect(op('setAvailability', { id: sam, times: [{ weekday: 1, start_minute: 545, end_minute: 720 }] })).rejects.toThrow(/half hours/);
		expect(await op('listTimeOffBalances', { year: 2026 })).toEqual({ year: 2026, balances: [{ staff_id: sam, name: 'Sam', has: null, taken: 0, asked: 0, left: null }] });
	});

	it('reads the ways to pay and what a project came to', async () => {
		for (const id of ['pricing', 'projects', 'crm']) await setEnabled(id, true, null, s);
		expect(((await op('listPaymentMethods')).methods as Json[]).map((m) => m.how)).toContain('cash');
		expect((await op('listReceipts')).data).toEqual([]);
		const p = await op('createProject', { name: 'Pilot', type: 'Commercial' });
		expect(await op('getProjectResult', { id: p.id })).toMatchObject({ income_cents: 0, cost_cents: 0, margin_percent: null, frozen: false });
		const c = await op('addCompany', { name: 'Harbor' }), a = await op('addContact', { name: 'Bo', company_id: c.id }), d = await op('addContact', { name: 'Cy', company_id: c.id });
		await op('addContact', { name: 'Di' });
		expect(((await op('listContacts', { with_contact: a.id })).data as Json[]).map((x) => x.id)).toEqual([a.id, d.id]);
	});

	it('puts a workflow’s button on a page that shows no one record', async () => {
		for (const id of ['calendar', 'workflows']) await setEnabled(id, true, null, s);
		expect((await pluginPages(s)).map((p) => p.href)).toContain('/p/calendar');
		const ctx = { ...(await hookContext(s, {}, null)), staffId: sam };
		const c = await create(ctx, {
			name: 'Morning',
			flow: { trigger: { kind: 'hand', set: { on: 'page:/p/calendar', who: 'staff' } }, steps: [{ id: 's1', kind: 'notify', set: { who: 'admins', title: 'Good morning' } }], next: 2 }
		});
		if (!c.ok) throw new Error(c.message);
		expect(await publish(ctx, c.id, () => true, Number((await flowRow(ctx.db, c.id))!.stamp))).toMatchObject({ ok: true });
		expect(await pageLinks({ id: sam, role: 'admin' }, '/p/calendar', s)).toMatchObject([{ label: 'Morning', plugin: 'workflows' }]);
		expect(await pageLinks({ id: sam, role: 'admin' }, '/p/calendar/other', s)).toEqual([]);
	});
});
