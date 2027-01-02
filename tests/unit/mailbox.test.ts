// Mailboxes on their pages and in the API, against a pretend mail server: what is read, what leaves, and that nobody but
// the owner ever sees any of it until they share it.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { sendEmail } from '../../src/lib/server/email';
import { ownMailConnected, pluginDb, setEnabled, setPluginSource, useService } from '../../src/lib/server/plugins';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { apiRoutes } from '../../src/plugins/mailbox/api';
import { mailbox } from '../../src/plugins/mailbox/index';
import { letGo } from '../../src/plugins/mailbox/store';
import { forget, tick } from '../../src/plugins/mailbox/sync';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';
import { mail, PretendMail, type Account } from '../pretend-mail';

let s: Store, srv: PretendMail, ada: Account, sam: number, jo: number, now: Date;
type Json = Record<string, any>;
const HOUR = 3_600_000;
const settings = () => ({ every: 2, own_servers: `127.0.0.1:${srv.imapPort} plain\n127.0.0.1:${srv.smtpPort} plain` });
const base = (staffId: number | null) => ({ db: pluginDb(s), core: coreFor(staffId, s), settings: settings(), now, zone: 'America/New_York', staffId });
const page = (at: string, form: Record<string, string | string[]> = {}, who = sam): PageContext & { form: FormData } => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) for (const x of [v].flat()) f.append(k, x);
	return { ...base(who), url: new URL(at, 'http://x/p/mailbox/'), staffId: who, staffRole: who === sam ? 'admin' : 'staff', terms: {}, can: () => true, form: f } as never;
};
const load = async (sub: string, at = '', who = sam) => (await mailbox.pages![sub].load!(page(at, {}, who))) as Json;
const press = async (sub: string, action: string, form: Record<string, string | string[]>, at = '', who = sam) => (await mailbox.pages![sub].actions![action](page(at, form, who))) as Json;
const api = async (op: string, i: { id?: number; body?: unknown; q?: string } = {}, who: number | null = sam) => (await apiRoutes.find((r) => r.op === op)!.run({ ...base(who), origin: '' } as never, { id: i.id ?? null, query: new URLSearchParams(i.q ?? ''), body: i.body === undefined ? '' : JSON.stringify(i.body), may: () => true, by: {}, can: () => who === sam })) as { status: number; json: Json };
const connect = (who = sam, form: Record<string, string> = {}) => press('settings', 'connect', { address: 'ada@example.org', password: 'app pass', name: 'Ada', login: '', imap: `127.0.0.1:${srv.imapPort}`, smtp: `127.0.0.1:${srv.smtpPort}`, ...form }, '', who);
const look = async () => { now = new Date(now.getTime() + 5 * 60_000); await tick(base(null) as never); };
const list = async (at = '') => ((await load('', at)).rows as Json[]) ?? [];
const inbox = (raw: string, o: object = {}) => srv.put(ada, 'INBOX', raw, o);
const audits = async (action: string) => all<{ entity: string; entity_id: number; data: string }>(sql`SELECT entity, entity_id, data FROM audit_log WHERE action = ${action} ORDER BY id`, s);

