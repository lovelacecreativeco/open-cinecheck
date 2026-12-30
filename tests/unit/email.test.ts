// Email: secrets are stored encrypted and never readable without SECRET_KEY; SMTP really sends (to a local SMTP
// catcher); Postmark and EmailIt send the request their APIs expect (to local stand-ins); nothing is sent while
// email is off, and nothing calls out.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer as tcp, type Server as TcpServer } from 'node:net';
import { createServer as http, type Server as HttpServer } from 'node:http';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { seal, unseal, secretsProblem } from '../../src/lib/server/secrets';
import { emailConfig, emailWays, saveEmailSettings, sendEmail } from '../../src/lib/server/email';
import { saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { postmark } from '../../src/plugins/postmark/index';
import { emailit } from '../../src/plugins/emailit/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

// A tiny SMTP server: says yes to everything and keeps each message.
const got: Array<{ from: string; to: string[]; data: string; auth: string }> = [];
let smtp: TcpServer;
let smtpPort = 0;
// A stand-in for the email APIs.
const calls: Array<{ path: string; headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }> = [];
let api: HttpServer;
let apiStatus = 200;

beforeAll(async () => {
	smtp = tcp((c) => {
		let mode: 'cmd' | 'data' = 'cmd';
		let msg = { from: '', to: [] as string[], data: '', auth: '' };
		let buf = '';
		c.write('220 test ESMTP\r\n');
		c.on('data', (d) => {
			buf += d.toString('utf8');
			let i;
			while ((i = buf.indexOf('\r\n')) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 2);
				if (mode === 'data') {
					if (line === '.') {
						got.push(msg);
						msg = { from: '', to: [], data: '', auth: msg.auth };
						mode = 'cmd';
						c.write('250 2.0.0 queued as T1\r\n');
					} else msg.data += line.replace(/^\.\./, '.') + '\n';
					continue;
				}
				const up = line.toUpperCase();
				if (up.startsWith('EHLO')) c.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
				else if (up.startsWith('AUTH PLAIN')) {
					msg.auth = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString('utf8');
					c.write('235 ok\r\n');
				} else if (up.startsWith('MAIL FROM')) {
					msg.from = line.slice(10);
					c.write('250 ok\r\n');
				} else if (up.startsWith('RCPT TO')) {
					msg.to.push(line.slice(8));
					c.write('250 ok\r\n');
				} else if (up === 'DATA') {
					mode = 'data';
					c.write('354 go\r\n');
				} else if (up === 'QUIT') {
					c.write('221 bye\r\n');
					c.end();
				} else c.write('250 ok\r\n');
			}
		});
		c.on('error', () => undefined);
	});
	await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', () => ok()));
	smtpPort = (smtp.address() as { port: number }).port;
	api = http((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			calls.push({ path: req.url ?? '', headers: req.headers, body: JSON.parse(b || '{}') });
			res.writeHead(apiStatus, { 'content-type': 'application/json' });
			res.end(JSON.stringify(apiStatus === 200 ? { MessageID: 'pm-1', id: 'ei-1' } : { ErrorCode: 10, Message: 'bad token' }));
		});
	});
	await new Promise<void>((ok) => api.listen(0, '127.0.0.1', () => ok()));
	const port = (api.address() as { port: number }).port;
	process.env.POSTMARK_API_URL = `http://127.0.0.1:${port}`;
	process.env.EMAILIT_API_URL = `http://127.0.0.1:${port}`;
});
afterAll(() => {
	smtp.close();
	api.close();
});

