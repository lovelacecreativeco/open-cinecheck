// Email that waits: nothing that should go is lost, nothing goes twice, and nobody is told less than what happened.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:net';
import { sql } from 'kysely';
import { all, get, immediate, openStore, run, type Store } from '../../src/lib/server/db';
import { sendEmail, smtpAgain, threwAgain } from '../../src/lib/server/email';
import { dontSend, keepForLater, nextTry, queueEmail, sendAgain, sendWaiting, waitingEmail, WAITS_MIN } from '../../src/lib/server/email-queue';
import { autoEmail, autoEmails, changeAutoEmail } from '../../src/lib/server/auto-emails';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { fillIn, serviceAgain, strangers, wordsProblem } from '../../src/lib/auto-emails';
import type { AutoEmailEvent, EmailResult, OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const out: OutgoingEmail[] = [];
let answer: (m: OutgoingEmail) => EmailResult | Promise<EmailResult> = () => ({ ok: true });
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { const r = await answer(m); if (r.ok) out.push(m); return r; } } };
const taken: AutoEmailEvent[] = [];
let take = false;
const flows: Plugin = { id: 'flows', name: 'Flows', description: 'x', version: 1, migrations: [], hooks: { autoEmail: (_c, e) => { taken.push(e); return take ? 'taken' : undefined; } } };
const holes = [{ key: 'who', label: 'who' }, { key: 'note', label: 'a note' }];
const desk: Plugin = {
	id: 'desk', name: 'Desk', description: 'x', version: 1, migrations: [], settings: [{ key: 'copies', label: 'Copies', type: 'boolean', default: true }],
	autoEmails: [
		{ key: 'late', label: 'Late', when: 'Gear is late', to: 'The borrower', subject: 'Late, {{who}}', body: 'Hi {{who}},\n\n{{note}}\n\nYour booking is late.\n\n{{business}}', placeholders: holes },
		{ key: 'a', label: 'A', when: 'a', to: 'x', setting: 'copies', subject: 'AAA', body: 'aaa', placeholders: [] },
		{ key: 'b', label: 'B', when: 'b', to: 'x', setting: 'copies', subject: 'BBB', body: 'bbb', placeholders: [] }
	]
};
const down = (): EmailResult => ({ ok: false, error: 'Nobody there.', later: true });
const later = (min: number) => new Date(Date.now() + min * 60_000);
const log = () => all<{ id: number; status: string; tries: number; error: string }>(sql`SELECT id, status, tries, error FROM email_log ORDER BY id`, s);
const kept = async () => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM email_outbox`, s))!.n);
const mail = { to: 'ada@example.org', subject: 'Hello', text: 'Words', kind: 'k' };
const key = process.env.SECRET_KEY;

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('queue'));
	out.length = taken.length = 0;
	take = false;
	answer = () => ({ ok: true });
	setPluginSource(() => [mailer, flows, desk]);
	for (const p of ['mailer', 'flows', 'desk']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear <gear@example.org>'), ('name', 'Harbor Camera')`, s);
});
afterEach(() => {
	if (key === undefined) delete process.env.SECRET_KEY;
	else process.env.SECRET_KEY = key;
});

