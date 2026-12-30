import { beforeEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { EVENTS } from '../../src/lib/events';
import { all, get, immediate, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

// core.operations / core.operate / core.because: what a plugin can ask the program to do, as somebody.
let s: Store, admin: number, helper: number, ada: number, model: number;
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
beforeEach(async () => {
	s = await openStore(await freshWhere());
	useStore(s);
	setPluginSource(() => PLUGINS);
	const staff = async (name: string, role: string, roleId: number | null = null) =>
		Number((await run(
			sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${role}, ${roleId}, ${at(0)})`,
			s
		)).lastInsertRowid);
	admin = await staff('Sam', 'admin');
	const looks = Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Looks only', '["reports"]', ${at(0)})`, s)).lastInsertRowid);
	helper = await staff('Jo', 'staff', looks);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${at(0)})`, s)).lastInsertRowid);
	model = await modelId('Camera A', 'Cameras', s);
	await addItems(model, 2, [], null, s);
});
const op = (name: string, args: Record<string, unknown>, who = admin) => coreFor(1, s).operate!(name, args, who);
const booking = (qty = 1) => ({ borrower_id: ada, pickup_at: at(24), return_at: at(48), lines: [{ model_id: model, qty }] });

describe('core.operate', () => {
	it('works with the API plugin off, and what it does is on the record as that person’s', async () => {
		const b = (await op('createBooking', booking())) as { id: number; status: string };
		expect(b).toMatchObject({ status: 'reserved', borrower_id: ada });
		expect(await get(sql`SELECT staff_id, action FROM audit_log WHERE action = 'booking_created'`, s)).toEqual({ staff_id: admin, action: 'booking_created' });
		expect(((await op('getBooking', { id: b.id })) as { id: number }).id).toBe(b.id);
		expect(((await op('listBookings', { status: 'reserved' })) as { data: unknown[] }).data).toHaveLength(1);
	});

	it('does what the person’s role allows today, and nothing for somebody who left', async () => {
		await expect(op('createBooking', booking(), helper)).rejects.toThrow('Jo’s role doesn’t allow this');
		await run(sql`UPDATE staff SET role = 'admin' WHERE id = ${helper}`, s);
		await expect(op('createBooking', booking(), helper)).resolves.toMatchObject({ status: 'reserved' });
		await run(sql`UPDATE staff SET removed_at = ${at(0)} WHERE id = ${helper}`, s);
		await expect(op('createBooking', booking(), helper)).rejects.toThrow('no longer on the staff');
		expect(await all(sql`SELECT id FROM bookings`, s)).toHaveLength(1);
	});

	it('a refusal is thrown in words, and takes back everything in the same transaction', async () => {
		await expect(op('createBooking', booking(5))).rejects.toMatchObject({ name: 'OperationRefused', status: 409 });
		await expect(op('createBooking', { ...booking(), color: 'red' })).rejects.toThrow('doesn’t take `color`');
		await expect(op('getBooking', { id: 999 })).rejects.toMatchObject({ status: 404 });
		await expect(op('connect', {})).rejects.toMatchObject({ status: 404 });
		await expect(immediate(async () => { await op('createBooking', booking()); await op('createBooking', booking(5)); }, s)).rejects.toThrow();
		expect(await all(sql`SELECT id FROM bookings`, s)).toEqual([]);
	});

	it('a plugin’s operations are there while it is on', async () => {
		const names = async () => (await coreFor(1, s).operations!()).map((o) => o.op);
		expect(await names()).not.toContain('addShiftNote');
		await expect(op('addShiftNote', { note: 'Hi' })).rejects.toMatchObject({ status: 404 });
		await setEnabled('shift-notes', true, null, s);
		expect(await names()).toContain('addShiftNote');
		const o = (await coreFor(1, s).operations!()).find((x) => x.op === 'createBooking')!;
		expect(o).toMatchObject({ area: 'Bookings', writes: true });
		expect(o.input).toMatchObject({ type: 'object', required: expect.arrayContaining(['borrower_id']) });
		expect(o.allowed((p) => p === 'bookings')).toBe(true);
		expect(o.allowed(() => false)).toBe(false);
	});

	it('because: every line written says what did it', async () => {
		const core = coreFor(1, s);
		await core.because!('workflows:7', () => op('createBooking', booking()));
		await op('createBooking', booking());
		const rows = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_created' ORDER BY id`, s);
		expect(rows.map((r) => JSON.parse(r.data).cause)).toEqual(['workflows:7', undefined]);
	});

	it('events: each once by name; a plugin’s never stands for a core action', async () => {
		await setEnabled('pricing', true, null, s);
		const list = await coreFor(1, s).events!();
		expect(new Set(list.map((e) => e.type)).size).toBe(list.length);
		const core = new Set(list.filter((e) => !e.plugin).flatMap((e) => e.actions));
		expect(list.filter((e) => e.plugin && e.actions.some((a) => core.has(a)))).toEqual([]);
		for (const e of list.filter((x) => x.part)) {
			const wide = list.find((x) => x.type === e.part)!;
			expect(wide.part, e.type).toBeUndefined();
			expect(e.actions.some((a) => wide.actions.includes(a)), e.type).toBe(true);
		}
	});

	it('the record an event is about can be read: a workflow gets it with the event', async () => {
		for (const p of PLUGINS) await setEnabled(p.id, true, null, s).catch(() => undefined);
		const core = coreFor(1, s), names = new Set((await core.operations!()).map((o) => o.op)), { readerName } = await import('../../src/plugins/workflows/offers');
		const about = (await core.events!()).filter((e) => e.about);
		expect(about.length).toBeGreaterThan(80);
		// A kind of record nothing reads yet: the event still starts a workflow, with only its number.
		expect([...new Set(about.map((e) => e.about!).filter((k) => !names.has(readerName(k))))].sort()).toEqual([]);
	});
	it('every event is something that is really written down: no trigger that can never fire', async () => {
		const files = (d: string): string[] =>
			readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(`${d}/${f.name}`) : /\.ts$/.test(f.name) && !/activity|events\.ts$/.test(f.name) ? [`${d}/${f.name}`] : []));
		const code = files('src').map((f) => readFileSync(f, 'utf8').replace(/actions: \[[^\]]*\]/g, '')).join('\n');
		const said = (a: string) =>
			code.includes(`'${a}'`)
				|| code.includes(`"${a}"`)
				|| a.startsWith('due_')
				|| /^supply_order_(send|receive|pay|cancel|approve|reopen|close)$/.test(a)
				|| /^(item|kit)_serviced$/.test(a)
				|| /^(item|model|borrower)_deleted$/.test(a);
		const all = [...EVENTS.map((e) => ({ of: 'core', ...e })), ...PLUGINS.flatMap((p) => (p.events ?? []).map((e) => ({ of: p.id, ...e })))];
		expect(all.flatMap((e) => e.actions.filter((a) => !said(a)).map((a) => `${e.of} ${e.type}: ${a}`))).toEqual([]);
		for (const p of PLUGINS) {
			const names = (p.events ?? []).map((e) => e.type);
			expect(new Set(names).size, p.id).toBe(names.length);
			expect((p.events ?? []).filter((e) => e.actions.length > 20 || e.label.length > 120)).toEqual([]);
		}
	});
});
