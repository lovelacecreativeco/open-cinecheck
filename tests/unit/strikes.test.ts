// Strikes people can see and ask about (src/plugins/holds): emails go only once turned on, an old strike stops counting,
// each can be asked about once by the person it is on, taking it back lifts the hold it led to, and nothing is shown
// until it is switched on.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { borrowerNotices, pluginDb, recordParts, saveSettings, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { activeHold, addStrike, holds, strikePoints } from '../../src/plugins/holds/index';
import { portal } from '../../src/plugins/portal/index';
import { sha } from '../../src/plugins/portal/portal';
import { freshWhere } from '../fresh-db';

let s: Store, me: number, ada: number, lee: number, now: Date;
const outbox: OutgoingEmail[] = [], DAY = 86_400_000, TOKEN = 'a'.repeat(48);
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } } };
const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const set = (o: Record<string, string>) => saveSettings('holds', form({ no_show_hours: 2, until_closing: 'yes', no_show_weight: 1, late_minutes: 60, late_weight: 1, strikes_to_hold: 2, hold_days: 30, strikes_last: 0, ...o }), me, s);
const ctx = async (staff: number | null = me) => ({ db: pluginDb(s), core: coreFor(staff, s), settings: await settingsFor('holds', s), now, zone: 'UTC', staffId: staff, staffRole: 'admin', terms: {}, url: new URL('http://x/p/holds') });
const strike = async (who = ada, at = now) => addStrike({ ...(await ctx()), now: at } as never, who, null, 'manual', 1);
const pub = () => ({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now, settings: {}, staffId: null, terms: {}, program: 'Harbor', url: new URL('http://x/account'), rest: '', network: 'n', cookies: { get: () => TOKEN, set() {}, delete() {} } });
const seen = async () => ((await portal.public!.me.load(pub() as never)) as { strikes: { points: number; strikes: Array<{ id: number; asked: string | null; until: string | null }> } | null }).strikes;
const ask = (id: number, why = 'The bus broke down') => portal.public!.me.actions!.aboutStrike({ ...pub(), form: form({ strike: id, why }) } as never) as Promise<{ ok: boolean; message: string; errors?: Record<string, string> }>;
const act = async (name: string, f: Record<string, string | number>) => holds.pages![''].actions![name]({ ...(await ctx()), form: form(f) } as never) as Promise<{ ok: boolean; message: string }>;
const waits = async () => ((await holds.hooks!.waiting!((await ctx()) as never)) as { count: number } | null)?.count ?? 0;
const mails = async () => { await sendWaiting(s); return outbox.map((m) => `${m.to}: ${m.subject}`); };
const ids = async (who = ada) => (await all<{ id: number }>(sql`SELECT id FROM p_holds_strikes WHERE borrower_id = ${who} ORDER BY id`, s)).map((r) => Number(r.id));