describe('email that waits', () => {
	it('is kept when nobody answers, tried again at the times it says, and sent once', async () => {
		answer = down;
		expect(await sendEmail(mail, s)).toMatchObject({ ok: false, waiting: true });
		expect(await log()).toMatchObject([{ status: 'waiting', tries: 1, error: 'Nobody there.' }]);
		// The same email again (the button pressed twice) isn't kept twice.
		await sendEmail(mail, s);
		expect(await log()).toHaveLength(1);
		// Not yet: the first wait is a minute.
		expect(await sendWaiting(s, new Date())).toBe(0);
		expect((await log())[0].tries).toBe(1);
		expect(await sendWaiting(s, later(2))).toBe(0);
		expect((await log())[0]).toMatchObject({ status: 'waiting', tries: 2 });
		answer = () => ({ ok: true, id: 'x1' });
		expect(await sendWaiting(s, later(3))).toBe(0); // the second wait is five
		expect(await sendWaiting(s, later(8))).toBe(1);
		expect(out).toHaveLength(1);
		expect(await log()).toMatchObject([{ status: 'sent', tries: 3, error: '' }]);
		// Its words are gone once it went.
		expect(await kept()).toBe(0);
		expect(await sendWaiting(s, later(5000))).toBe(0);
	});

	it('waits longer each time, never less, and twice a day in the end', () => {
		const at = new Date('2026-01-01T00:00:00Z'), min = (n: number) => (nextTry(n, at).getTime() - at.getTime()) / 60_000;
		expect(WAITS_MIN.map((_, i) => min(i + 1))).toEqual(WAITS_MIN);
		for (let n = 1; n < 20; n++) expect(min(n + 1)).toBeGreaterThanOrEqual(min(n));
		expect(min(50)).toBe(720);
	});

	it('is given up when it is no longer worth sending; its words stay two weeks for “Send again”', async () => {
		answer = down;
		await sendEmail({ ...mail, until: later(30) }, s);
		await sendWaiting(s, later(31));
		expect(await log()).toMatchObject([{ status: 'failed', error: expect.stringMatching(/in time.*Nobody there/) }]);
		expect(await kept()).toBe(1);
		answer = () => ({ ok: true });
		expect(await sendAgain((await log())[0].id, null, s)).toBe(true);
		expect(await sendWaiting(s, later(1))).toBe(1);
		expect(out).toHaveLength(1);
		// Nothing left to send again.
		expect(await sendAgain((await log())[0].id, null, s)).toBe(false);
		// Another, left alone: its words go after two weeks.
		answer = () => ({ ok: false, error: 'No such person.' });
		await sendEmail({ ...mail, to: 'no@example.org' }, s);
		expect(await kept()).toBe(1);
		await sendWaiting(s, later(15 * 1440));
		expect(await kept()).toBe(0);
	});

	it('one that may have gone is never tried again by itself', async () => {
		answer = () => ({ ok: false, error: 'No answer.', unsure: true });
		expect(await sendEmail(mail, s)).toMatchObject({ ok: false, unsure: true });
		await queueEmail({ ...mail, to: 'bo@example.org' }, s);
		await sendWaiting(s, later(1));
		expect((await log()).map((l) => l.status)).toEqual(['unsure', 'unsure']);
		answer = () => ({ ok: true });
		expect(await sendWaiting(s, later(4000))).toBe(0);
		expect(out).toHaveLength(0);
	});

	it('a program that stopped while sending says it may have gone', async () => {
		await queueEmail(mail, s);
		await run(sql`UPDATE email_outbox SET taken_at = ${later(-11).toISOString()}`, s);
		await sendWaiting(s, later(1));
		expect(await log()).toMatchObject([{ status: 'unsure', error: expect.stringMatching(/may have gone/) }]);
		expect(out).toHaveLength(0);
	});

	it('is part of the transaction it is written in', async () => {
		await immediate(async () => {
			await queueEmail(mail, s);
			throw new Error('no');
		}, s).catch(() => {});
		expect(await log()).toHaveLength(0);
		await immediate(() => queueEmail(mail, s), s);
		expect(await sendWaiting(s, later(1))).toBe(1);
	});

	it('stays while email is off, and can be stopped by a person', async () => {
		await queueEmail(mail, s);
		await run(sql`UPDATE settings SET value = 'off' WHERE key = 'email_via'`, s);
		expect(await sendWaiting(s, later(1))).toBe(0);
		expect(await waitingEmail(s)).toMatchObject({ n: 1 });
		expect(await dontSend((await log())[0].id, null, s)).toBe(true);
		await run(sql`UPDATE settings SET value = 'plugin:mailer' WHERE key = 'email_via'`, s);
		expect(await sendWaiting(s, later(1))).toBe(0);
		expect(await log()).toMatchObject([{ status: 'stopped' }]);
		expect(await dontSend((await log())[0].id, null, s)).toBe(false);
	});

	it('words are encrypted while they wait; a sign-in link is never sent again by hand, nor kept without a key', async () => {
		answer = down;
		await sendEmail({ ...mail, text: 'plain words' }, s);
		await sendEmail({ ...mail, text: 'https://x/link/tok', secret: true, until: later(15) }, s);
		const rows = JSON.stringify(await all(sql`SELECT * FROM email_outbox`, s));
		expect(rows).not.toMatch(/plain words|link\/tok/);
		await sendWaiting(s, later(16));
		const link = (await log()).at(-1)!;
		expect(link.status).toBe('failed');
		expect(await sendAgain(link.id, null, s)).toBe(false);
		delete process.env.SECRET_KEY;
		const before = await kept();
		expect(await keepForLater({ ...mail, secret: true }, 'x', 'e', s)).toBe(false);
		answer = () => ({ ok: true });
		expect(await queueEmail({ ...mail, text: 'link2', secret: true }, s)).toEqual({ ok: true, id: 0 });
		expect(await kept()).toBe(before);
		expect(out.at(-1)!.text).toBe('link2');
	});

	it('property: whatever fails and however many jobs run at once, each email goes at most once, and all go in the end', async () => {
		let seed = 7;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
		const N = 40;
		for (let i = 0; i < N; i++) await queueEmail({ ...mail, to: `p${i}@example.org` }, s);
		answer = async () => { await new Promise((r) => setTimeout(r, rnd() * 3)); return rnd() < 0.4 ? down() : { ok: true }; };
		for (let round = 0, at = 1; round < 60 && out.length < N; round++, at += 200) await Promise.all([sendWaiting(s, later(at)), sendWaiting(s, later(at)), sendWaiting(s, later(at))]);
		expect(new Set(out.map((m) => m.to)).size).toBe(N);
		expect(out).toHaveLength(N);
		expect(await kept()).toBe(0);
	});
});

