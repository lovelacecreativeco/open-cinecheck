// Where plugins cross (docs/plugin-crossings.md): each crossing does its part with both plugins on, and with the
// partner off the plugin still works and shows nothing of it. Productions × Class rosters and Semesters' partners
// are in production-form.test.ts and semesters.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { rosters } from '../../src/plugins/rosters/index';
import { productions } from '../../src/plugins/productions/index';
import { checkIn, labCheckin } from '../../src/plugins/lab-checkin/index';
import { calendar, mondayOf } from '../../src/plugins/calendar/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, ada: number, ben: number, cls: number, cam: number;
const iso = () => new Date().toISOString();
beforeEach(async () => {
	s = await openStore(await freshWhere('cross'));
	// The test's days are UTC days, so the program's zone is UTC too (a fresh database takes the machine's zone).
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
	setPluginSource(() => PLUGINS);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'admin@example.org', 'x', 'admin', ${iso()})`, s);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.edu', ${iso()})`, s)).lastInsertRowid);
	ben = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ben Ortiz', 'ben@example.edu', ${iso()})`, s)).lastInsertRowid);
	cam = await modelId('Drone', 'Cameras', s);
	await addItems(cam, 2, [], null, s);
	await setEnabled('rosters', true, 1, s);
	cls = Number((await pluginDb(s).run(`INSERT INTO p_rosters_classes (name, instructor, term, created_at) VALUES ('Video 2', 'Admin', 'Fall 2026', ?)`, iso())).lastInsertRowid);
	for (const b of [ada, ben]) await pluginDb(s).run(`INSERT INTO p_rosters_members (class_id, borrower_id, added_at) VALUES (?, ?, ?)`, cls, b, iso());
});
const ctx = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const form = (v: Record<string, string | number>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, String(x)); return f; };
const classPage = async () => JSON.stringify(await rosters.pages![''].load!(ctx({ url: new URL(`http://x/p/rosters?class=${cls}`) })));
const addCert = async (name: string, months: number | null = null) => {
	const id = Number((await pluginDb(s).run(`INSERT INTO p_certifications_certs (name, months, created_at) VALUES (?, ?, ?)`, name, months, iso())).lastInsertRowid);
	const made = (await pluginDb(s).get<{ created_at: string }>(`SELECT created_at FROM models WHERE id = ?`, cam))!.created_at;
	await pluginDb(s).run(`INSERT INTO p_certifications_needs (cert_id, entity, entity_id, made, added_at) VALUES (?, 'model', ?, ?, ?)`, id, cam, made, iso());
	return id;
};

describe('Class rosters × Training and certifications', () => {
	it('off: the class page has no certifications column and no grant form', async () => {
		const page = await classPage();
		expect(page).not.toContain('Certifications');
		expect(page).not.toContain('grantClass');
	});
	it('on: grants one to the whole class, skips who holds it, shows who holds what; until the end of the term with Semesters', async () => {
		await setEnabled('certifications', true, 1, s);
		expect(await classPage()).toContain('add one under Training and certifications first');
		const drone = await addCert('Drone pilot', 12);
		expect(await classPage()).toContain('Grant a certification to the whole class');
		expect(await classPage()).not.toContain('Valid until the end of');
		const r = await rosters.pages![''].actions!.grantClass({ ...ctx(), form: form({ class: cls, cert: drone, on: new Date().toISOString().slice(0, 10) }) });
		expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Drone pilot: granted to 2\. Valid until /) });
		expect(await classPage()).toContain('"Drone pilot"');
		const again = await rosters.pages![''].actions!.grantClass({ ...ctx(), form: form({ class: cls, cert: drone, on: new Date().toISOString().slice(0, 10) }) });
		expect(again).toMatchObject({ ok: true, message: expect.stringContaining('granted to 0; 2 already held it') });
		// With Semesters and a term named as the class's, the grant can run to the end of the term instead.
		await setEnabled('semesters', true, 1, s);
		const t = new Date();
		const d = (n: number) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + n)).toISOString().slice(0, 10);
		await pluginDb(s).run(`INSERT INTO p_semesters_terms (name, first_day, last_day, return_by, created_at) VALUES ('Fall 2026', ?, ?, ?, ?)`, d(-10), d(30), d(30), iso());
		expect(await classPage()).toContain('Valid until the end of Fall 2026');
		const lab = await addCert('Lighting safety');
		const term = await rosters.pages![''].actions!.grantClass({ ...ctx(), form: form({ class: cls, cert: lab, on: d(0), term: 'yes' }) });
		expect(term).toMatchObject({ ok: true, message: expect.stringContaining('granted to 2. Valid until') });
		expect((await pluginDb(s).get<{ expires_on: string }>(`SELECT expires_on FROM p_certifications_grants WHERE cert_id = ? LIMIT 1`, lab))!.expires_on).toBe(d(30));
	});
});

