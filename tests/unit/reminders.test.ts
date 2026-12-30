import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, all, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, runTicks, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { inTerms } from '../../src/lib/auto-emails';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { KINDS, reminders, sendDue as due } from '../../src/plugins/reminders/index';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: String(outbox.length) }; } } };
const H = 3600_000;
/** What is due, and the queue emptied as the minute job does. */
const sendDue = async (ctx: Parameters<typeof due>[0]) => {
	const n = await due(ctx);
	await sendWaiting(s);
	return n;
};

beforeEach(async () => {
	s = await openStore(await freshWhere('rem'));
	outbox.length = 0;
	setPluginSource(() => [reminders, mailer]);
	await setEnabled('mailer', true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
});

describe('reminders', () => {
	it('each reminder is claimed once: two runs at once send one email; a moved time is reminded again; returned thanks once', async () => {
		const m = await modelId('Light', 'Lights', s);
		const [item] = await addItems(m, 1, [], null, s);
		const code = (await all<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))[0].code;
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('No Mail', '', ${new Date().toISOString()})`, s);
		const now = Date.now();
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(now + 2 * H), returnAt: new Date(now + 30 * H), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		await setEnabled('reminders', true, null, s);
		const ctx = { db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now: new Date(now), settings: {} };
		const [a, c] = await Promise.all([sendDue(ctx), sendDue(ctx)]);
		expect(a + c).toBe(1);
		expect(outbox).toHaveLength(1);
		expect(outbox[0].to).toBe('ada@example.com');
		expect(outbox[0].subject).toMatch(/^Your gear is ready: pick it up /);
		expect(outbox[0].text).toContain('- 1 × Light');
		expect(outbox[0].text).toContain('Harbor Camera');
		expect(await sendDue(ctx)).toBe(0);
		// Out, then due soon; then the time moves: reminded again for the new time.
		const id = (b as { id: number }).id;
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(now - 3 * H).toISOString()} WHERE id = ${id}`, s);
		expect((await scanOut(id, code, null, new Date(), s)).ok).toBe(true);
		await run(sql`UPDATE bookings SET return_at = ${new Date(now + 5 * H).toISOString()} WHERE id = ${id}`, s);
		expect(await sendDue(ctx)).toBe(1);
		await run(sql`UPDATE bookings SET return_at = ${new Date(now + 6 * H).toISOString()} WHERE id = ${id}`, s);
		expect(await sendDue(ctx)).toBe(1);
		expect(outbox.map((o) => o.subject.split(' ')[0])).toEqual(['Your', 'Due', 'Due']);
		// Overdue, then back: one overdue email, one thank-you through afterCheckin.
		await run(sql`UPDATE bookings SET return_at = ${new Date(now - 2 * H).toISOString()} WHERE id = ${id}`, s);
		expect(await sendDue(ctx)).toBe(1);
		expect(outbox.at(-1)!.text).toContain('- 1 × Light');
		expect(outbox.at(-1)!.attachments?.map((x) => [x.filename, x.type])).toEqual([[`still-out-list-${id}.pdf`, 'application/pdf']]);
		expect(outbox.slice(0, 3).every((o) => !o.attachments?.length)).toBe(true);
		expect(await sendDue(ctx)).toBe(0);
		expect((await scanIn(code, null, {}, s)).ok).toBe(true);
		await sendWaiting(s);
		expect(outbox.at(-1)!.subject).toBe(`Thanks: everything on booking #${id} is back`);
		expect(outbox).toHaveLength(5);
		// The tick does the same work.
		expect(await runTicks(s)).toBeGreaterThanOrEqual(0);
		expect(outbox).toHaveLength(5);
	});

	it('overdue says only what is still out, and carries no list when its switch is off', async () => {
		const m = await modelId('Light', 'Lights', s), st = await modelId('Stand', 'Grip', s);
		const [light] = await addItems(m, 1, [], null, s), [stand] = await addItems(st, 1, [], null, s);
		const code = async (i: number) => (await all<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))[0].code;
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const now = Date.now();
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(now), returnAt: new Date(now + 5 * H), lines: [{ target: { modelId: m }, qty: 1 }, { target: { modelId: st }, qty: 1 }], staffId: null }, s);
		const id = (b as { id: number }).id;
		for (const i of [light, stand]) expect((await scanOut(id, await code(i), null, new Date(), s)).ok).toBe(true);
		expect((await scanIn(await code(light), null, {}, s)).ok).toBe(true);
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(now - 9 * H).toISOString()}, return_at = ${new Date(now - 2 * H).toISOString()} WHERE id = ${id}`, s);
		await setEnabled('reminders', true, null, s);
		expect(await sendDue({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now: new Date(now), settings: { attach_list: false } })).toBe(1);
		expect(outbox).toHaveLength(1);
		expect(outbox[0].text).toContain('- 1 × Stand');
		expect(outbox[0].text).not.toContain('Light');
		expect(outbox[0].attachments ?? []).toEqual([]);
	});

	it('sends nothing while email is off', async () => {
		await run(sql`UPDATE settings SET value = 'off' WHERE key = 'email_via'`, s);
		await setEnabled('reminders', true, null, s);
		expect(await sendDue({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now: new Date(), settings: {} })).toBe(0);
	});
});

describe('our wording in the program’s words', () => {
	it('says Checkout and the gear word, never touching a placeholder', () => {
		const school = { booking: 'Checkout', bookings: 'Checkouts', gear: 'Equipment' };
		const overdue = KINDS.find((k) => k.kind === 'overdue')!;
		expect(inTerms(overdue.subject, school)).toBe('Overdue: checkout #{{booking}}');
		expect(inTerms(overdue.body, school)).toContain('The equipment on checkout #{{booking}} was due back {{return}}');
		expect(inTerms(KINDS[0].body, school)).toContain('Checkout #{{booking}} is ready');
		expect(inTerms(overdue.subject)).toBe(overdue.subject);
	});
});
