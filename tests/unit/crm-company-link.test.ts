// A customer's company is one thing: the Company box on their page is the CRM's company, both ways. Only staff link
// someone: a web order or an import that says "from Bright Lane Films" gets neither its prices nor its records.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { afterGroup, borrowerNotices, groupField, pluginDb, setEnabled, setPluginSource, useService } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setSetting } from '../../src/lib/server/settings';
import { crm, companyScope } from '../../src/plugins/crm/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const at = '2026-01-01T00:00:00.000Z';
const person = async (name: string, group = '') => Number((await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES (${name}, '', ${group}, ${at})`, s)).lastInsertRowid);
const groupOf = async (id: number) => (await get<{ g: string }>(sql`SELECT group_name AS g FROM borrowers WHERE id = ${id}`, s))!.g;
const companyName = async (id: number) => (await companyScope(pluginDb(s), id)).company?.name ?? null;
const page = (f: Record<string, string> = {}, path = '/p/crm'): PageContext & { form: FormData } => {
	const form = new FormData();
	for (const [k, v] of Object.entries(f)) form.set(k, v);
	return { db: pluginDb(s), core: coreFor(1, s), now: new Date(), staffId: 1, staffRole: 'admin', settings: {}, zone: 'UTC', url: new URL(`http://x${path}`), terms: { borrower: 'Customer', borrowers: 'Customers', booking: 'Rental', bookings: 'Rentals' }, form };
};
const terms = (borrower: string, plural: string) => setSetting('terms', JSON.stringify({ borrower, borrowers: plural }), s);

beforeEach(async () => {
	s = await openStore(await freshWhere('crm-link'));
	setPluginSource(() => [crm]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${at})`, s);
	await setEnabled('crm', true, 1, s);
	await terms('Customer', 'Customers');
});

describe('a customer’s company', () => {
	it('typed on their page: added to the CRM once, found again in any case, moved and cleared', async () => {
		const dana = await person('Dana Reyes', 'Bright Lane Films'), lee = await person('Lee Fox', 'bright lane films');
		await afterGroup({ borrowerIds: [dana], group: 'Bright Lane Films' }, 1, s);
		await afterGroup({ borrowerIds: [lee], group: 'bright lane films' }, 1, s);
		expect(await all(sql`SELECT name FROM p_crm_companies`, s)).toEqual([{ name: 'Bright Lane Films' }]);
		expect(await companyName(dana)).toBe('Bright Lane Films');
		expect(await groupOf(lee)).toBe('Bright Lane Films');
		// Only the name is copied to the contact.
		expect(await all(sql`SELECT name, email, phone FROM p_crm_contacts WHERE borrower_id = ${dana}`, s)).toEqual([{ name: 'Dana Reyes', email: '', phone: '' }]);
		await afterGroup({ borrowerIds: [dana], group: 'Tide Films' }, 1, s);
		expect(await companyName(dana)).toBe('Tide Films');
		await afterGroup({ borrowerIds: [dana], group: '' }, 1, s);
		expect(await companyName(dana)).toBeNull();
		expect(await all(sql`SELECT id FROM p_crm_contacts WHERE borrower_id = ${dana}`, s)).toHaveLength(1);
		expect((await groupField(s))!).toMatchObject({ label: 'Company', names: ['Bright Lane Films', 'Tide Films'] });
	});

	it('a name that differs only in punctuation or accents is the same company; a new one says so on their page', async () => {
		const a = await person('Dana Reyes'), b = await person('Lee Fox'), c = await person('Ada Park');
		await afterGroup({ borrowerIds: [a], group: 'Café & Harbor Films' }, 1, s);
		const said = async (id: number) => (await borrowerNotices({ borrowerId: id }, s)).map((n) => n.title);
		expect(await said(a)).toEqual(['New company in the CRM: Café & Harbor Films']);
		await afterGroup({ borrowerIds: [b], group: 'cafe and harbor-films' }, 1, s);
		expect(await groupOf(b)).toBe('Café & Harbor Films');
		expect(await said(b)).toEqual(['In the CRM: Lee Fox at Café & Harbor Films']);
		// Another word is another company, and it is said.
		await afterGroup({ borrowerIds: [c], group: 'Cafe Harbr Films' }, 1, s);
		expect(await said(c)).toEqual(['New company in the CRM: Cafe Harbr Films']);
		expect(await all(sql`SELECT id FROM p_crm_companies`, s)).toHaveLength(2);
	});

	it('changed in the CRM: their page says the same', async () => {
		const dana = await person('Dana Reyes', 'Bright Lane Films');
		await afterGroup({ borrowerIds: [dana], group: 'Bright Lane Films' }, 1, s);
		const co = (await get<{ id: number }>(sql`SELECT id FROM p_crm_companies`, s))!.id;
		expect(await crm.pages!.company.actions!.saveCompany(page({ id: String(co), name: 'Bright Lane Pictures' }))).toMatchObject({ redirect: expect.any(String) });
		expect(await groupOf(dana)).toBe('Bright Lane Pictures');
		expect(await crm.pages!.company.actions!.deleteCompany(page({ id: String(co) }))).toMatchObject({ redirect: expect.any(String) });
		expect(await groupOf(dana)).toBe('');
	});

	it('a web order or an import links nobody; staff do, and see who is waiting', async () => {
		await afterGroup({ borrowerIds: [await person('Dana Reyes', 'Bright Lane Films')], group: 'Bright Lane Films' }, 1, s);
		const web = await coreFor(null, s).findOrCreateBorrower({ name: 'Some Stranger', email: 'x@example.org', group: 'Bright Lane Films' });
		if (!web.ok) throw new Error('no');
		const other = await person('Kim Ito', 'New Harbor');
		expect(await companyName(web.id)).toBeNull();
		expect(await useService('crm', 'companyScope', { borrowerId: web.id }, null, s)).toMatchObject({ company: null, borrowerIds: [web.id] });
		expect((await borrowerNotices({ borrowerId: web.id }, s))[0]).toMatchObject({ title: 'Not linked to Bright Lane Films yet', action: { href: `/admin/p/crm/link?borrower=${web.id}` } });
		const form = (await crm.pages!.link.load!(page({}, `/p/crm/link?borrower=${other}`))) as { blocks: Array<{ type: string; fields?: Array<{ name: string; value: boolean }> }> };
		expect(form.blocks.find((b) => b.type === 'form')!.fields!.map((f) => [f.name, f.value])).toEqual([[`b_${web.id}`, false], [`b_${other}`, true]]);
		expect(await crm.pages!.link.actions!.link(page({}))).toMatchObject({ ok: false });
		expect(await crm.pages!.link.actions!.link(page({ [`b_${other}`]: 'yes' }))).toMatchObject({ redirect: '/p/crm/link?saved=1' });
		expect(await companyName(other)).toBe('New Harbor');
		expect(await companyName(web.id)).toBeNull();
	});

	it('a box changed while the CRM was off waits for staff, and never keeps the old company’s prices unseen', async () => {
		const dana = await person('Dana Reyes', 'Bright Lane Films');
		await afterGroup({ borrowerIds: [dana], group: 'Bright Lane Films' }, 1, s);
		await setEnabled('crm', false, 1, s);
		await run(sql`UPDATE borrowers SET group_name = 'New Harbor' WHERE id = ${dana}`, s);
		await setEnabled('crm', true, 1, s);
		expect(await companyName(dana)).toBe('Bright Lane Films');
		expect((await borrowerNotices({ borrowerId: dana }, s))[0]).toMatchObject({ title: 'Not linked to New Harbor yet' });
		expect(await crm.pages!.link.actions!.link(page({ [`b_${dana}`]: 'yes' }))).toMatchObject({ redirect: '/p/crm/link?saved=1' });
		expect(await companyName(dana)).toBe('New Harbor');
	});

	it('a class stays a class: nothing happens where people aren’t customers', async () => {
		await terms('Student', 'Students');
		const ada = await person('Ada Park', 'Video 1');
		await afterGroup({ borrowerIds: [ada], group: 'Video 1' }, 1, s);
		expect(await groupField(s)).toBeNull();
		expect(await all(sql`SELECT id FROM p_crm_companies`, s)).toEqual([]);
		expect(await borrowerNotices({ borrowerId: ada }, s)).toEqual([]);
	});
});