describe('Productions × Training and certifications', () => {
	it('a production warns when its student or crew lacks a certification the linked gear needs; off, nothing', async () => {
		await setEnabled('productions', true, 1, s);
		const made = await productions.pages![''].actions!.create({ ...ctx(), form: form({ title: 'Night Bus', borrower: ada, class: cls }) });
		const pid = Number(String(made.redirect).match(/id=(\d+)/)![1]);
		// Approved as an administrator sends it; its crew is picked from the class afterwards.
		expect(await productions.pages!.view.actions!.crew({ ...ctx(), form: form({ id: pid, [`crew_${ben}`]: 'yes' }) })).toMatchObject({ ok: true, message: 'Crew saved: 1 person.' });
		const t = new Date();
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(t.getTime() + 2 * 86400_000), returnAt: new Date(t.getTime() + 3 * 86400_000), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: null }, s);
		await pluginDb(s).run(`INSERT INTO p_productions_links (production_id, booking_id, linked_at) VALUES (?, ?, ?)`, pid, (b as { id: number }).id, iso());
		const view = async () => JSON.stringify(await productions.pages!.view.load!(ctx({ url: new URL(`http://x/p/productions/view?id=${pid}`) })));
		expect(await view()).not.toContain('certification');
		await setEnabled('certifications', true, 1, s);
		const drone = await addCert('Drone pilot');
		const v = await view();
		expect(v).toContain('2 certifications the gear needs are missing');
		expect(v).toContain('Ada Park doesn’t hold Drone pilot, which Drone needs.');
		expect(v).toContain('Ben Ortiz doesn’t hold Drone pilot, which Drone needs.');
		await pluginDb(s).run(`INSERT INTO p_certifications_grants (cert_id, borrower_id, granted_on, granted_at) VALUES (?, ?, ?, ?)`, drone, ada, iso().slice(0, 10), iso());
		expect(await view()).toContain('Someone on it lacks a certification the gear needs');
	});
});

describe('Holds and strikes × Customer portal', () => {
	it('holdOf says until when and why for a strike hold, nothing for a staff note; null with Holds off', async () => {
		const core = coreFor(1, s);
		expect(await core.use('holds', 'holdOf', { borrowerId: ada })).toBeNull();
		await setEnabled('holds', true, 1, s);
		expect(await core.use('holds', 'holdOf', { borrowerId: ada })).toBeNull();
		await pluginDb(s).run(`INSERT INTO p_holds_holds (borrower_id, until, note, auto, created_at) VALUES (?, NULL, 'Rude at the counter', 0, ?)`, ada, iso());
		expect(await core.use('holds', 'holdOf', { borrowerId: ada })).toEqual({ until: null, why: null });
		await pluginDb(s).run(`INSERT INTO p_holds_holds (borrower_id, until, note, auto, created_at) VALUES (?, ?, '', 1, ?)`, ben, new Date(Date.now() + 5 * 86400_000).toISOString(), iso());
		expect(await core.use('holds', 'holdOf', { borrowerId: ben })).toEqual({ until: expect.stringMatching(/^\w{3}, \w{3} \d+/), why: 'It was placed after late returns or missed pick-ups.' });
		expect(JSON.stringify(await core.use('holds', 'holdOf', { borrowerId: ada }))).not.toContain('Rude');
	});
});

describe('Class rosters × Lab check in and out', () => {
	it('a lab for one class lets in only its students; with Class rosters off, everyone, and the lab page says so', async () => {
		await setEnabled('lab-checkin', true, 1, s);
		const lab = Number((await pluginDb(s).run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Edit lab', ?)`, iso())).lastInsertRowid);
		const cy = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Cy Lee', ${iso()})`, s)).lastInsertRowid);
		const manage = async () => JSON.stringify(await labCheckin.pages!.manage.load!(ctx({ url: new URL(`http://x/p/lab-checkin/manage?lab=${lab}`) })));
		expect(await manage()).toContain('Who can check in');
		expect(await labCheckin.pages!.manage.actions!.setClass({ ...ctx(), form: form({ lab, class: cls }) })).toMatchObject({ ok: true, message: 'Only students in Video 2 can check in now.' });
		expect(await checkIn(ctx(), lab, cy, true)).toMatchObject({ ok: false, message: 'Edit lab is for Video 2, and Cy Lee isn’t in it.', field: 'borrower' });
		expect(await checkIn(ctx(), lab, ada, true)).toMatchObject({ ok: true });
		await setEnabled('rosters', false, 1, s);
		expect(await manage()).toContain('Class rosters is off, so everyone can check in');
		expect(await checkIn(ctx(), lab, cy, true)).toMatchObject({ ok: true });
	});
});

describe('Calendar × Productions and Semesters', () => {
	it('shoot days, term days and breaks show on the week with their plugins on; off, only pick-ups and returns', async () => {
		await setEnabled('calendar', true, 1, s);
		const monday = mondayOf(null, new Date(), 'UTC');
		const dayOf = (n: number) => new Date(Date.parse(monday + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
		const week = async () => JSON.stringify(await calendar.pages![''].load!(ctx({ url: new URL(`http://x/p/calendar?week=${monday}`) })));
		await setEnabled('productions', true, 1, s);
		await pluginDb(s).run(`INSERT INTO p_productions_items (title, borrower_id, starts_on, ends_on, about, status, number, created_at) VALUES ('Night Bus', ?, ?, ?, '', 'approved', 'P-1', ?)`, ada, dayOf(1), dayOf(2), iso());
		await setEnabled('semesters', true, 1, s);
		const t = Number((await pluginDb(s).run(`INSERT INTO p_semesters_terms (name, first_day, last_day, return_by, created_at) VALUES ('Fall 2026', ?, ?, ?, ?)`, dayOf(-40), dayOf(4), dayOf(4), iso())).lastInsertRowid);
		await pluginDb(s).run(`INSERT INTO p_semesters_breaks (term_id, name, first_day, last_day, created_at) VALUES (?, 'Reading day', ?, ?, ?)`, t, dayOf(3), dayOf(3), iso());
		const on = await week();
		expect(on.match(/"Shoot day"/g)?.length).toBe(2);
		expect(on).toContain('Night Bus (P-1)');
		expect(on).toContain('"Reading day"');
		expect(on).toContain('"Everything back by"');
		await setEnabled('productions', false, 1, s);
		await setEnabled('semesters', false, 1, s);
		const off = await week();
		expect(off).not.toContain('Shoot day');
		expect(off).not.toContain('Reading day');
	});
});
