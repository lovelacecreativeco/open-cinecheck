// An email that comes back: only word from the service itself is believed, the right email is marked, once, and the
// person's record, the bell and the API say so.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { comesBack, emailCameBack, emailLog } from '../../src/lib/server/email-queue';
import { hookContext, setPluginSource } from '../../src/lib/server/plugins';
import { postmark } from '../../src/plugins/postmark/index';
import { emailit, fromEmailIt } from '../../src/plugins/emailit/index';
import { fromAudit } from '../../src/plugins/notify/rules';
import { freshWhere } from '../fresh-db';

const NOW = new Date('2026-12-10T17:00:00Z'), SECRET = 'a-long-made-up-password';
let s: Store, ada = 0;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-back')); useStore(s); setPluginSource(() => [postmark, emailit]);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'Ada@example.org', ${NOW.toISOString()})`, s)).lastInsertRowid);
});
afterEach(() => setPluginSource(() => []));

const sent = async (o: { via?: string; to?: string; subject?: string; id?: string; at?: string; status?: string } = {}) =>
	Number((await run(sql`INSERT INTO email_log (at, kind, to_email, subject, via, status, provider_id)
		VALUES (${o.at ?? '2026-12-10T16:00:00.000Z'}, 'reminder', ${o.to ?? 'ada@example.org'}, ${o.subject ?? 'Due back today'}, ${o.via ?? 'plugin:postmark'}, ${o.status ?? 'sent'}, ${o.id ?? 'pm-1'})`, s)).lastInsertRowid);
const row = (id: number) => get<{ came_back: string; error: string; status: string }>(sql`SELECT came_back, error, status FROM email_log WHERE id = ${id}`, s);
const said = () => all<{ entity: string; entity_id: number; data: string }>(sql`SELECT entity, entity_id, data FROM audit_log WHERE action LIKE 'email_came_back%' ORDER BY id`, s);

async function post(p: typeof postmark, key: string, body: unknown, headers: Record<string, string>, settings: Record<string, string> = { bounce_secret: SECRET }) {
	const base = await hookContext(s, settings, null);
	return p.incoming![key]({ ...base, now: NOW, url: new URL('https://desk.example/in/x'), rest: '', program: 'Desk', method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers } as never);
}
const basic = (pw: string) => ({ authorization: `Basic ${Buffer.from(`postmark:${pw}`).toString('base64')}` });
const bounce = (o: object = {}) => ({ RecordType: 'Bounce', Type: 'HardBounce', MessageID: 'pm-1', Email: 'ada@example.org', Subject: 'Due back today', Description: 'No such\nmailbox.', ...o });

describe('Postmark says one came back', () => {
	it('is believed only with the password, and marks that email once', async () => {
		const id = await sent();
		expect((await post(postmark, 'bounces', bounce(), {})).status).toBe(401);
		expect((await post(postmark, 'bounces', bounce(), basic('another-long-password'))).status).toBe(401);
		// No password set: nobody gets in, an empty one least of all.
		expect((await post(postmark, 'bounces', bounce(), basic(''), {})).status).toBe(401);
		expect((await row(id))!.came_back).toBe('');
		expect((await post(postmark, 'bounces', bounce(), basic(SECRET))).status).toBe(200);
		expect((await post(postmark, 'bounces', bounce(), basic(SECRET))).status).toBe(200);
		expect(await row(id)).toEqual({ came_back: 'bounced', error: 'No such mailbox.', status: 'sent' });
		expect(await said()).toEqual([{ entity: 'borrower', entity_id: ada, data: JSON.stringify({ email: id }) }]);
		expect((await emailLog({}, s))[0]).toMatchObject({ came_back: 'bounced', can_send_again: false });
	});
	it('leaves out answers from a holiday and tries that go on; spam after a bounce is news', async () => {
		const id = await sent();
		for (const Type of ['AutoResponder', 'Transient', 'Subscribe', 'SoftBounce']) await post(postmark, 'bounces', bounce({ Type }), basic(SECRET));
		expect((await row(id))!.came_back).toBe('');
		await post(postmark, 'bounces', bounce({ Type: 'Transient', Inactive: true }), basic(SECRET));
		expect((await row(id))!.came_back).toBe('bounced');
		await post(postmark, 'bounces', bounce({ RecordType: 'SpamComplaint', Type: 'SpamComplaint' }), basic(SECRET));
		await post(postmark, 'bounces', bounce(), basic(SECRET));
		expect((await row(id))!.came_back).toBe('spam');
		expect(await said()).toHaveLength(2);
		expect((await post(postmark, 'bounces', 'not json', basic(SECRET))).status).toBe(400);
		expect((await post(postmark, 'bounces', 'null', basic(SECRET))).status).toBe(200);
	});
});

