// Training and certifications: grant, expiry by months, revoke (kept), the refusal at checkout (and at booking with
// the setting), a kit refused through a part, and nothing refused with the plugin off.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut, transferBooking } from '../../src/lib/server/custody';
import { bulkFields, fieldViews, setField } from '../../src/lib/server/record-fields';
import { bookingNotices, borrowerNotices, pluginDb, recordParts, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addMonths, certifications, grantCounts } from '../../src/plugins/certifications/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const today = () => new Date().toISOString().slice(0, 10);

function form(v: Record<string, string | number>) {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, String(x));
	return f;
}
const ctx = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/p/certifications'), settings: { at_booking: false }, staffId: 1, staffRole: 'admin', terms: { borrower: 'Student', booking: 'Booking' }, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const act = (page: string, name: string, values: Record<string, string | number>, extra: Partial<PageContext> = {}) =>
	certifications.pages![page].actions![name]({ ...ctx(extra), form: form(values) }) as Promise<{ ok: boolean; message: string; errors?: Record<string, string> }>;

/** The tick on a model's or kit model's own page. */
const need = async (kind: 'model' | 'kit_model', id: number, cert: number, on = 'yes') => expect(await setField(kind, id, `f_certifications__needs_${cert}`, on, 'admin', 1, s)).toEqual({ ok: true });
const admin = { id: 1, role: 'admin', perms: [], all: true } as never;
const partOn = async (kind: 'borrower' | 'kit_model' | 'model', id: number) => (await recordParts(admin, { kind, id }, s)).find((x) => x.plugin === 'certifications');

beforeEach(async () => {
	s = await openStore(await freshWhere('certs'));
	setPluginSource(() => [certifications]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Rivera', 'sam@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	// The program's day is UTC here, as the pages' context says.
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
	await setEnabled('certifications', true, null, s);
});

async function defineDrone(months: number | '' = 12) {
	expect((await act('', 'add', { name: 'Drone pilot', months })).ok).toBe(true);
	return (await get<{ id: number }>(sql`SELECT id FROM p_certifications_certs WHERE name = 'Drone pilot'`, s))!.id;
}
async function person(name = 'Ada Park') {
	return Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid);
}
const codeOf = async (table: 'items' | 'kits', id: number) => (await get<{ code: string }>(table === 'items' ? sql`SELECT code FROM items WHERE id = ${id}` : sql`SELECT code FROM kits WHERE id = ${id}`, s))!.code;

describe('dates', () => {
	it('months later, kept inside the month; a grant counts until its last day, never once revoked', () => {
		expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
		expect(addMonths('2026-11-15', 12)).toBe('2027-11-15');
		expect(addMonths('2026-12-10', 3)).toBe('2027-03-10');
		const g = { granted_on: '2026-01-01', expires_on: '2026-06-30', revoked_at: null };
		expect(grantCounts(g, '2025-12-31')).toBe(false);
		expect(grantCounts(g, '2026-06-30')).toBe(true);
		expect(grantCounts(g, '2026-07-01')).toBe(false);
		expect(grantCounts({ ...g, expires_on: null }, '2099-01-01')).toBe(true);
		expect(grantCounts({ ...g, revoked_at: '2026-02-01T00:00:00Z' }, '2026-03-01')).toBe(false);
	});
});

