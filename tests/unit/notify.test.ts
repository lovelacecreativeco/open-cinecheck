// Notifications: the pure rules, then the plugin against a real database (audit watcher, overdue claims, choices,
// emails claimed once, core.notify, kept 60 days).
import { sendWaiting } from '../../src/lib/server/email-queue';
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { all, audit, get, openStore, run, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { notify, catchUp, checkOverdue, sendDue } from '../../src/plugins/notify/index';
import { cleanTitle, fromAudit, hrefOk, kindWords, prefFor, readInput } from '../../src/plugins/notify/rules';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

describe('notify rules', () => {
	it('checks what core.notify is asked, and refuses each wrong part in words', () => {
		expect(readInput({ role: 'admin', title: ' Due  back\n', href: '/bookings/3', kind: 'supply.due' })).toEqual({ ok: true, value: { staffIds: null, role: 'admin', title: 'Due back', href: '/bookings/3', kind: 'supply.due' } });
		expect(readInput({ staffIds: [2, 2, -1, 3], title: 'x', href: '/', kind: 'overdue' })).toMatchObject({ ok: true, value: { staffIds: [2, 3], role: null } });
		expect(readInput({ role: 'admin', title: '', href: '/x', kind: 'a.b' })).toMatchObject({ ok: false, message: /title/ });
		expect(readInput({ role: 'admin', title: 'x', href: 'https://evil.example', kind: 'a.b' })).toMatchObject({ ok: false, message: /path inside the app/ });
		expect(readInput({ role: 'admin', title: 'x', href: '//evil.example', kind: 'a.b' })).toMatchObject({ ok: false });
		expect(readInput({ role: 'admin', title: 'x', href: '/x', kind: 'Not A Kind' })).toMatchObject({ ok: false, message: /kind/ });
		expect(readInput({ title: 'x', href: '/x', kind: 'a.b' })).toMatchObject({ ok: false, message: /who/ });
		expect(readInput({ role: 'staff', staffIds: [1], title: 'x', href: '/x', kind: 'a.b' })).toMatchObject({ ok: false });
		expect(cleanTitle('a'.repeat(300))).toHaveLength(140);
		expect(hrefOk('/p/x?id=1')).toBe(true);
		expect(hrefOk('/\\evil')).toBe(false);
		expect(kindWords('supply.due_back')).toBe('Supply: due back');
	});
	it('defaults: in the app for its audience, never by email; a saved choice wins', () => {
		expect(prefFor('payment', 'staff', undefined)).toEqual({ app: false, email: false });
		expect(prefFor('payment', 'admin', undefined)).toEqual({ app: true, email: false });
		expect(prefFor('incident', 'staff', undefined)).toEqual({ app: true, email: false });
		expect(prefFor('payment', 'staff', { app: true, email: true })).toEqual({ app: true, email: true });
		expect(prefFor('other.thing', 'staff', undefined)).toEqual({ app: true, email: false });
	});
	it('reads only fixed audit actions, ids only', () => {
		const row = { id: 1, at: '', staff_id: 2, action: 'incident_opened', entity: 'incident', entity_id: 5, data: '{"booking":9,"note":"secret"}' };
		expect(fromAudit(row)).toEqual({ kind: 'incident', title: 'Incident #5 opened on booking #9', href: '/p/incidents/incident?id=5', actor: 2 });
		expect(fromAudit({ ...row, action: 'booking_created', entity: 'booking', staff_id: null })).toMatchObject({ kind: 'review' });
		expect(fromAudit({ ...row, action: 'booking_created', entity: 'booking', staff_id: 3 })).toBeNull(); // made at the counter
		expect(fromAudit({ ...row, action: 'item_saved' })).toBeNull();
		expect(fromAudit({ ...row, entity_id: null })).toBeNull();
	});
});

let s: Store;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: String(outbox.length) }; } } };
const ctx = (now = new Date()) => ({ db: pluginDb(s), core: coreFor(null, s), now, zone: 'UTC', settings: {}, staffId: null });
const staffRow = async (name: string, role: 'admin' | 'staff') => Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.toLowerCase().replace(/\W/g, '') + '@example.org'}, 'x', ${role}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const items = (staffId: number) => all<{ kind: string; title: string; shown: number; email: string; read_at: string | null }>(sql`SELECT kind, title, shown, email, read_at FROM p_notify_items WHERE staff_id = ${staffId} ORDER BY id`, s);