describe('EmailIt says one came back', () => {
	const signed = (body: string, at = Math.floor(NOW.getTime() / 1000), secret = SECRET) =>
		({ 'x-emailit-timestamp': String(at), 'x-emailit-signature': createHmac('sha256', secret).update(`${at}.${body}`).digest('hex') });
	it('is believed only when signed, just now, over the body as it came', () => {
		const body = '[]';
		expect(fromEmailIt(signed(body), body, SECRET, NOW)).toBe(true);
		expect(fromEmailIt(signed(body), '[{}]', SECRET, NOW)).toBe(false);
		expect(fromEmailIt(signed(body, undefined, 'another-long-password'), body, SECRET, NOW)).toBe(false);
		expect(fromEmailIt(signed(body, NOW.getTime() / 1000 - 301), body, SECRET, NOW)).toBe(false);
		expect(fromEmailIt(signed(body, undefined, ''), body, '', NOW)).toBe(false);
		expect(fromEmailIt({}, body, SECRET, NOW)).toBe(false);
	});
	it('finds it by its number, or by address and subject; a list of several is read whole', async () => {
		const a = await sent({ via: 'plugin:emailit', id: 'em_1' }), b = await sent({ via: 'plugin:emailit', id: 'old-7', to: 'ben@example.org', subject: 'Receipt', at: new Date().toISOString() });
		const body = JSON.stringify([
			{ type: 'email.delivered', object: { id: 'em_1', to: 'ada@example.org' } },
			{ type: 'email.bounced', object: { id: 'em_1', to: 'ADA@example.org', subject: 'x' } },
			{ type: 'email.complained', data: { object: { id: 'em_9', to: 'ben@example.org', subject: 'Receipt' } } }, null
		]);
		expect((await post(emailit, 'events', body, signed(body))).status).toBe(200);
		expect((await post(emailit, 'events', body, signed(`${body} `))).status).toBe(401);
		expect([(await row(a))!.came_back, (await row(b))!.came_back]).toEqual(['bounced', 'spam']);
		// Nobody on file has Ben's address: the line is about the email.
		expect((await said()).map((x) => x.entity)).toEqual(['borrower', 'email']);
	});
});

describe('which email it was', () => {
	it('is never another address’s, another service’s, one that didn’t go, or one long ago', async () => {
		const id = await sent();
		expect(await emailCameBack({ via: 'postmark', to: 'eve@example.org', id: 'pm-1' }, NOW, s)).toBe(false);
		expect(await emailCameBack({ via: 'emailit', to: 'ada@example.org', id: 'pm-1' }, NOW, s)).toBe(false);
		expect(await emailCameBack({ via: 'postmark', to: '', id: 'pm-1' }, NOW, s)).toBe(false);
		expect(await emailCameBack({ via: 'postmark', to: 'ada@example.org', subject: 'Due back today' }, new Date('2026-12-20T00:00:00Z'), s)).toBe(false);
		await sent({ status: 'failed', id: 'pm-2' });
		expect(await emailCameBack({ via: 'postmark', to: 'ada@example.org', id: 'pm-2' }, NOW, s)).toBe(false);
		expect((await row(id))!.came_back).toBe('');
	});
	it('stands on the person’s page until an email to them stays, or their address changes', async () => {
		await sent();
		expect(await comesBack('ada@example.org', s)).toBeNull();
		await emailCameBack({ via: 'postmark', to: 'ada@example.org', id: 'pm-1', why: 'Full.' }, NOW, s);
		expect(await comesBack('Ada@example.org', s)).toEqual({ at: '2026-12-10T16:00:00.000Z', spam: false, why: 'Full.' });
		expect(await comesBack('new@example.org', s)).toBeNull();
		expect(await comesBack('', s)).toBeNull();
		await sent({ id: 'pm-3' });
		expect(await comesBack('ada@example.org', s)).toBeNull();
	});
	it('is a line under the bell, to the person’s page', () => {
		const r = { id: 1, at: NOW.toISOString(), staff_id: null, action: 'email_came_back', entity: 'borrower', entity_id: 4, data: '{"email":9,"booking":37}' };
		expect(fromAudit(r)).toEqual({ kind: 'email_back', title: 'An email came back on booking #37: check the address', href: '/borrowers/4', actor: null });
		expect(fromAudit({ ...r, data: '{"spam":true}' })!.title).toBe('Somebody marked an email as spam');
	});
});