beforeEach(async () => {
	s = await openStore(await freshWhere('strikes'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [holds, portal, mailer]);
	for (const p of ['holds', 'portal', 'mailer']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor')`, s);
	now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
	me = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
	const person = async (n: string, e: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${n}, ${e}, ${now.toISOString()})`, s)).lastInsertRowid);
	ada = await person('Ada Park', 'ada@example.com');
	lee = await person('Lee Quill', 'lee@example.com');
	await run(sql`INSERT INTO p_portal_sessions (token_hash, borrower_id, created_at, last_used_at, expires_at) VALUES (${sha(TOKEN)}, ${ada}, ${now.toISOString()}, ${now.toISOString()}, ${new Date(now.getTime() + 30 * DAY).toISOString()})`, s);
	await set({});
});

describe('on the person’s own page', () => {
	const part = async (admin = true, who = ada) => (await recordParts({ id: me, role: admin ? 'admin' : 'staff', all: admin, perms: admin ? [] : ['holds.use'] } as never, { kind: 'borrower', id: who }, s))[0];
	it('a hold is placed, explained and lifted, and a strike added, asked about and taken back', async () => {
		expect(await part(false)).toBeUndefined();
		expect((await part()).blocks.map((b) => b.type)).toEqual(['fold', 'fold']);
		expect(await act('hold', { borrower: ada, note: 'Owes a lens', until: '' })).toMatchObject({ ok: true });
		const held = await part();
		expect(JSON.stringify(held)).toContain('Owes a lens');
		expect(JSON.stringify(held)).not.toContain('Put on hold');
		// The note is for administrators; other staff see that it was placed, and no form.
		const seenByStaff = JSON.stringify(await part(false));
		expect(seenByStaff).toContain('Placed by staff');
		expect(seenByStaff).not.toMatch(/Owes a lens|"type":"form"/);
		// The page says it at the top, without a second way to the same thing.
		const top = (await borrowerNotices({ borrowerId: ada }, s)).filter((n) => n.plugin === 'holds');
		expect(top).toMatchObject([{ title: 'On hold' }]);
		expect(top[0].action).toBeUndefined();
		const lift = held.blocks.find((b) => b.type === 'form') as { fields: Array<{ name: string; value: number }> };
		expect(await act('lift', { id: lift.fields[0].value })).toMatchObject({ ok: true });
		expect(await act('strike', { borrower: ada, weight: 1 })).toMatchObject({ ok: true });
		await set({ show_strikes: 'yes' });
		await ask((await ids())[0], 'The train stopped');
		const said = JSON.stringify(await part());
		expect(said).toContain('They asked about it: The train stopped');
		expect(said).toContain('Keep it');
		expect(JSON.stringify(await part(true, lee))).not.toContain('train');
		await act('unstrike', { id: (await ids())[0] });
		expect((await part()).blocks.map((b) => b.type)).toEqual(['fold', 'fold']);
	});
});

describe('strikes', () => {
	it('no email goes until it is turned on; then one for the strike and one for the hold', async () => {
		await strike();
		expect(await mails()).toEqual([]);
		for (const id of ['holds.strike', 'holds.held']) await changeAutoEmail(id, { on: true }, me, s);
		await strike();
		expect((await mails()).sort()).toEqual(['ada@example.com: A strike on your account', 'ada@example.com: Your account is on hold']);
		const text = outbox.map((m) => m.text).join('\n');
		expect(text).toContain('You have 2 strike points now. At 2, booking stops for 30 days.');
		expect(text).toMatch(/on hold until \w{3}, \w{3} \d+/);
		// A hold by hand says so too, never the note, and only once.
		outbox.length = 0;
		await act('hold', { borrower: lee, note: 'Shouted at Jo', until: '' });
		expect(await mails()).toEqual(['lee@example.com: Your account is on hold']);
		expect(JSON.stringify(outbox)).not.toContain('Shouted');
		expect(outbox[0].text).toContain('on hold until we lift it');
	});
	it('an old strike stays listed and stops counting', async () => {
		await strike(ada, new Date(now.getTime() - 100 * DAY));
		await set({ strikes_last: '90' });
		await strike();
		expect(await activeHold(pluginDb(s), ada, now)).toBeUndefined();
		expect(await strikePoints(pluginDb(s), ada)).toBe(2);
		expect(JSON.stringify(await holds.pages![''].load!((await ctx()) as never))).toContain('1, no longer counts');
		await strike();
		expect(await activeHold(pluginDb(s), ada, now)).toMatchObject({ auto: 1 });
	});
	it('shown only when switched on, with one question each, by the person it is on', async () => {
		await strike(); await strike(lee);
		expect(await seen()).toBeNull();
		expect((await ask((await ids())[0])).ok).toBe(false);
		await set({ show_strikes: 'yes', strikes_last: '90' });
		const mine = (await seen())!;
		expect(mine).toMatchObject({ points: 1, strikes: [{ asked: null, until: expect.any(String) }] });
		expect(mine.strikes).toHaveLength(1);
		expect(await ask((await ids(lee))[0])).toMatchObject({ ok: false, message: expect.stringContaining('isn’t on your account') });
		expect((await ask(mine.strikes[0].id, ' ')).errors).toHaveProperty('why');
		expect(await waits()).toBe(0);
		expect((await ask(mine.strikes[0].id)).ok).toBe(true);
		expect(await ask(mine.strikes[0].id)).toMatchObject({ ok: false, message: expect.stringContaining('already') });
		expect((await seen())!.strikes[0].asked).toBe('waiting');
		expect(await waits()).toBe(1);
	});
	it('taken back: the hold it led to goes too; kept: it says so; each answered once', async () => {
		await set({ show_strikes: 'yes' });
		await changeAutoEmail('holds.answered', { on: true }, me, s);
		await strike(); await strike();
		const [one, two] = await ids();
		await ask(one); await ask(two);
		expect(await act('keep', { id: one })).toMatchObject({ ok: true });
		expect((await act('keep', { id: one })).ok).toBe(false);
		expect((await seen())!.strikes.find((x) => x.id === one)!.asked).toBe('kept');
		expect(await activeHold(pluginDb(s), ada, now)).toBeTruthy();
		expect(await act('unstrike', { id: two })).toEqual({ ok: true, message: 'Removed. The hold it led to is lifted.' });
		expect(await activeHold(pluginDb(s), ada, now)).toBeUndefined();
		expect(await waits()).toBe(0);
		await mails();
		expect(outbox.map((m) => /it stays|took it back/.exec(m.text)?.[0]).sort()).toEqual(['it stays', 'took it back']);
		const log = JSON.stringify(await all(sql`SELECT data FROM audit_log`, s));
		expect(log).not.toContain('bus broke');
	});
});
