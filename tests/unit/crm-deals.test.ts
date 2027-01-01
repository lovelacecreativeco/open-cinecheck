// Deals: from added to won or lost, what the reports make of them, and what an email becomes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource, useService } from '../../src/lib/server/plugins';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { crm } from '../../src/plugins/crm/index';
import { dealOf, moveDeal, saveDeal, stagesOf } from '../../src/plugins/crm/deals';
import { freshWhere } from '../fresh-db';

let s: Store, sam: number, jo: number, lee: number, fox: number, now: Date;
type Json = Record<string, any>;
const base = (staffId: number | null = sam) => ({ db: pluginDb(s), core: coreFor(staffId, s), settings: {}, now, zone: 'America/New_York', staffId });
const page = (at: string, form: Record<string, string> = {}, who = sam) => { const f = new FormData(); for (const [k, v] of Object.entries(form)) f.set(k, v); return { ...base(who), url: new URL(at, 'http://x/p/crm/'), staffRole: who === sam ? 'admin' : 'staff', terms: {}, form: f, rowsAtATime: 25 } as unknown as PageContext & { form: FormData }; };
const load = async (sub: string, at = '') => (await crm.pages![sub].load!(page(at))) as Json;
const press = async (sub: string, action: string, form: Record<string, string>) => (await crm.pages![sub].actions![action](page('', form))) as Json;
const stage = async (name: string) => (await stagesOf(pluginDb(s))).find((x) => x.name === name)!.id;
const add = async (i: Json) => { const r = await saveDeal(base(), null, i); if (!r.ok) throw new Error(r.message); return r.id; };
const actions = async () => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE entity = 'crm_deal' ORDER BY id`, s)).map((r) => r.action);

beforeEach(async () => {
	now = new Date('2026-06-10T16:00:00Z'); vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-crm-deals')); useStore(s); setPluginSource(() => PLUGINS);
	const at = now.toISOString(), staff = async (name: string, role: string) => Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${at})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	await setEnabled('crm', true, sam, s);
	fox = Number((await run(sql`INSERT INTO p_crm_companies (name, email, created_at, updated_at) VALUES ('Fox Films', 'office@fox.example', ${at}, ${at})`, s)).lastInsertRowid);
	lee = Number((await run(sql`INSERT INTO p_crm_contacts (name, email, company_id, created_at, updated_at) VALUES ('Lee Fox', 'lee@fox.example', ${fox}, ${at}, ${at})`, s)).lastInsertRowid);
	return () => vi.useRealTimers();
});

describe('a deal', () => {
	it('is added with a person, whose company comes along, and starts in the first stage', async () => {
		const r = await press('deal', 'save', { name: 'Spring  commercial', contact: String(lee), company: '', value: '2,500.00', close_on: '2026-06-20', owner: String(jo), booking: '', notes: '' });
		const d = (await dealOf(pluginDb(s), Number(/id=(\d+)/.exec(r.redirect)![1])))!;
		expect(d).toMatchObject({ name: 'Spring commercial', company_id: fox, value_cents: 250_000, stage: 'New', owner: 'Jo', closed_at: null });
		expect(await press('deal', 'save', { name: '', value: 'lots' })).toMatchObject({ ok: false, errors: { value: expect.any(String) }, values: { value: 'lots' } });
		expect(await press('deal', 'save', { name: 'x', booking: '99' })).toMatchObject({ ok: false, errors: { booking: 'No booking has that number.' } });
	});
	it('closes when it is won or lost, once each, and opens again', async () => {
		const id = await add({ name: 'One' });
		await moveDeal(base(), id, await stage('Talking'), 'not kept here');
		expect(await dealOf(pluginDb(s), id)).toMatchObject({ lost_reason: '', closed_at: null });
		await moveDeal(base(), id, await stage('Lost'), 'Too dear');
		expect(await dealOf(pluginDb(s), id)).toMatchObject({ kind: 'lost', lost_reason: 'Too dear', closed_at: now.toISOString() });
		await moveDeal(base(), id, await stage('Lost'), 'Too dear');
		await moveDeal(base(), id, await stage('Won'), '');
		expect(await dealOf(pluginDb(s), id)).toMatchObject({ kind: 'won', lost_reason: '' });
		await moveDeal(base(), id, await stage('New'), '');
		expect(await dealOf(pluginDb(s), id)).toMatchObject({ closed_at: null });
		expect(await actions()).toEqual(['crm_deal_added', 'crm_deal_moved', 'crm_deal_moved', 'crm_deal_lost', 'crm_deal_moved', 'crm_deal_won', 'crm_deal_moved']);
		expect((await load('deal', `deal?id=${id}`)).blocks.find((b: Json) => b.id === 'log').blocks[0].rows).toHaveLength(4);
	});
	it('stands on the board by stage, by who looks after it, and closed ones for 30 days', async () => {
		const a = await add({ name: 'Mine', value_cents: 100_00 }); await add({ name: 'Jo’s', owner_id: jo, value_cents: 50_00, close_on: '2026-06-01' });
		await moveDeal(base(), a, await stage('Won'), '');
		const cols = async (q = '') => Object.fromEntries((await load('deals', `deals?view=board${q}`)).columns.map((c: Json) => [c.name, [c.count, c.value, ...c.deals.map((d: Json) => d.name)]]));
		expect(await cols()).toMatchObject({ New: [1, '$50.00', 'Jo’s'], Won: [1, '$100.00', 'Mine'], Lost: [0, ''] });
		expect(await cols('&who=mine')).toMatchObject({ New: [0, ''], Won: [1, '$100.00', 'Mine'] });
		expect((await load('deals', 'deals?view=board')).columns[0].deals[0].late).toBe(true);
		// The list is an ordinary table, so it is sorted, narrowed and shows the columns chosen like any other.
		const list = await load('deals', 'deals');
		expect(list.columns[0].deals).toEqual([]);
		expect(list.tables[0].rows.map((r: Json) => [r.cells[0].text, r.cells[2].text, r.cells[3].sort, r.cells[4].note])).toEqual([['Jo’s', 'New', 5000, 'Passed'], ['Mine', 'Won', 10000, undefined]]);
		now = new Date('2026-08-01T16:00:00Z');
		expect(await cols()).toMatchObject({ Won: [0, ''] });
	});
	it('goes to somebody else when its owner leaves', async () => {
		const id = await add({ name: 'Jo’s', owner_id: jo });
		expect(await crm.hooks!.staffHolds!(base() as never, { staffId: jo, name: 'Jo', email: '' })).toMatchObject([{ key: 'deals', count: 1, then: 'give' }]);
		expect(await crm.hooks!.staffLeaves!(base() as never, { staffId: jo, name: 'Jo', email: '', to: { id: sam, name: 'Sam' }, keys: ['deals'] } as never)).toEqual(['Sam looks after 1 more deal.']);
		expect(await dealOf(pluginDb(s), id)).toMatchObject({ owner_id: sam });
	});
});

describe('stages', () => {
	it('can be named, moved, added and taken away, but never leave a deal with nowhere to be', async () => {
		await add({ name: 'One' });
		expect(await press('stages', 'drop', { id: String(await stage('New')) })).toMatchObject({ ok: false, message: '1 deal is in it. Move it to another stage first.' });
		expect(await press('stages', 'drop', { id: String(await stage('Won')) })).toMatchObject({ ok: false });
		expect(await press('stages', 'save', { id: String(await stage('Quote sent')), name: 'Quoted', place: '1' })).toHaveProperty('redirect');
		await press('stages', 'save', { name: 'On hold', kind: 'open' });
		expect((await stagesOf(pluginDb(s))).map((x) => x.name)).toEqual(['Quoted', 'New', 'Talking', 'On hold', 'Won', 'Lost']);
		expect(await press('stages', 'save', { name: 'won', kind: 'open' })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
		expect(await press('stages', 'drop', { id: String(await stage('On hold')) })).toHaveProperty('redirect');
	});
});

describe('in the reports', () => {
	it('counts what is open, won and lost, and the share that was won', async () => {
		for (const [n, to, why] of [['a', 'Won', ''], ['b', 'Won', ''], ['c', 'Lost', 'Too dear'], ['d', 'New', '']] as const) { const id = await add({ name: n, value_cents: 100_00, company_id: fox }); await moveDeal(base(), id, await stage(to), why); }
		vi.setSystemTime(now.getTime() + 3_600_000);
		const r = await coreFor(sam, s).reports!(sam), v = async (k: string) => (await r!.report('crm.deals', { from: '2026-06-01', to: '2026-06-30' }))!.figures.find((f) => f.key === `crm.${k}`)!.value;
		expect([await v('deals_open'), await v('deals_value'), await v('deals_won'), await v('deals_won_value'), Math.round((await v('win_rate'))!)]).toEqual([1, 100_00, 2, 200_00, 67]);
		const parts = (await r!.report('crm.deals', { from: '2026-06-01', to: '2026-06-30' }))!.parts;
		expect(parts.find((p) => p.title === 'Why deals were lost')!.rows).toMatchObject([{ label: 'Too dear', value: 1 }]);
	});
});

describe('what is kept about people', () => {
	it('deleting a contact takes the deals with them alone, and email shared about them; one with their company stays', async () => {
		await setEnabled('mailbox', true, sam, s);
		await run(sql`UPDATE p_crm_contacts SET company_id = NULL WHERE id = ${lee}`, s);
		const alone = await add({ name: 'Lee’s wedding', contact_id: lee }), both = await add({ name: 'Series', contact_id: lee, company_id: fox });
		for (const [kind, id] of [['crm_contact', lee], ['crm_deal', alone], ['crm_deal', both]]) await run(sql`INSERT INTO p_mailbox_shared (thread, subject, about_kind, about_id, about_label, last_at, created_at) VALUES ('t', 'Hello', ${kind}, ${id}, 'x', ${now.toISOString()}, ${now.toISOString()})`, s);
		const r = await crm.pages!.contact.actions!.deleteContact(page('', { id: String(lee) })) as Json;
		expect(r.ok ?? !!r.redirect).toBe(true);
		expect(await dealOf(pluginDb(s), alone)).toBeFalsy();
		expect(await dealOf(pluginDb(s), both)).toMatchObject({ name: 'Series', contact_id: null, company_id: fox });
		expect(await all(sql`SELECT about_kind AS k, about_id AS id FROM p_mailbox_shared`, s)).toEqual([{ k: 'crm_deal', id: both }]);
		expect(await get(sql`SELECT count(*) AS n FROM p_crm_deal_log WHERE deal_id = ${alone}`, s)).toEqual({ n: 0 });
	});
	it('the activity record never says what a deal is called or why it was lost', async () => {
		const id = await add({ name: 'Ada’s secret film', contact_id: lee });
		await moveDeal(base(), id, await stage('Lost'), 'She went to a cousin');
		const said = JSON.stringify(await all(sql`SELECT data FROM audit_log WHERE entity = 'crm_deal'`, s));
		expect(said).not.toMatch(/secret|cousin|Lee/);
		expect(await actions()).toContain('crm_deal_lost');
	});
});

describe('an email', () => {
	it('is about the people in it, their company and their open deals', async () => {
		const id = await add({ name: 'Spring', contact_id: lee }), done = await add({ name: 'Old', contact_id: lee }); await moveDeal(base(), done, await stage('Lost'), '');
		const about = async (a: Json) => ((await useService('crm', 'mailAbout', a, sam, s)) as Json[]).map((x) => `${x.kind}:${x.id}`);
		expect(await about({ emails: ['LEE@fox.example'], q: '' })).toEqual([`crm_deal:${id}`, `crm_contact:${lee}`, `crm_company:${fox}`]);
		expect(await about({ emails: [], q: 'fox' })).toEqual([`crm_contact:${lee}`, `crm_company:${fox}`]);
		expect(await about({ emails: ['nobody@x.example'], q: '' })).toEqual([]);
	});
	it('becomes a contact or a deal, and somebody who is known already is not added twice', async () => {
		const kim = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Kim Ito', 'kim@ito.example', ${now.toISOString()})`, s)).lastInsertRowid);
		const make = async (a: Json) => (await useService('crm', 'mailMake', a, sam, s)) as Json;
		const c = await make({ key: 'contact', name: 'Kim Ito', email: 'kim@ito.example', subject: 'Hi' });
		expect(await get(sql`SELECT name, borrower_id FROM p_crm_contacts WHERE id = ${c.about.id}`, s)).toEqual({ name: 'Kim Ito', borrower_id: kim });
		const d = await make({ key: 'deal', name: 'Kim', email: 'Kim@ito.example', subject: 'Re: Fwd: Two cameras' });
		expect(await dealOf(pluginDb(s), d.about.id)).toMatchObject({ name: 'Two cameras', contact_id: c.about.id, owner_id: sam });
		expect(await get(sql`SELECT count(*) AS n FROM p_crm_contacts`, s)).toEqual({ n: 2 });
		expect(await make({ key: 'contact', name: '', email: '', subject: '' })).toMatchObject({ ok: false });
	});
});