const savedEnv = { ...process.env };
beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	delete process.env.SMTP_HOST;
	s = await openStore(await freshWhere('cc-email'));
	useStore(s);
	setPluginSource(() => [postmark, emailit]);
	got.length = 0;
	calls.length = 0;
	apiStatus = 200;
	await run(sql`INSERT INTO settings (key, value) VALUES ('name', 'Test Media Center')`, s);
});
afterEach(() => {
	for (const k of ['SECRET_KEY', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_SECURITY', 'EMAIL_FROM']) {
		if (k in savedEnv) process.env[k] = savedEnv[k];
		else delete process.env[k];
	}
	useStore(null);
});

describe('secrets', () => {
	it('are unreadable without the key, and a tampered or re-keyed one reads as unset', () => {
		const v = seal('hunter2');
		expect(v).not.toContain('hunter2');
		expect(unseal(v)).toBe('hunter2');
		// Tamper with the first character of the sealed text: every bit of it counts (the last characters can be padding
		// bits only, so changing them sometimes changed nothing).
		const at = v.lastIndexOf('.') + 1;
		expect(unseal(v.slice(0, at) + (v[at] === 'A' ? 'B' : 'A') + v.slice(at + 1))).toBeNull();
		process.env.SECRET_KEY = 'another-key-0123456789abc';
		expect(unseal(v)).toBeNull();
		delete process.env.SECRET_KEY;
		expect(secretsProblem()).toMatch(/Set SECRET_KEY/);
		expect(() => seal('x')).toThrow();
	});
});

describe('email', () => {
	it('sends nothing while email is off, and says so', async () => {
		expect((await emailConfig(s)).via).toBe('off');
		const r = await sendEmail({ to: 'a@example.org', subject: 'x', text: 'y', kind: 'test' }, s);
		expect(r).toEqual({ ok: false, error: expect.stringMatching(/Email is off/) });
		expect(got).toHaveLength(0);
		expect(calls).toHaveLength(0);
	});

	it('SMTP set in Settings sends a real message, the password stored encrypted and never in a page', async () => {
		const saved = await saveEmailSettings(form({ via: 'smtp', from: 'Media Center <gear@example.org>', smtp_host: '127.0.0.1', smtp_port: String(smtpPort), smtp_security: 'none', smtp_user: 'gear', smtp_pass: 'p4ss-w0rd' }), s);
		expect(saved).toEqual({ ok: true });
		const stored = (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'smtp_pass'`, s))!.value;
		expect(stored).not.toContain('p4ss');
		expect(JSON.stringify(await emailConfig(s))).not.toContain('p4ss');
		const r = await sendEmail({ to: 'avery@example.org', subject: 'Your booking', text: 'Pick up at 10.\n\nSee https://example.org/x', kind: 'test' }, s);
		expect(r.ok).toBe(true);
		expect(got).toHaveLength(1);
		expect(got[0].to[0]).toContain('avery@example.org');
		expect(got[0].auth).toContain('p4ss-w0rd');
		expect(got[0].data).toMatch(/Subject: Your booking/);
		expect(got[0].data).toMatch(/multipart\/alternative/);
		// Saving again with the password box empty keeps it.
		await saveEmailSettings(form({ via: 'smtp', from: 'gear@example.org', smtp_host: '127.0.0.1', smtp_port: String(smtpPort), smtp_security: 'none', smtp_user: 'gear' }), s);
		expect((await emailConfig(s)).smtp.hasPass).toBe(true);
		const log = await all<{ status: string; to_email: string }>(sql`SELECT status, to_email FROM email_log`, s);
		expect(log).toEqual([{ status: 'sent', to_email: 'avery@example.org' }]);
	});

	it('SMTP from the environment wins and is read-only; a wrong server says why in words', async () => {
		process.env.SMTP_HOST = '127.0.0.1';
		process.env.SMTP_PORT = '1';
		process.env.SMTP_SECURITY = 'none';
		process.env.EMAIL_FROM = 'gear@example.org';
		const c = await emailConfig(s);
		expect(c).toMatchObject({ via: 'smtp', fromEnv: true, from: 'gear@example.org' });
		const r = await sendEmail({ to: 'a@example.org', subject: 'x', text: 'y', kind: 'test' }, s);
		expect(r).toEqual({ ok: false, waiting: true, error: 'Nothing answered at that SMTP server and port. It is waiting, and is sent by itself once it can be.' });
		// A test is tried once and never waits.
		expect(await sendEmail({ to: 'a@example.org', subject: 'x', text: 'y', kind: 'test', once: true }, s)).toMatchObject({ ok: false, error: 'Nothing answered at that SMTP server and port.' });
	});

	it('a password can’t be saved without SECRET_KEY, and the form says how', async () => {
		delete process.env.SECRET_KEY;
		const r = await saveEmailSettings(form({ via: 'smtp', from: 'gear@example.org', smtp_host: 'smtp.example.org', smtp_port: '587', smtp_pass: 'x' }), s);
		expect(r).toEqual({ ok: false, errors: { smtp_pass: expect.stringMatching(/Set SECRET_KEY/) } });
	});

	it('Postmark and EmailIt send what their APIs expect, with the key from encrypted settings', async () => {
		await setEnabled('postmark', true, null, s);
		expect((await emailWays(s)).find((w) => w.value === 'plugin:postmark')?.problem).toMatch(/Add your Postmark server token/);
		expect(await saveSettings('postmark', form({ token: 'pm-token-123', stream: 'outbound' }), null, s)).toMatchObject({ ok: true });
		const raw = (await get<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'postmark'`, s))!.settings;
		expect(raw).not.toContain('pm-token-123');
		await saveEmailSettings(form({ via: 'plugin:postmark', from: 'gear@example.org' }), s);
		expect(await sendEmail({ to: 'a@example.org', subject: 'Hello', text: 'Body', kind: 'test' }, s)).toEqual({ ok: true, id: 'pm-1' });
		expect(calls[0]).toMatchObject({ path: '/email', headers: { 'x-postmark-server-token': 'pm-token-123' }, body: { From: 'gear@example.org', To: 'a@example.org', Subject: 'Hello', TextBody: 'Body', MessageStream: 'outbound' } });
		apiStatus = 401;
		expect(await sendEmail({ to: 'a@example.org', subject: 'Hello', text: 'Body', kind: 'test' }, s)).toMatchObject({ ok: false, waiting: true, error: expect.stringMatching(/^Postmark refused the server token\./) });
		apiStatus = 200;

		await setEnabled('emailit', true, null, s);
		await saveSettings('emailit', form({ key: 'ei-key-9' }), null, s);
		await saveEmailSettings(form({ via: 'plugin:emailit', from: 'gear@example.org' }), s);
		expect(await sendEmail({ to: 'b@example.org', subject: 'Hi', text: 'Body', kind: 'test' }, s)).toEqual({ ok: true, id: 'ei-1' });
		expect(calls.at(-1)).toMatchObject({ path: '/v1/emails', headers: { authorization: 'Bearer ei-key-9' }, body: { from: 'gear@example.org', to: 'b@example.org', subject: 'Hi' } });
		// Uninstalled: the choice says so instead of sending.
		await setEnabled('emailit', false, null, s);
		expect(await sendEmail({ to: 'b@example.org', subject: 'Hi', text: 'Body', kind: 'test' }, s)).toMatchObject({ ok: false, waiting: true, error: expect.stringMatching(/isn’t installed any more/) });
	});

	it('an attachment (an invoice PDF) goes with the message through SMTP and Postmark; too many or too big is refused', async () => {
		const pdf = new Uint8Array(Buffer.from('%PDF-1.7 test invoice'));
		await saveEmailSettings(form({ via: 'smtp', from: 'gear@example.org', smtp_host: '127.0.0.1', smtp_port: String(smtpPort), smtp_security: 'none' }), s);
		expect((await sendEmail({ to: 'a@example.org', subject: 'Invoice', text: 'Attached.', kind: 'invoice', attachments: [{ filename: 'INV 2026/0001.pdf', type: 'application/pdf', content: pdf }] }, s)).ok).toBe(true);
		expect(got[0].data).toMatch(/multipart\/mixed/);
		expect(got[0].data).toMatch(/filename="?INV-2026-0001\.pdf/);
		expect(got[0].data).toContain(Buffer.from(pdf).toString('base64'));
		const many = Array.from({ length: 4 }, () => ({ filename: 'x.pdf', type: 'application/pdf' as const, content: pdf }));
		expect(await sendEmail({ to: 'a@example.org', subject: 'x', text: 'y', kind: 'test', attachments: many }, s)).toEqual({ ok: false, error: expect.stringMatching(/at most 3 files/) });
		const big = [{ filename: 'big.pdf', type: 'application/pdf' as const, content: new Uint8Array(5 * 1024 * 1024 + 1) }];
		expect(await sendEmail({ to: 'a@example.org', subject: 'x', text: 'y', kind: 'test', attachments: big }, s)).toEqual({ ok: false, error: expect.stringMatching(/5 MB/) });

		await setEnabled('postmark', true, null, s);
		await saveSettings('postmark', form({ token: 'pm-token-123', stream: 'outbound' }), null, s);
		await saveEmailSettings(form({ via: 'plugin:postmark', from: 'gear@example.org' }), s);
		expect(await sendEmail({ to: 'a@example.org', subject: 'Invoice', text: 'Attached.', kind: 'invoice', attachments: [{ filename: 'INV-2026-0001.pdf', type: 'application/pdf', content: pdf }] }, s)).toMatchObject({ ok: true });
		expect(calls.at(-1)?.body.Attachments).toEqual([{ Name: 'INV-2026-0001.pdf', Content: Buffer.from(pdf).toString('base64'), ContentType: 'application/pdf' }]);
	});
});