describe('certifications', () => {
	it('define, need, grant, checkout refused then allowed; expiry; revoke kept on record', async () => {
		const drone = await defineDrone(12);
		expect((await act('', 'add', { name: 'drone PILOT', months: '' })).message).toMatch(/already a certification/);
		expect((await act('', 'add', { name: 'X', months: 500 })).errors?.months).toMatch(/1 to 120/);
		const m = await modelId('DJI Mavic', 'Drones', s);
		const [item] = await addItems(m, 1, [], null, s);
		await need('model', m, drone);
		expect(await all(sql`SELECT entity_id FROM audit_log WHERE action = 'certification_needed'`, s)).toEqual([{ entity_id: drone }]);
		const ada = await person();
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		const code = await codeOf('items', item);

		// Not held: refused in words naming the person, the gear and the certification, with a link to grant it.
		const no = await scanOut(b.id, code, null, new Date(), s);
		expect(no).toMatchObject({ ok: false, message: expect.stringContaining('Ada Park doesn’t hold Drone pilot, which DJI Mavic needs, so it can’t go out.') });
		expect((no as { action?: { href: string } }).action?.href).toBe(`/admin/p/certifications/borrower?borrower=${ada}&cert=${drone}#grant`);
		expect((await bookingNotices({ bookingId: b.id, borrowerId: ada, status: 'reserved' }, s))[0]).toMatchObject({ tone: 'warn', title: 'Needs Drone pilot' });

		// A grant in the future or one that would already have expired is refused.
		expect((await act('borrower', 'grant', { borrower: ada, cert: drone, on: '2999-01-01' })).errors?.on).toMatch(/hasn’t come yet/);
		expect((await act('borrower', 'grant', { borrower: ada, cert: drone, on: '2001-01-01' })).errors?.on).toMatch(/already have expired/);

		// Expired: a grant 12 months long that ended yesterday (written as if granted then).
		const ended = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
		await pluginDb(s).run(`INSERT INTO p_certifications_grants (cert_id, borrower_id, granted_on, expires_on, granted_by, granted_at) VALUES (?, ?, '2000-01-01', ?, 1, ?)`, drone, ada, ended, new Date().toISOString());
		expect(await scanOut(b.id, code, null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/Ada Park’s Drone pilot certification expired on .*, and DJI Mavic needs it, so it can’t go out\./) });
		expect((await borrowerNotices({ borrowerId: ada }, s)).map((n) => n.title)).toContain('Drone pilot expired');

		// Granted today: it goes out, and the borrower's page says until when.
		const g = await act('borrower', 'grant', { borrower: ada, cert: drone, on: today(), note: 'Passed the flight test' });
		expect(g.message).toBe(`Granted Drone pilot, until ${new Date(addMonths(today(), 12) + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}.`);
		const row = await get<{ granted_by: number; note: string; expires_on: string }>(sql`SELECT granted_by, note, expires_on FROM p_certifications_grants WHERE note <> '' `, s);
		expect(row).toEqual({ granted_by: 1, note: 'Passed the flight test', expires_on: addMonths(today(), 12) });
		// Nothing is wrong, so nothing at the top: their page's own part says what they hold.
		expect(await borrowerNotices({ borrowerId: ada }, s)).toEqual([]);
		const holds = (await partOn('borrower', ada))!;
		expect(holds).toMatchObject({ title: 'Certifications', page: 'borrower' });
		const table = holds.blocks[0] as unknown as { rows: Array<{ cells: Array<{ text: string } | string>; actions: Array<{ label: string }> }> };
		expect(table.rows).toHaveLength(1);
		expect(table.rows[0].cells[2]).toMatchObject({ text: expect.stringMatching(/^Until /), tone: 'ok' });
		expect(table.rows[0].actions.map((a) => a.label)).toEqual(['Renew', 'Revoke']);
		expect(holds.blocks.map((b) => (b as { title?: string }).title).filter(Boolean)).toEqual(['Renewed or revoked', 'Grant a certification']);
		expect(await bookingNotices({ bookingId: b.id, borrowerId: ada, status: 'reserved' }, s)).toEqual([]);
		expect((await scanOut(b.id, code, null, new Date(), s)).ok).toBe(true);

		// Revoked: every grant of it is marked, none deleted; a second booking can't take it out.
		const there = { url: new URL(`http://x/p/certifications/borrower?borrower=${ada}`) };
		expect(await certifications.pages!.borrower.load!(ctx(there))).toEqual({ redirect: `/borrowers/${ada}#part-certifications-h` });
		// Somebody who may not see people still has the plugin's own page of one.
		expect(await certifications.pages!.borrower.load!(ctx({ ...there, can: () => false }))).toMatchObject({ title: 'Ada Park: certifications' });
		const id = (await get<{ id: number }>(sql`SELECT max(id) AS id FROM p_certifications_grants`, s))!.id;
		expect((await act('borrower', 'revoke', { id, borrower: ada })).message).toMatch(/Revoked/);
		const rows = await all<{ revoked_at: string | null; revoked_by: number | null }>(sql`SELECT revoked_at, revoked_by FROM p_certifications_grants ORDER BY id`, s);
		expect(rows).toHaveLength(2);
		expect(rows.every((r) => r.revoked_at !== null && r.revoked_by === 1)).toBe(true);
		const [item2] = await addItems(m, 1, [], null, s);
		const b2 = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b2.ok) throw new Error('no booking');
		expect((await scanOut(b2.id, await codeOf('items', item2), null, new Date(), s)).ok).toBe(false);
		expect(await all(sql`SELECT 1 FROM audit_log WHERE action IN ('certification_granted', 'certification_revoked')`, s)).toHaveLength(2);
	});

	it('gear that is out is not handed to someone without the certification it needs', async () => {
		const drone = await defineDrone(12);
		const m = await modelId('DJI Mavic', 'Drones', s);
		const [item] = await addItems(m, 1, [], null, s);
		await need('model', m, drone);
		const ada = await person();
		const ben = await person('Ben Ortiz');
		await act('borrower', 'grant', { borrower: ada, cert: drone, on: today() });
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		expect((await scanOut(b.id, await codeOf('items', item), null, new Date(), s)).ok).toBe(true);
		const no = await transferBooking(b.id, ben, 1, s);
		expect(no).toMatchObject({ ok: false, message: expect.stringContaining('Ben Ortiz doesn’t hold Drone pilot, which DJI Mavic needs, so it can’t be handed to them.') });
		expect((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${b.id}`, s))!.borrower_id).toBe(ada);
		await act('borrower', 'grant', { borrower: ben, cert: drone, on: today() });
		expect((await transferBooking(b.id, ben, 1, s)).ok).toBe(true);
	});

	it('a certification with no expiry stays good; the list shows holders and what expires in 30 days', async () => {
		const safety = (await act('', 'add', { name: 'Lighting safety', months: '' }), (await get<{ id: number }>(sql`SELECT id FROM p_certifications_certs`, s))!.id);
		const drone = await defineDrone(1);
		const ada = await person();
		const ben = await person('Ben Ortiz');
		expect((await act('borrower', 'grant', { borrower: ada, cert: safety, on: '2001-01-01' })).message).toBe('Granted Lighting safety, with no expiry.');
		expect((await act('borrower', 'grant', { borrower: ben, cert: drone, on: today() })).ok).toBe(true);
		// Ben's runs out in 10 days (written as if granted a while ago).
		await run(sql`UPDATE p_certifications_grants SET expires_on = ${new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10)} WHERE borrower_id = ${ben}`, s);
		const page = (await certifications.pages![''].load!(ctx())) as { blocks: Array<{ type: string; caption?: string; rows?: Array<{ cells: unknown[] }> }> };
		const tables: Record<string, Array<{ cells: unknown[] }>> = Object.fromEntries(page.blocks.filter((b) => b.type === 'table').map((b) => [b.caption, b.rows!]));
		expect(tables['Certifications'].map((r) => r.cells[2])).toEqual(['1 person', '1 person']);
		expect(tables['Expiring in the next 30 days'].map((r) => (r.cells[0] as { text: string }).text)).toEqual(['Ben Ortiz']);
		// Staff (not administrators) don't get the Add form.
		const staffPage = (await certifications.pages![''].load!(ctx({ staffRole: 'staff' }))) as { blocks: Array<{ type: string; id?: string }> };
		expect(staffPage.blocks.some((b) => b.id === 'add')).toBe(false);
	});

	it('a kit is refused through a part that needs it, at checkout and (with the setting) at booking', async () => {
		const drone = await defineDrone('');
		const km = await kitModelId('Drone kit', s);
		const kit = await kitByName('Drone kit A', s);
		await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${kit}`, s);
		const mavic = await modelId('DJI Mavic', 'Drones', s);
		const bag = await modelId('Drone bag', 'Bags', s);
		await addItems(mavic, 1, [], kit, s);
		await addItems(bag, 1, [], kit, s);
		await need('model', mavic, drone);
		const ada = await person();
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		const notes = await bookingNotices({ bookingId: b.id, borrowerId: ada, status: 'reserved' }, s);
		expect(notes[0].text).toContain('Ada Park doesn’t hold Drone pilot, which Drone kit (its DJI Mavic) needs');
		const kitCode = await codeOf('kits', kit);
		expect(await scanOut(b.id, kitCode, null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringContaining('Ada Park doesn’t hold Drone pilot, which Drone kit A (its DJI Mavic) needs') });
		expect(await all(sql`SELECT 1 FROM assignments`, s)).toEqual([]);

		// With "Refuse the booking too", a booking of the kit is refused before it is made.
		const f = new FormData(); f.set('at_booking', 'yes');
		await saveSettings('certifications', f, null, s);
		await expect(createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(24), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/Ada Park doesn’t hold Drone pilot, which Drone kit \(its DJI Mavic\) needs\. Grant it under Certifications first, or leave that gear off this booking\./);
		// Granted: the kit goes out whole.
		await act('borrower', 'grant', { borrower: ada, cert: drone, on: today() });
		expect((await scanOut(b.id, kitCode, null, new Date(), s)).ok).toBe(true);
	});

	it('a kit model that needs a certification itself refuses every part', async () => {
		const drone = await defineDrone('');
		const km = await kitModelId('Steadicam kit', s);
		const kit = await kitByName('Steadicam kit A', s);
		await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${kit}`, s);
		await addItems(await modelId('Vest', 'Support', s), 1, [], kit, s);
		await need('kit_model', km, drone);
		const ada = await person();
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		expect(await scanOut(b.id, await codeOf('kits', kit), null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringContaining('which Steadicam kit A needs') });
	});

	it('each certification is a tick on models and kit models, in their bulk edit too, and a kit model says what its parts need', async () => {
		const drone = await defineDrone('');
		const km = await kitModelId('Drone kit', s), kit = await kitByName('Drone kit A', s), mavic = await modelId('DJI Mavic', 'Drones', s);
		await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${kit}`, s);
		await addItems(mavic, 1, [], kit, s);
		expect((await bulkFields('model', 'admin', s)).map((f) => f.label)).toContain('Needs: Drone pilot');
		expect(await setField('model', mavic, `f_certifications__needs_${drone}`, 'yes', 'staff', 1, s)).toMatchObject({ ok: false });
		expect(await partOn('kit_model', km)).toBeUndefined();
		await need('model', mavic, drone);
		expect((await partOn('kit_model', km))!.blocks).toMatchObject([{ type: 'facts', items: [{ label: 'Drone pilot', value: 'DJI Mavic' }] }]);
		const cert = JSON.stringify(await certifications.pages!.cert.load!(ctx({ url: new URL(`http://x/p/certifications/cert?id=${drone}`) })));
		expect(cert).toContain(`/models/${mavic}`);
		await need('model', mavic, drone, 'no');
		expect(await all(sql`SELECT 1 FROM p_certifications_needs`, s)).toEqual([]);
	});

	it('the gear that needed one before it was a tick on the record still needs it after the update', async () => {
		const s2 = await openStore(await freshWhere('certs-old')), old = { ...certifications, migrations: certifications.migrations.slice(0, 1) }, now = new Date().toISOString();
		setPluginSource(() => [old]);
		await setEnabled('certifications', true, null, s2);
		const m = await modelId('DJI Mavic', 'Drones', s2), km = await kitModelId('Drone kit', s2), db = pluginDb(s2);
		await run(sql`INSERT INTO p_certifications_certs (name, created_at) VALUES ('Lights', ${now}), ('Drone pilot', ${now})`, s2);
		for (const [cert, entity, id, table] of [[2, 'model', m, 'models'], [2, 'kit_model', km, 'kit_models']] as const)
			await db.run(`INSERT INTO p_certifications_needs (cert_id, entity, entity_id, made, added_at) SELECT ?, ?, id, created_at, ? FROM ${table} WHERE id = ?`, cert, entity, now, id);
		// One left from a model that is gone doesn't pass to anything.
		await db.run(`INSERT INTO p_certifications_needs (cert_id, entity, entity_id, made, added_at) VALUES (1, 'model', ?, 'long ago', ?)`, m, now);
		setPluginSource(() => [certifications]);
		await setEnabled('certifications', true, null, s2);
		expect(await db.all('SELECT cert_id, entity, entity_id FROM p_certifications_needs ORDER BY entity')).toEqual([{ cert_id: 2, entity: 'kit_model', entity_id: km }, { cert_id: 2, entity: 'model', entity_id: m }]);
		const ticked = (await fieldViews('model', m, 'admin', s2)).filter((f) => f.value);
		expect(ticked.map((f) => f.label)).toEqual(['Needs: Drone pilot']);
		useStore(s);
	});

	it('with the plugin off nothing is refused, and its records stay', async () => {
		const drone = await defineDrone(12);
		const m = await modelId('DJI Mavic', 'Drones', s);
		const [item] = await addItems(m, 1, [], null, s);
		await need('model', m, drone);
		const ada = await person();
		const f = new FormData(); f.set('at_booking', 'yes');
		await saveSettings('certifications', f, null, s);
		expect(await certifications.beforeUninstall!({ db: pluginDb(s), settings: {} })).toMatch(/go out to anyone/);
		await setEnabled('certifications', false, null, s);
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		expect(await borrowerNotices({ borrowerId: ada }, s)).toEqual([]);
		expect((await scanOut(b.id, await codeOf('items', item), null, new Date(), s)).ok).toBe(true);
		expect(await all(sql`SELECT 1 FROM p_certifications_needs`, s)).toHaveLength(1);
	});
});
