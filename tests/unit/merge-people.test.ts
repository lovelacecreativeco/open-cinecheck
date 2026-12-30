// Two records of one person made one (src/lib/server/merge-people.ts), with every plugin's tables there.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, verifyLedger } from '../../src/lib/server/custody';
import { mergePeople, mergePreview, personLinks } from '../../src/lib/server/merge-people';
import { setStudentId, findByStudentId } from '../../src/lib/server/student-ids';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store;
const now = new Date().toISOString();
const names = PLUGINS.map((p) => ({ id: p.id, name: p.name }));
beforeAll(() => { process.env.SECRET_KEY = 'a-test-key-of-thirty-two-letters'; });
beforeEach(async () => {
	s = await openStore(await freshWhere('merge'));
	setPluginSource(() => PLUGINS);
});
const person = async (name: string, more: Partial<{ email: string; phone: string; notes: string }> = {}) =>
	Number((await run(sql`INSERT INTO borrowers (name, email, phone, notes, created_at) VALUES (${name}, ${more.email ?? ''}, ${more.phone ?? ''}, ${more.notes ?? ''}, ${now})`, s)).lastInsertRowid);
const book = async (who: number, m: number) => {
	const b = await createBooking({ borrowerId: who, pickupAt: new Date(Date.now() + 3600_000), returnAt: new Date(Date.now() + 7200_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
	if (!b.ok) throw new Error('not booked');
	return b.id;
};

describe('merging two people', () => {
	it('moves their bookings and fills only what the kept one is missing', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		await addItems(m, 3, [], null, s);
		const keep = await person('Ada Park', { email: 'ada@example.org', notes: 'Pays by card' });
		const from = await person('A. Park', { email: 'old@example.org', phone: '555 010 0100', notes: 'Left-handed' });
		await book(keep, m);
		await book(from, m);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('custom', 'a', 'borrower', ${keep}, ${now}, 'kept'), ('custom', 'a', 'borrower', ${from}, ${now}, 'lost'), ('custom', 'b', 'borrower', ${from}, ${now}, 'moved')`, s);
		await setStudentId(from, '900123456', null, s);
		expect(await mergePreview(from, names, s)).toEqual([{ what: 'Bookings', n: 1 }]);
		expect(await mergePeople(keep, from, null, names, s)).toEqual({ ok: true, moved: 1 });
		expect(await get(sql`SELECT name, email, phone, notes FROM borrowers WHERE id = ${keep}`, s)).toEqual({ name: 'Ada Park', email: 'ada@example.org', phone: '555 010 0100', notes: 'Pays by card\nLeft-handed' });
		expect(await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${from}`, s)).toBeFalsy();
		expect((await all<{ n: number }>(sql`SELECT count(*) AS n FROM bookings WHERE borrower_id = ${keep}`, s)).map((r) => Number(r.n))).toEqual([2]);
		expect(await all(sql`SELECT field, value FROM record_fields WHERE entity = 'borrower' ORDER BY field`, s)).toEqual([{ field: 'a', value: 'kept' }, { field: 'b', value: 'moved' }]);
		expect((await findByStudentId('900123456', s))?.id).toBe(keep);
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('refuses the same record, and one that is gone', async () => {
		const a = await person('Ada Park');
		expect((await mergePeople(a, a, null, names, s)).ok).toBe(false);
		expect((await mergePeople(a, a + 9, null, names, s)).ok).toBe(false);
		expect(await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${a}`, s)).toBeTruthy();
	});
	it('reaches every plugin table that names a person', async () => {
		for (const p of PLUGINS) await setEnabled(p.id, true, null, s);
		const links = await personLinks(s);
		const seen = links.map((l) => l.tbl);
		for (const t of ['bookings', 'p_rosters_members', 'p_crm_contacts', 'p_holds_holds', 'p_holds_strikes']) expect(seen).toContain(t);
		// Any column that names a person by another name must be a foreign key, or a merge would miss it.
		const st = s;
		const cols = st.dialect === 'postgres'
			? await st.query<{ tbl: string; col: string }>(`SELECT table_name AS tbl, column_name AS col FROM information_schema.columns WHERE table_schema = current_schema() AND column_name LIKE '%borrower%'`)
			: await st.query<{ tbl: string; col: string }>(`SELECT m.name AS tbl, c.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name LIKE '%borrower%'`);
		expect(cols.filter((c) => !links.some((l) => l.tbl === c.tbl && l.col === c.col))).toEqual([]);
	});
	it('one class twice is one membership; two CRM contacts are refused by name and nothing moves', async () => {
		for (const id of ['rosters', 'crm']) await setEnabled(id, true, null, s);
		const keep = await person('Ada Park');
		const from = await person('A. Park');
		await run(sql`INSERT INTO p_rosters_classes (name, created_at) VALUES ('Lighting', ${now}), ('Sound', ${now})`, s);
		for (const [c, w] of [[1, keep], [1, from], [2, from]]) await run(sql`INSERT INTO p_rosters_members (class_id, borrower_id, added_at) VALUES (${c}, ${w}, ${now})`, s);
		await run(sql`INSERT INTO p_crm_contacts (name, borrower_id, created_at, updated_at) VALUES ('Ada', ${keep}, ${now}, ${now}), ('A', ${from}, ${now}, ${now})`, s);
		const no = await mergePeople(keep, from, null, names, s);
		expect(no).toMatchObject({ ok: false });
		expect((no as { message: string }).message).toContain('CRM');
		expect((await all(sql`SELECT * FROM p_rosters_members`, s)).length).toBe(3);
		await run(sql`DELETE FROM p_crm_contacts WHERE borrower_id = ${from}`, s);
		expect((await mergePeople(keep, from, null, names, s)).ok).toBe(true);
		expect(await all(sql`SELECT class_id, borrower_id FROM p_rosters_members ORDER BY class_id`, s)).toEqual([{ class_id: 1, borrower_id: keep }, { class_id: 2, borrower_id: keep }]);
	});
});