describe('a mail server that drops the line', () => {
	let srv: Server;
	const serve = (when: 'greeting' | 'after data' | 'busy') => new Promise<number>((ok) => {
		srv = createServer((c) => {
			c.on('error', () => {});
			if (when === 'greeting') return void c.destroy();
			let data = false;
			c.write('220 x\r\n');
			c.on('data', (d) => {
				const t = d.toString();
				if (data) { if (t.includes('\r\n.\r\n')) c.destroy(); return; }
				if (/^(EHLO|HELO)/.test(t)) c.write('250 OK\r\n');
				else if (/^RCPT/m.test(t) && when === 'busy') c.write('451 Try later\r\n');
				else if (/^DATA/m.test(t)) { data = true; c.write('354 go\r\n'); }
				else c.write('250 OK\r\n');
			});
		});
		srv.listen(0, '127.0.0.1', () => ok((srv.address() as { port: number }).port));
	});
	afterEach(() => new Promise<void>((ok) => srv.close(() => ok())));
	it('before the message went: it waits; after: it may have gone', async () => {
		for (const [when, status] of [['greeting', 'waiting'], ['busy', 'waiting'], ['after data', 'unsure']] as const) {
			const port = await serve(when);
			await run(sql`DELETE FROM settings WHERE key LIKE 'smtp%' OR key = 'email_via'`, s);
			await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('smtp_host', '127.0.0.1'), ('smtp_port', ${String(port)}), ('smtp_security', 'none')`, s);
			await sendEmail({ ...mail, subject: when }, s);
			expect([when, (await log()).at(-1)!.status]).toEqual([when, status]);
			if (when !== 'after data') await new Promise<void>((ok) => srv.close(() => ok()));
		}
	});
	it('what each kind of failure means', async () => {
		await serve('greeting');
		expect(smtpAgain({ code: 'EAUTH', responseCode: 535 }, false)).toEqual({ later: true });
		expect(smtpAgain({ code: 'EENVELOPE', responseCode: 550 }, false)).toEqual({});
		expect(smtpAgain({ code: 'EMESSAGE', responseCode: 452 }, true)).toEqual({ later: true });
		expect(smtpAgain({ code: 'ETIMEDOUT' }, true)).toEqual({ unsure: true });
		expect(threwAgain({ cause: { code: 'ECONNREFUSED' } })).toEqual({ later: true });
		expect(threwAgain({ name: 'TimeoutError' })).toEqual({ unsure: true });
		expect([401, 429, 500, 503].every((x) => serviceAgain(x).later)).toBe(true);
		expect(serviceAgain(504)).toEqual({ unsure: true });
		expect(serviceAgain(422)).toEqual({});
	});
});

describe('automatic emails', () => {
	const late = (o: Partial<Parameters<typeof autoEmail>[1]> = {}) => autoEmail('desk.late', { to: 'ada@example.org', once: '1', values: { who: 'Ada', note: '' }, data: { n: 3 }, ...o }, null, s);
	const events = () => all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE action LIKE 'due_%'`, s);

	it('the moment is an event whether or not an email follows; on later, it still goes, and all of it once', async () => {
		await changeAutoEmail('desk.late', { on: false }, null, s);
		expect(await late()).toMatchObject({ did: 'off', first: true });
		expect(await late()).toMatchObject({ did: 'off', first: false });
		expect(await events()).toEqual([{ action: 'due_desk_late', data: expect.stringContaining('"n":3') }]);
		expect(JSON.stringify(await events())).not.toMatch(/Ada|example\.org/);
		await changeAutoEmail('desk.late', { on: true }, null, s);
		expect(await late()).toMatchObject({ did: 'queued', first: false });
		expect(await late()).toMatchObject({ did: 'before' });
		await sendWaiting(s, later(1));
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ subject: 'Late, Ada', text: 'Hi Ada,\n\nYour booking is late.\n\nHarbor Camera' });
		expect(await events()).toHaveLength(1);
	});

	it('another plugin can take it over, with everything it would have said, and then no email goes', async () => {
		take = true;
		expect(await late()).toMatchObject({ did: 'taken' });
		expect(taken[0]).toMatchObject({ id: 'desk.late', to: ['ada@example.org'], subject: 'Late, Ada', on: true, first: true, secret: false });
		expect(await late()).toMatchObject({ did: 'before' });
		await sendWaiting(s, later(1));
		expect(out).toHaveLength(0);
		expect(await events()).toHaveLength(1);
	});

	it('keeps an administrator’s own words, refuses a placeholder it doesn’t have, and goes back to ours', async () => {
		expect(await changeAutoEmail('desk.late', { subject: 'Now', body: 'Bring it, {{who}}. {{when}}' }, null, s)).toEqual({ ok: false, errors: { body: expect.stringContaining('{{when}} isn’t a placeholder') } });
		expect(await changeAutoEmail('desk.late', { subject: 'Now', body: 'Bring it, {{who}}.' }, null, s)).toEqual({ ok: true });
		await late();
		await sendWaiting(s, later(1));
		expect(out[0]).toMatchObject({ subject: 'Now', text: 'Bring it, Ada.' });
		await changeAutoEmail('desk.late', { reset: true }, null, s);
		expect((await autoEmails(s)).find((x) => x.id === 'desk.late')).toMatchObject({ custom: false, subject: 'Late, {{who}}', event: 'desk.late' });
		expect(await changeAutoEmail('desk.none', { on: false }, null, s)).toBeNull();
	});

	it('two that share a plugin’s setting are turned off one at a time, and that setting still turns off both', async () => {
		const on = async () => (await autoEmails(s)).filter((x) => x.plugin === 'desk').map((x) => x.on);
		expect(await on()).toEqual([true, true, true]);
		await changeAutoEmail('desk.a', { on: false }, null, s);
		expect(await on()).toEqual([true, false, true]);
		await changeAutoEmail('desk.b', { on: false }, null, s);
		expect(await on()).toEqual([true, false, false]);
		await changeAutoEmail('desk.b', { on: true }, null, s);
		expect(await on()).toEqual([true, false, true]);
	});

	it('a bad address is said in the email log once, and no address or email off sends nothing and keeps the event', async () => {
		expect(await late({ to: 'not an address' })).toMatchObject({ did: 'refused' });
		expect(await late({ to: 'not an address' })).toMatchObject({ did: 'before' });
		expect(await log()).toMatchObject([{ status: 'failed' }]);
		expect(await late({ to: '', once: '2' })).toMatchObject({ did: 'no_address', first: true });
		await run(sql`UPDATE settings SET value = 'off' WHERE key = 'email_via'`, s);
		expect(await late({ once: '3' })).toMatchObject({ did: 'email_off', first: true });
		expect(await events()).toHaveLength(3);
	});

	it('words: a paragraph with nothing in it closes up; a value is never read as a placeholder', () => {
		expect(fillIn('A {{x}}\n\n{{y}}\n\nB', { x: '{{y}}', y: '' })).toBe('A {{y}}\n\nB');
		expect(strangers('{{ a }} {{b}} {{b}}', ['a'])).toEqual(['b']);
		expect(wordsProblem('ab', 'x'.repeat(4001), [])).toEqual({ subject: expect.any(String), body: expect.any(String) });
	});
});