beforeAll(async () => { srv = await new PretendMail().start(); });
afterAll(() => srv.stop());
beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	now = new Date();
	srv.accounts.length = 0; srv.sent.length = 0; srv.asked.length = 0; srv.refuse = false; srv.bounce = '';
	ada = srv.add('ada@example.org', 'app pass', { token: 'tok' });
	inbox(mail({ from: 'Lee Fox <lee@client.example>', to: 'ada@example.org', subject: 'Two cameras for Friday', text: 'Can we have two cameras?\n\nLee', id: 'a1@x', at: new Date(now.getTime() - 50 * HOUR), file: { name: 'shot list.pdf', type: 'application/pdf', body: 'PDFBYTES' } }), { at: new Date(now.getTime() - 50 * HOUR) });
	inbox(mail({ from: 'News <news@list.example>', to: 'ada@example.org', subject: 'Weekly deals', text: 'Buy now', id: 'n1@x', more: 'List-Unsubscribe: <mailto:x@list.example>', at: new Date(now.getTime() - 40 * HOUR) }), { at: new Date(now.getTime() - 40 * HOUR) });
	s = await openStore(await freshWhere('cc-mailbox'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	const staff = async (name: string, role: string) => Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${now.toISOString()})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	await setEnabled('mailbox', true, sam, s);
	await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(settings())} WHERE id = 'mailbox'`, s);
});
afterEach(async () => { await letGo(); forget(); });

describe('connecting', () => {
	it('tries the password both ways first, and says what is wrong where it is wrong', async () => {
		expect(await connect(sam, { password: 'no' })).toMatchObject({ ok: false, errors: { password: expect.stringContaining('refused that password') } });
		expect(await connect(sam, { imap: '10.0.0.8:993' })).toMatchObject({ ok: false, errors: { imap: expect.any(String) } });
		expect(await connect(sam, { address: 'someone@outlook.com', imap: '', smtp: '' })).toMatchObject({ ok: false, errors: { address: expect.any(String) } });
		expect(await get(sql`SELECT count(*) AS n FROM p_mailbox_boxes`, s)).toEqual({ n: 0 });
		const r = await connect();
		expect(r.redirect).toMatch(/^\/p\/mailbox\?box=\d+&connected=1$/);
		// The password is sealed, and nothing that leaves the server holds it.
		const row = await get<{ secret: string }>(sql`SELECT secret FROM p_mailbox_boxes`, s);
		expect(row!.secret).not.toContain('app pass');
		for (const [sub, at] of [['', ''], ['settings', '']]) expect(JSON.stringify(await load(sub, at))).not.toMatch(/app pass(?!word)|secret/);
		expect(await audits('mailbox_connected')).toHaveLength(1);
		expect(JSON.stringify(await audits('mailbox_connected'))).not.toContain('ada@example.org');
	});
	it('with a sign-in: the refresh token is kept like a password', async () => {
		await setEnabled('google', true, sam, s);
		expect(await ownMailConnected({ provider: 'google', address: 'ada@example.org', refresh: 'r-token' }, jo, s)).toBe(true);
		expect(await get(sql`SELECT staff_id, provider, address FROM p_mailbox_boxes`, s)).toEqual({ staff_id: jo, provider: 'google', address: 'ada@example.org' });
		expect((await get<{ secret: string }>(sql`SELECT secret FROM p_mailbox_boxes`, s))!.secret).not.toContain('r-token');
	});
	it('a password that changed stops it, says so, and it goes on once it is connected again', async () => {
		await connect(); await letGo();
		ada.pass = 'new pass'; await look();
		expect(await load('settings')).toMatchObject({ boxes: [{ state: 'stopped', problem: expect.any(String) }] });
		const asked = srv.asked.length; await look();
		expect(srv.asked.length, 'a stopped mailbox isn’t tried again by itself').toBe(asked);
		expect((await connect(sam, { password: 'new pass' })).redirect).toBeTruthy();
		expect(await load('settings')).toMatchObject({ boxes: [{ state: 'on', problem: '' }] });
	});
});

describe('reading', () => {
	beforeEach(async () => { await connect(); });
	it('conversations, the newest first, and one of them whole', async () => {
		const id = Number(/box=(\d+)/.exec((await load('')).redirect ?? 'box=1')![1]);
		inbox(mail({ from: 'Lee Fox <lee@client.example>', to: 'ada@example.org', subject: 'Re: Two cameras for Friday', text: 'And a tripod.\n\nOn Friday Ada wrote:\n> old words', id: 'a2@x', re: ['a1@x'] }));
		await look();
		const rows = await list();
		expect(rows.map((r) => [r.subject, r.count, r.unread])).toEqual([['Two cameras for Friday', 2, true], ['Weekly deals', 1, true]]);
		// The whole of it as a PDF, for the owner of the mailbox and nobody else.
		const paper = async (who = sam) => mailbox.files!['conversation.pdf'].make(page(`conversation.pdf?box=${id}&thread=${rows[0].thread}`, {}, who));
		const sheet = await paper(), said = (await pdfText(sheet.body as Uint8Array)).flat().join(' ').replace(/\s+/g, ' ');
		expect(sheet).toMatchObject({ filename: 'conversation.pdf', type: 'application/pdf' });
		for (const w of ['Two cameras for Friday', 'Lee Fox', 'Can we have two cameras?', 'And a tripod.']) expect(said, w).toContain(w);
		expect(await paper(jo)).toHaveProperty('missing');
		const one = await load('read', `read?box=${id}&thread=${rows[0].thread}`);
		expect(one.mails.map((m: Json) => m.words)).toEqual(['Can we have two cameras?\n\nLee', 'And a tripod.']);
		expect(one.mails[1].before).toContain('old words');
		expect(one.mails[0].files).toEqual([{ part: expect.any(String), name: 'shot list.pdf', size: expect.any(Number) }]);
		// Opening it marks it as read, there and here.
		expect(ada.folders.get('INBOX')!.mails.filter((m) => m.flags.has('\\Seen'))).toHaveLength(2);
		expect((await list()).map((r) => r.unread)).toEqual([false, true]);
		const f = await mailbox.files!.file.make(page(`files/file?mail=${one.mails[0].id}&part=${one.mails[0].files[0].part}`));
		expect([f.filename, f.type, Buffer.from(f.body as Uint8Array).toString()]).toEqual(['shot list.pdf', 'application/pdf', 'PDFBYTES']);
	});
	it('nobody else, administrators included, can open, change or fetch any of it', async () => {
		const [row] = await list(), box = (await get<{ id: number }>(sql`SELECT id FROM p_mailbox_boxes`, s))!.id, m = (await get<{ id: number; folder_id: number }>(sql`SELECT id, folder_id FROM p_mailbox_mail WHERE files > 0`, s))!;
		expect(await load('', `?box=${box}`, jo)).toMatchObject({ none: true });
		expect(await load('read', `read?box=${box}&thread=${row.thread}`, jo)).toHaveProperty('redirect');
		expect(await load('write', `write?reply=${m.id}`, jo)).toHaveProperty('redirect');
		expect((await mailbox.files!.file.make(page(`files/file?mail=${m.id}&part=2`, {}, jo))).missing).toBeTruthy();
		for (const [sub, action, form] of [['', 'do', { do: 'trash', thread: row.thread }], ['', 'check', {}], ['read', 'do', { do: 'trash' }], ['read', 'share', { about: 'booking:1' }], ['write', 'send', { box: String(box), to: 'x@example.com', subject: 'x', body: 'x' }], ['write', 'draft', { box: String(box), body: 'x' }], ['settings', 'save', { id: String(box), name: 'x' }], ['settings', 'disconnect', { id: String(box) }]] as Array<[string, string, Record<string, string>]>) expect(await press(sub, action, form, `?box=${box}&folder=${m.folder_id}&thread=${row.thread}`, jo), `${sub} ${action}`).toMatchObject({ ok: false });
		for (const op of ['getMailConversation', 'changeMailConversation', 'answerMail', 'findMailAbout', 'shareMail']) expect((await api(op, { id: m.id, body: { do: 'star', text: 'x', kind: 'booking', id: 1 } }, jo).catch((e) => ({ status: 404, e }))).status, op).toBe(404);
		expect((await api('getMailConversation', { id: m.id }, null)).json.error.code).toBe('refused');
		expect(srv.sent).toHaveLength(0);
		expect(ada.folders.get('Trash')!.mails).toHaveLength(0);
	});
	it('starring, moving and marking happen at the mail server first', async () => {
		const [, row] = await list(), at = `?folder=${(await get<{ id: number }>(sql`SELECT id FROM p_mailbox_folders WHERE kind = 'inbox'`, s))!.id}`;
		const cameras = (await list()).find((r) => r.subject.startsWith('Two'))!;
		expect(await press('', 'do', { do: 'star', thread: cameras.thread }, at)).toMatchObject({ ok: true, message: 'Starred.' });
		expect([...ada.folders.get('INBOX')!.mails[0].flags]).toContain('\\Flagged');
		const news = (await list()).find((r) => r.subject === 'Weekly deals')!;
		expect(await press('', 'do', { do: 'trash', thread: news.thread }, at)).toMatchObject({ ok: true });
		expect(ada.folders.get('Trash')!.mails).toHaveLength(1);
		expect((await list()).map((r) => r.subject)).toEqual(['Two cameras for Friday']);
		expect(row).toBeTruthy();
		// A server that is away changes nothing here.
		srv.refuse = true; srv.cut(); await letGo();
		expect(await press('', 'do', { do: 'unstar', thread: cameras.thread }, at)).toMatchObject({ ok: false });
		srv.refuse = false;
		expect((await list())[0].star).toBe(true);
	});
	it('mail read or deleted in another program follows on the next look', async () => {
		ada.folders.get('INBOX')!.mails[0].flags.add('\\Seen'); ada.folders.get('INBOX')!.mails.splice(1, 1);
		await look();
		expect((await list()).map((r) => [r.subject, r.unread])).toEqual([['Two cameras for Friday', false]]);
	});
});

describe('writing', () => {
	let box: number;
	beforeEach(async () => { await connect(); box = (await get<{ id: number }>(sql`SELECT id FROM p_mailbox_boxes`, s))!.id; });
	it('an answer goes from their address, in the conversation, once', async () => {
		const m = (await get<{ id: number; thread: string }>(sql`SELECT id, thread FROM p_mailbox_mail WHERE files > 0`, s))!, w = await load('write', `write?reply=${m.id}`);
		expect(w.values).toMatchObject({ to: 'Lee Fox <lee@client.example>', subject: 'Re: Two cameras for Friday', answers: m.id });
		const form = { box: String(box), to: w.values.to, cc: '', bcc: 'boss@example.net', subject: w.values.subject, body: `Yes.${w.values.body}`, answers: String(m.id), draft: '', once: w.once };
		expect((await press('write', 'send', form)).redirect).toContain(`thread=${m.thread}&sent=1`);
		expect(srv.sent).toHaveLength(1);
		expect(srv.sent[0].to).toEqual(['lee@client.example', 'boss@example.net']);
		expect(srv.sent[0].raw).toMatch(/In-Reply-To: <a1@x>/i);
		expect(srv.sent[0].raw).not.toMatch(/boss@example\.net/);
		// Pressed twice, sent once.
		await press('write', 'send', form);
		expect(srv.sent).toHaveLength(1);
		expect(ada.folders.get('Sent Messages')!.mails).toHaveLength(1);
		await look();
		expect((await list()).find((r) => r.thread === m.thread)).toMatchObject({ subject: 'Two cameras for Friday' });
		expect((await load('read', `read?box=${box}&thread=${m.thread}`)).mails).toHaveLength(2);
		const [a] = await audits('mail_sent');
		expect(a.data).not.toMatch(/lee|camera|Yes/);
	});
	it('a wrong address is caught before anything is sent, and what was written stays', async () => {
		const r = await press('write', 'send', { box: String(box), to: 'lee at client', cc: '', bcc: '', subject: 'Hi', body: 'Words', once: 'o' });
		expect(r).toMatchObject({ ok: false, errors: { to: expect.any(String) }, values: { body: 'Words', to: 'lee at client' } });
		srv.bounce = 'nobody@client.example';
		expect(await press('write', 'send', { box: String(box), to: 'nobody@client.example', cc: '', bcc: '', subject: 'Hi', body: 'Words', once: 'p' })).toMatchObject({ ok: false });
		expect(srv.sent).toHaveLength(0);
	});
	it('a line in the subject can’t add a header', async () => {
		await press('write', 'send', { box: String(box), to: 'lee@client.example', cc: '', bcc: '', subject: 'Hi\r\nBcc: evil@example.com', body: 'x', once: 'q' });
		expect(srv.sent[0].to).toEqual(['lee@client.example']);
		expect(srv.sent[0].raw).not.toMatch(/^Bcc:/im);
	});
	it('a draft is kept at the mail service, gone on with, and thrown away', async () => {
		const r = await press('write', 'draft', { box: String(box), to: 'lee@client.example', cc: '', bcc: '', subject: 'Later', body: 'Half', answers: '', draft: '' }), id = Number(/draft=(\d+)/.exec(r.redirect)![1]);
		expect(ada.folders.get('Drafts')!.mails).toHaveLength(1);
		const w = await load('write', `write?draft=${id}`);
		expect(w.values).toMatchObject({ to: 'lee@client.example', subject: 'Later', draft: id });
		expect(w.values.body.trim()).toBe('Half');
		await press('write', 'send', { box: String(box), to: w.values.to, cc: '', bcc: '', subject: 'Later', body: 'Whole', answers: '', draft: String(id), once: 'z' });
		expect(ada.folders.get('Drafts')!.mails).toHaveLength(0);
		expect(srv.sent).toHaveLength(1);
	});
	it('a template fills in who it goes to; a shared one is only its writer’s to change', async () => {
		await press('templates', 'save', { name: 'Thanks', subject: 'Thank you', body: 'Hi {first name},\n\nThanks. {my name}', shared: 'yes' });
		const t = (await load('templates')).templates[0], w = await load('write', `write?box=${box}&to=${encodeURIComponent('Lee Fox <lee@client.example>')}&template=${t.id}`);
		expect(w.values).toMatchObject({ subject: 'Thank you' });
		expect(w.values.body).toContain('Hi Lee,\n\nThanks. Ada');
		expect((await load('templates', '', jo)).templates).toMatchObject([{ name: 'Thanks', mine: false }]);
		expect(await press('templates', 'save', { id: String(t.id), name: 'Mine now', body: 'x' }, '', jo)).toMatchObject({ ok: false });
	});
	it('a paper somebody emails goes from their own address only when they said so', async () => {
		const mail1 = { to: 'lee@client.example', subject: 'Invoice 7', text: 'Attached.', kind: 'invoice' } as never;
		expect((await sendEmail(mail1, s, sam)).ok).toBe(false);
		await press('settings', 'save', { id: String(box), name: 'Ada', signature: '', papers: 'yes' });
		expect((await sendEmail(mail1, s, sam)).ok).toBe(true);
		expect(srv.sent).toHaveLength(1);
		// Somebody else’s press never goes from this mailbox.
		expect((await sendEmail(mail1, s, jo)).ok).toBe(false);
		expect(srv.sent).toHaveLength(1);
	});
});

describe('labels', () => {
	it('go on by themselves, and tell workflows only when asked to', async () => {
		await connect();
		await press('labels', 'save', { name: 'News', tone: 'gold', from: 'news@list.example', here: 'yes' });
		await press('labels', 'save', { name: 'Client', tone: 'teal', from: '@client.example', acts: ['star', 'tell'] });
		expect((await load('labels')).labels).toMatchObject([{ name: 'Client', count: 0, fits: 1 }, { name: 'News', count: 1, fits: 1 }]);
		inbox(mail({ from: 'Kim <kim@client.example>', to: 'ada@example.org', subject: 'New one', text: 'Hello', id: 'k1@x' }));
		inbox(mail({ from: 'News <news@list.example>', to: 'ada@example.org', subject: 'More deals', text: 'Buy', id: 'n2@x' }));
		await look();
		const rows = await list();
		expect(rows.find((r) => r.subject === 'New one')).toMatchObject({ star: true, labels: [{ name: 'Client' }] });
		const told = await audits('mail_labeled');
		expect(told).toHaveLength(1);
		expect(JSON.parse(told[0].data)).toMatchObject({ label: 'Client', from_email: 'kim@client.example', subject: 'New one' });
		expect((await load('labels', '', jo)).labels).toEqual([]);
	});
});

describe('sharing', () => {
	it('copies one conversation to the team, follows it, and takes it back', async () => {
		await connect();
		const { modelId, addItems } = await import('../../src/lib/server/catalog'), { createBooking } = await import('../../src/lib/server/custody');
		const cam = await modelId('Camera', 'Cameras', s); await addItems(cam, 1, [], null, s);
		const lee = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Lee Fox', 'lee@client.example', ${now.toISOString()})`, s)).lastInsertRowid);
		const booking = await createBooking({ borrowerId: lee, pickupAt: new Date(now.getTime() + 24 * HOUR), returnAt: new Date(now.getTime() + 48 * HOUR), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: sam } as never, s) as unknown as number | { id: number }, bid = typeof booking === 'number' ? booking : booking.id;
		const box = (await get<{ id: number }>(sql`SELECT id FROM p_mailbox_boxes`, s))!.id, row = (await list()).find((r) => r.subject.startsWith('Two'))!, at = `read?box=${box}&thread=${row.thread}`;
		const one = await load('read', at);
		expect(one.about.map((a: Json) => a.key)).toContain(`booking:${bid}`);
		expect(await press('read', 'share', { about: `booking:${bid}`, q: '' }, at)).toMatchObject({ ok: true });
		const [h] = (await load('shared', '', jo)).rows;
		expect((await load('shared', `shared?id=${h.id}`, jo)).mails.map((m: Json) => m.words)).toEqual(['Can we have two cameras?\n\nLee']);
		expect(await useService('mailbox', 'conversations', { about: [{ kind: 'booking', id: bid }] }, null, s)).toMatchObject([{ subject: 'Two cameras for Friday' }]);
		expect((await audits('mail_shared'))[0]).toMatchObject({ entity: 'booking', entity_id: bid });
		// What comes later comes along; a key may read it, and nothing else of the mailbox.
		inbox(mail({ from: 'Lee Fox <lee@client.example>', to: 'ada@example.org', subject: 'Re: Two cameras for Friday', text: 'Three please', id: 'a3@x', re: ['a1@x'] }));
		await look();
		expect((await api('getSharedMail', { id: h.id }, null)).json.emails).toHaveLength(2);
		expect((await api('listMailboxes', {}, null)).status).toBe(409);
		expect(await audits('mail_shared_in')).toHaveLength(1);
		expect(await press('read', 'unshare', { id: String(h.id) }, at, jo)).toMatchObject({ ok: false });
		expect(await press('read', 'unshare', { id: String(h.id) }, at)).toMatchObject({ ok: true });
		expect((await api('getSharedMail', { id: h.id }, null)).status).toBe(404);
		expect(await get(sql`SELECT count(*) AS n FROM p_mailbox_shared_mail`, s)).toEqual({ n: 0 });
	});
});