describe('notify plugin', () => {
	let admin = 0, worker = 0;
	beforeEach(async () => {
		s = await openStore(await freshWhere('notify'));
		outbox.length = 0;
		admin = await staffRow('Admin One', 'admin');
		worker = await staffRow('Jo Worker', 'staff');
		await audit('before_install', 'x', 1, {}, null, s); // already in the log: never notified
		setPluginSource(() => [notify, mailer]);
		await setEnabled('mailer', true, null, s);
		await setEnabled('notify', true, null, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	});

	it('an incident opened by one person tells the others once; payments only admins; nothing from before install', async () => {
		await audit('incident_opened', 'incident', 7, { kind: 'damage', booking: 4 }, worker, s);
		await audit('invoice_payment', 'invoice', 3, { amount_cents: 100 }, null, s);
		const [a, b] = await Promise.all([catchUp(ctx()), catchUp(ctx())]);
		expect(a + b).toBe(2); // admin: incident + payment; worker: nothing of their own, no payment
		expect(await items(admin)).toEqual([expect.objectContaining({ kind: 'incident', title: 'Incident #7 opened on booking #4' }), expect.objectContaining({ kind: 'payment' })]);
		expect(await items(worker)).toEqual([]);
		expect(await catchUp(ctx())).toBe(0);
	});

	it('choices: off means nothing stored; email claimed once and sent once', async () => {
		await run(sql`INSERT INTO p_notify_prefs (staff_id, kind, app, email) VALUES (${admin}, 'incident', 0, 0), (${worker}, 'incident', 1, 1)`, s);
		await audit('incident_opened', 'incident', 8, {}, null, s);
		await catchUp(ctx());
		expect(await items(admin)).toEqual([]);
		expect(await items(worker)).toEqual([expect.objectContaining({ email: 'due', shown: 1 })]);
		const [x, y] = await Promise.all([sendDue(ctx()), sendDue(ctx())]);
		expect(x + y).toBe(1);
		await sendWaiting(s);
		expect(outbox).toHaveLength(1);
		expect(outbox[0].to).toBe('joworker@example.org');
		expect(outbox[0].subject).toBe('Incident #8 opened');
		expect(await sendDue(ctx())).toBe(0);
	});

	it('overdue gear is told once per return time', async () => {
		const br = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const ret = new Date(Date.now() - 3600_000).toISOString();
		const b = Number((await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${br}, ${new Date(Date.now() - 7200_000).toISOString()}, ${ret}, 'out', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const [a, c] = await Promise.all([checkOverdue(ctx()), checkOverdue(ctx())]);
		expect(a + c).toBe(2); // both on staff
		expect(await checkOverdue(ctx())).toBe(0);
		await run(sql`UPDATE bookings SET return_at = ${new Date(Date.now() - 1800_000).toISOString()} WHERE id = ${b}`, s);
		expect(await checkOverdue(ctx())).toBe(2);
	});

	it('core.notify reaches the plugin; refused in words for a bad input; kept 60 days', async () => {
		const core = coreFor(null, s);
		expect(await core.notify!({ role: 'admin', title: 'Supplier order due', href: '/p/supply', kind: 'supply.due' })).toEqual({ ok: true, delivered: 1 });
		expect(await core.notify!({ staffIds: [worker], title: 'Hi', href: 'https://example.org', kind: 'supply.due' })).toMatchObject({ ok: false, delivered: 0 });
		expect(await items(admin)).toEqual([expect.objectContaining({ kind: 'supply.due', title: 'Supplier order due' })]);
		await run(sql`UPDATE p_notify_items SET created_at = ${new Date(Date.now() - 61 * 86_400_000).toISOString()}`, s);
		await notify.hooks!.tick!(ctx());
		expect(await items(admin)).toEqual([]);
		// The bell counts unread for that person only.
		await core.notify!({ staffIds: [worker], title: 'One', href: '/', kind: 'supply.due' });
		expect(await notify.hooks!.bell!({ ...ctx(), staffId: worker, staffRole: 'staff' })).toEqual({ count: 1, href: '/p/notify', label: 'Notifications' });
		expect(await notify.hooks!.bell!({ ...ctx(), staffId: admin, staffRole: 'admin' })).toMatchObject({ count: 0 });
	});

	it('without the plugin, core.notify does nothing and says so', async () => {
		await setEnabled('notify', false, null, s);
		expect(await coreFor(null, s).notify!({ role: 'admin', title: 'x', href: '/', kind: 'a.b' })).toMatchObject({ ok: false, delivered: 0 });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_notify_items`, s))!.n).toBe(0);
	});
});
