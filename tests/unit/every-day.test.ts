// Small things for every day at the counter: finding a booking, looking a label up without checking it in, taking gear
// straight over from another booking, service that is due, a reminder that repeats and the day's list by email.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { findBooking } from '../../src/lib/find-booking';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, moveHere, scanIn, scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, scanNotes, setEnabled, setPluginSource, waitingFor } from '../../src/lib/server/plugins';
import { lookUp } from '../../src/lib/server/scan';
import { dueItems, maintenance, setInterval } from '../../src/plugins/maintenance/index';
import { addresses, morningList, sendToday } from '../../src/plugins/morning-list/index';
import { againNo, reminders, sendDue } from '../../src/plugins/reminders/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } } };
const H = 3600_000, D = 24 * H;
const person = async (name: string, group = '') => (await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES (${name}, ${`${name.split(' ')[0].toLowerCase()}@example.com`}, ${group}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const book = async (who: number, model: number, qty = 1, from = new Date(), to = new Date(Date.now() + D)) => {
	const r = await createBooking({ borrowerId: who, pickupAt: from, returnAt: to, lines: [{ target: { modelId: model }, qty }], staffId: null }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const ctx = (settings: Record<string, unknown> = {}, now = new Date()) => ({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now, settings });

beforeEach(async () => {
	s = await openStore(await freshWhere('every-day'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [maintenance, reminders, morningList, mailer]);
	await setEnabled('mailer', true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
});

describe('finding a booking', () => {
	const ids = async (q: string, people = true) => {
		const f = findBooking(q, people)!;
		return (await pluginDb(s).all<{ id: number }>(`SELECT b.id FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${f.sql} ORDER BY b.id`, ...f.params)).map((r) => r.id);
	};
	it('by person, group, number, gear and a label’s code; every word has to match', async () => {
		const m = await modelId('Tilta 50% Mount', 'Rigs', s), l = await modelId('Light', 'Lights', s);
		const [i] = await addItems(m, 2, [], null, s);
		await addItems(l, 2, [], null, s);
		const ada = await person('Ada Park', 'Video 1'), ben = await person('Ben Ode', 'Video 2');
		const a = await book(ada, m), b = await book(ben, l), c = await book(ben, m);
		await scanOut(c, await codeOf(i), null, new Date(), s);
		expect(findBooking('  ')).toBeNull();
		expect(await ids('PARK')).toEqual([a]);
		expect(await ids('video')).toEqual([a, b, c]);
		expect(await ids('ben light')).toEqual([b]);
		expect(await ids(`#${b}`)).toEqual([b]);
		expect(await ids(String(c))).toContain(c);
		expect(await ids((await codeOf(i)).toLowerCase())).toEqual([c]);
		expect(await ids('50%')).toEqual([a, c]);
		expect(await ids('5_%')).toEqual([]);
		expect(await ids("' OR 1=1 --")).toEqual([]);
		// Whoever may not read people can't find a booking by a name.
		expect(await ids('park', false)).toEqual([]);
		expect(await ids('light', false)).toEqual([b]);
	});
});

describe('Scan', () => {
	it('just looks it up: nothing comes back', async () => {
		const m = await modelId('Light', 'Lights', s), [i] = await addItems(m, 1, [], null, s), b = await book(await person('Ada Park'), m);
		await scanOut(b, await codeOf(i), null, new Date(), s);
		expect(await lookUp(await codeOf(i), s)).toMatchObject({ kind: 'go', href: `/admin/items/${i}` });
		expect(await lookUp(`#${b}`, s)).toMatchObject({ kind: 'go', href: `/admin/bookings/${b}` });
		expect(await lookUp(String(b), s)).toMatchObject({ kind: 'go', href: `/admin/bookings/${b}` });
		expect(await lookUp('#9999', s)).toMatchObject({ kind: 'no', verdict: 'No such booking' });
		expect(await lookUp('NOPE', s)).toMatchObject({ kind: 'no', verdict: 'Not found' });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments WHERE in_at IS NULL`, s))!.n).toBe(1);
	});
	it('takes gear over from the booking it is still out on, and only from that one', async () => {
		const m = await modelId('Light', 'Lights', s), [i] = await addItems(m, 2, [], null, s), code = await codeOf(i);
		const a = await book(await person('Ada Park'), m), b = await book(await person('Ben Ode'), m);
		await scanOut(a, code, null, new Date(), s);
		const no = await scanOut(b, code, null, new Date(), s);
		expect(no).toMatchObject({ ok: false, elsewhere: { bookingId: a, borrower: 'Ada Park' } });
		// Asked about another booking than the one it is on now: nothing moves.
		expect((await moveHere(b, code, b, null, true, new Date(), s)).ok).toBe(false);
		const r = await moveHere(b, code, a, null, true, new Date(), s);
		expect(r).toMatchObject({ ok: true });
		expect(r.message).toContain(`Checked in from #${a}.`);
		expect(await all(sql`SELECT booking_id, in_at IS NULL AS out FROM assignments ORDER BY id`, s)).toEqual([{ booking_id: a, out: expect.toSatisfy((v) => !v || v === 0) }, { booking_id: b, out: expect.toSatisfy((v) => !!v) }]);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${a}`, s))!.status).toBe('returned');
	});
	it('says it is back when it can’t go out here after all', async () => {
		const m = await modelId('Light', 'Lights', s), l = await modelId('Lens', 'Glass', s), [i] = await addItems(m, 1, [], null, s), code = await codeOf(i);
		await addItems(l, 1, [], null, s);
		const a = await book(await person('Ada Park'), m), b = await book(await person('Ben Ode'), l);
		await scanOut(a, code, null, new Date(), s);
		const r = await moveHere(b, code, a, null, false, new Date(), s);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(/^Checked in from #\d+\. Light isn’t on this booking/);
		expect(await get(sql`SELECT 1 AS x FROM assignments WHERE in_at IS NULL`, s)).toBeUndefined();
	});
});

describe('service that is due', () => {
	beforeEach(async () => void (await setEnabled('maintenance', true, null, s)));
	it('is counted for Today, said at the scan, and stops when it is logged', async () => {
		const m = await modelId('Camera', 'Cameras', s), [i, j] = await addItems(m, 2, [], null, s), code = await codeOf(i);
		await setInterval(pluginDb(s), m, 2, null);
		const ada = await person('Ada Park');
		for (let k = 0; k < 2; k++) { const b = await book(ada, m); await scanOut(b, code, null, new Date(Date.now() + k + 5), s); await scanIn(code, null, { bookingId: b, now: new Date(Date.now() + k + 6) }, s); }
		expect((await dueItems(pluginDb(s), new Date())).map((d) => d.id)).toEqual([i]);
		expect(await waitingFor({ id: 1, role: 'staff' }, s)).toContainEqual(expect.objectContaining({ count: 1, label: 'Due for service' }));
		expect(await scanNotes({ way: 'in', bookingId: 1, itemIds: [i], kitId: null }, s)).toEqual([`Camera (${code}): service due, 2 checkouts since its last service (every 2).`]);
		expect(await scanNotes({ way: 'in', bookingId: 1, itemIds: [j], kitId: null }, s)).toEqual([]);
		const out = await coreFor(null, s).scanOut!(await book(ada, m), code);
		expect(out).toMatchObject({ ok: true, notes: [expect.stringContaining('service due')] });
		const page = maintenance.pages!.service, form = new FormData();
		form.set('item', String(i));
		expect(await page.actions!.log({ ...ctx(), form } as never)).toMatchObject({ ok: true });
		expect(await dueItems(pluginDb(s), new Date(Date.now() + 1000))).toEqual([]);
	});
	it('for a kit as one thing: its trips count, not its pieces', async () => {
		const m = await modelId('Body', 'Cameras', s), n = await modelId('Battery', 'Power', s);
		const items = [...(await addItems(m, 1, [], null, s)), ...(await addItems(n, 3, [], null, s))];
		const at = new Date(Date.now() - H).toISOString();
		const km = (await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Doc kit', ${at})`, s)).lastInsertRowid as number;
		const kit = { id: (await run(sql`INSERT INTO kits (kit_model_id, name, code, created_at) VALUES (${km}, 'Doc kit 1', 'KT123456', ${at})`, s)).lastInsertRowid as number, code: 'KT123456', kit_model_id: km };
		for (const i of items) await run(sql`UPDATE items SET kit_id = ${kit.id} WHERE id = ${i}`, s);
		await setInterval(pluginDb(s), kit.kit_model_id, 2, null, 'kit_model');
		const ada = await person('Ada Park');
		for (let t = 0; t < 2; t++) {
			expect(await dueItems(pluginDb(s), new Date())).toEqual([]);
			const r = await createBooking({ borrowerId: ada, pickupAt: new Date(), returnAt: new Date(Date.now() + D), lines: [{ target: { kitModelId: kit.kit_model_id }, qty: 1 }], staffId: null }, s);
			if (!r.ok) throw new Error(JSON.stringify(r));
			expect((await scanOut(r.id, kit.code, null, new Date(Date.now() + t * 10 + 5), s)).ok).toBe(true);
			for (const i of items) await scanIn(await codeOf(i), null, { bookingId: r.id }, s);
		}
		expect(await dueItems(pluginDb(s), new Date())).toMatchObject([{ kind: 'kit', id: kit.id }]);
		expect(await dueItems(pluginDb(s), new Date(), { itemIds: items, kitId: null })).toEqual([]);
		const form = new FormData();
		form.set('kit', String(kit.id));
		expect(await maintenance.pages!.service.actions!.log({ ...ctx({}, new Date(Date.now() + 1000)), form } as never)).toMatchObject({ ok: true });
		expect(await dueItems(pluginDb(s), new Date(Date.now() + 2000))).toEqual([]);
	});
});

describe('the overdue email again', () => {
	it('counts whole stretches since the first was due, up to ten', () => {
		const back = '2026-01-01T00:00:00.000Z', at = (h: number) => new Date(Date.parse(back) + h * H);
		expect([0, 1, 48, 49, 97, 24 * 400].map((h) => againNo(back, at(h), 1, 2))).toEqual([0, 0, 0, 1, 2, 10]);
		expect(againNo(back, at(500), 1, 0)).toBe(0);
	});
	it('goes again every so many days while something is out, once each time, and stops when it is back', async () => {
		await setEnabled('reminders', true, null, s);
		const m = await modelId('Light', 'Lights', s), [i] = await addItems(m, 1, [], null, s), code = await codeOf(i);
		const b = await book(await person('Ada Park'), m, 1, new Date(Date.now() - 3 * H), new Date(Date.now() + H));
		await scanOut(b, code, null, new Date(), s);
		const late = Date.now() + 3 * H, go = async (days: number, every = 2) => { const n = await sendDue(ctx({ overdue_every: every }, new Date(late + days * D))); await sendWaiting(s); return n; };
		expect(await go(0)).toBe(1);
		expect(await go(1)).toBe(0);
		expect(await go(2)).toBe(1);
		expect(await go(2.1)).toBe(0);
		// Off for a week: one goes, not three.
		expect(await go(9)).toBe(1);
		expect(await go(11, 0)).toBe(0);
		await scanIn(code, null, { bookingId: b }, s);
		expect(await go(13)).toBe(0);
		expect(outbox.filter((o) => o.subject.startsWith('Overdue'))).toHaveLength(3);
		expect(await all(sql`SELECT 1 AS x FROM audit_log WHERE action = 'due_reminders_overdue'`, s)).toHaveLength(3);
	});
});

describe('the morning list', () => {
	const at = (h: number) => new Date(Date.UTC(2027, 2, 2, h, 5));
	it('reads the addresses out of a box', () => expect(addresses('a@x.org, b@y.org;\nnope a@x.org')).toEqual({ good: ['a@x.org', 'b@y.org'], bad: ['nope'] }));
	it('goes once a day at its hour, names the gear, and never a phone number', async () => {
		await setEnabled('morning-list', true, null, s);
		const m = await modelId('Light', 'Lights', s);
		await addItems(m, 3, [], null, s);
		const ada = await person('Ada Park');
		await run(sql`UPDATE borrowers SET phone = '555-0100' WHERE id = ${ada}`, s);
		await book(ada, m, 2, at(15), new Date(at(15).getTime() + D));
		const set = { to: 'desk@example.org, lead@example.org', hour: 7 };
		expect(await sendToday(ctx(set, at(6)))).toBe(false);
		expect(await sendToday(ctx(set, at(13)))).toBe(false);
		expect(await sendToday(ctx(set, at(8)))).toBe(true);
		expect(await sendToday(ctx(set, at(9)))).toBe(false);
		await sendWaiting(s, at(9));
		expect(outbox.map((o) => o.to).sort()).toEqual(['desk@example.org', 'lead@example.org']);
		expect(outbox[0].text).toContain('Going out (1)\n- 3:05 PM  Ada Park, #1\n    2 × Light');
		expect(outbox[0].text).not.toContain('555');
	});
	it('says nothing on an empty day unless asked to', async () => {
		await setEnabled('morning-list', true, null, s);
		expect(await sendToday(ctx({ to: 'desk@example.org', hour: 7 }, at(8)))).toBe(false);
		expect(await sendToday(ctx({ to: 'desk@example.org', hour: 7, quiet_days: true }, at(8)))).toBe(true);
	});
});