describe('leaving, and the API', () => {
	it('somebody who leaves takes their mailbox with them', async () => {
		await connect(jo);
		expect(await mailbox.hooks!.staffHolds!(base(null) as never, { staffId: jo, name: 'Jo', email: '' })).toMatchObject([{ key: 'boxes', count: 1 }, { key: 'shared', count: 0 }]);
		await mailbox.hooks!.staffLeaves!(base(sam) as never, { staffId: jo, name: 'Jo', email: '', to: null, keys: [] } as never);
		for (const t of ['boxes', 'folders', 'mail']) expect(await get(sql`SELECT count(*) AS n FROM ${sql.table(`p_mailbox_${t}`)}`, s), t).toEqual({ n: 0 });
	});
	it('does what the pages do, for the person who asks', async () => {
		await connect();
		const box = (await api('listMailboxes')).json.mailboxes[0];
		expect(box).toMatchObject({ address: 'ada@example.org', state: 'on' });
		const l = (await api('listMailConversations', { id: box.id, q: 'limit=1' })).json;
		expect(l).toMatchObject({ data: [{ subject: 'Weekly deals', unread: true }], next_after: expect.any(Number) });
		const m = (await api('listMailConversations', { id: box.id, q: `limit=1&after=${l.next_after}` })).json.data[0];
		expect(m).toMatchObject({ subject: 'Two cameras for Friday', files: true });
		expect((await api('getMailConversation', { id: m.id })).json).toMatchObject({ emails: [{ text: 'Can we have two cameras?\n\nLee', files: [{ name: 'shot list.pdf' }] }] });
		expect((await list()).every((r) => r.unread), 'reading it by the API marks nothing').toBe(true);
		expect((await api('changeMailConversation', { id: m.id, body: { do: 'archive' } })).json).toEqual({ changed: 1 });
		expect(ada.folders.get('Archive')!.mails).toHaveLength(1);
		expect((await api('sendMail', { id: box.id, body: { to: 'kim@client.example', subject: 'Hello', text: 'Hi' } })).json).toMatchObject({ to: ['kim@client.example'], copy_kept: true });
		expect((await api('sendMail', { id: box.id, body: { to: 'kim', text: 'Hi' } })).json.error).toMatchObject({ field: 'to' });
		const moved = (await get<{ id: number }>(sql`SELECT m.id FROM p_mailbox_mail m WHERE m.files > 0`, s))!;
		expect((await api('answerMail', { id: moved.id, body: { text: 'Yes' } })).json).toMatchObject({ to: ['lee@client.example'] });
		expect(srv.sent[1].raw).toMatch(/In-Reply-To: <a1@x>/i);
	});
});
