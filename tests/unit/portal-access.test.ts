// Who may use the customer portal, and what a deal has led to.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { setSetting } from '../../src/lib/server/settings';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { crm } from '../../src/plugins/crm/index';
import { askForLink, portal } from '../../src/plugins/portal/index';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, ada: number;
const now = new Date();
const form = (o: Json) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const page = (at = '', o: Json = {}) =>
	({
		db: pluginDb(s), core: coreFor(sam, s), settings: {}, now, zone: 'UTC', staffId: sam, terms: {}, url: new URL(at, 'http://x/p/'),
		staffRole: 'admin', can: () => true, form: form(o)
	}) as unknown as PageContext & { form: FormData };
const op = async (o: string, a: Json) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };
const kinds = async () => (await all<{ kind: string }>(sql`SELECT kind FROM email_log ORDER BY id`, s)).map((x) => x.kind);
const links = async () => Number((await all<{ n: number }>(sql`SELECT count(*) AS n FROM p_portal_links`, s))[0].n);
const ask = async () => {
	await askForLink({ db: pluginDb(s), core: coreFor(null, s), now, program: 'Gear', network: '10.0.0.1', form: form({ email: 'ada@example.net' }) });
	await new Promise((r) => setTimeout(r, 150));
};

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789'; process.env.ORIGIN = 'https://gear.example';
	s = await openStore(await freshWhere('cc-access')); useStore(s); setPluginSource(() => PLUGINS);
	for (const [k, v] of [['email_via', 'smtp'], ['smtp_host', '127.0.0.1'], ['email_from', 'gear@example.net']]) await setSetting(k, v, s);
	sam = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('sam@example.net', 'x', 'Sam', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.net', ${now.toISOString()})`, s)).lastInsertRowid);
	for (const p of ['portal', 'crm', 'pricing']) await setEnabled(p, true, sam, s);
});

describe('the portal', () => {
	it('invites once an hour, by an email with no key in it', async () => {
		await op('inviteToPortal', { id: ada }); await op('inviteToPortal', { id: ada });
		expect(await kinds()).toEqual(['portal_invite']);
		expect(await links()).toBe(0);
	});
	it('shuts somebody out: signed out, old links dead, no new ones, the same answer to whoever asks', async () => {
		await ask(); expect(await links()).toBe(1);
		await run(
			sql`INSERT INTO p_portal_sessions (token_hash, borrower_id, created_at, last_used_at, expires_at) VALUES ('h', ${ada}, ${now.toISOString()}, ${now.toISOString()}, '2099-01-01T00:00:00Z')`,
			s
		);
		expect(await op('shutOutOfPortal', { id: ada })).toMatchObject({ may_sign_in: false });
		expect(await all(sql`SELECT 1 AS x FROM p_portal_sessions WHERE revoked_at IS NULL`, s)).toHaveLength(0);
		expect(await all(sql`SELECT 1 AS x FROM p_portal_links WHERE used_at IS NULL`, s)).toHaveLength(0);
		await ask(); expect(await links()).toBe(1);
		await expect(op('inviteToPortal', { id: ada })).rejects.toThrow(/Let them in/);
		expect(JSON.stringify(await portal.pages![''].load!(page(`?borrower=${ada}`)))).toContain('Shut out since');
		expect(await op('letIntoPortal', { id: ada })).toMatchObject({ may_sign_in: true });
		await ask(); expect(await links()).toBe(2);
	});
});

describe('a deal', () => {
	it('keeps what came of it, once each, and says so on the record’s page', async () => {
		const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString(), q = Number((await op('createQuote', { borrower_id: ada, pickup_at: at(200), return_at: at(248), valid_until: at(150).slice(0, 10) })).id);
		const d = await op('addDeal', { name: 'Autumn film' }), about = async () => crm.hooks!.aboutLinks!(await hookContext(s, {}, sam), { kind: 'quote', id: q });
		expect(await about()).toMatchObject([{ label: 'Put it on a deal' }]);
		expect(JSON.stringify(await crm.pages!.put.load!(page(`?kind=quote&id=${q}`)))).toContain('Autumn film');
		await crm.pages!.put.actions!.put(page('', { kind: 'quote', record: q, deal: d.id })); await op('linkDeal', { id: d.id, kind: 'quote', record_id: q });
		await expect(op('linkDeal', { id: d.id, kind: 'quote', record_id: q + 90 })).rejects.toThrow(/isn’t here/);
		const l = (await op('listDealLinks', { kind: 'quote', record_id: q })).data;
		expect(l).toMatchObject([{ deal_id: d.id, record_id: q }]);
		expect(await about()).toMatchObject([{ label: 'Deal: Autumn film' }]);
		expect(JSON.stringify(await crm.pages!.deal.load!(page(`?id=${d.id}`)))).toContain(`Quote #${q}`);
		await expect(op('linkDeal', { id: d.id, kind: 'project', record_id: 1 })).rejects.toThrow(/no page of that kind/);
		await op('unlinkDeal', { id: l[0].id });
		expect((await all<{ action: string }>(
			sql`SELECT action FROM audit_log WHERE action LIKE 'crm_deal_%link%' ORDER BY id`, s
		)).map((a) => a.action)).toEqual(['crm_deal_linked', 'crm_deal_unlinked']);
	});
});
