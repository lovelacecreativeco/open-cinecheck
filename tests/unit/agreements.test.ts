import { describe, expect, it, beforeEach } from 'vitest';
import { coreFor } from '../../src/lib/server/plugin-core';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, deleteRecord, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { createBooking, transferBooking, scanIn, scanOut, scanOutAdding, handOverHeld, heldScans, heldWaits, setLine, cancelBooking } from '../../src/lib/server/custody';
import { bookingNotices, borrowerNotices, pluginDb, setEnabled, setPluginSource, saveSettings } from '../../src/lib/server/plugins';
import { maintenance } from '../../src/plugins/maintenance/index';
import { checkoutAgreement, stateOf, recordPdf } from '../../src/plugins/checkout-agreement/index';
import { fingerprint, readSignoff } from '../../src/plugins/signoff-kit';
import { pdfText } from '../helpers/pdf-text';
import { quickCheckout, returnChoices, startQuick, unitsOut } from '../../src/plugins/quick-checkout/index';
import { userAgreement } from '../../src/plugins/user-agreement/index';
import { periodOf } from '../../src/plugins/user-agreement/period';
import { readSignature, sectionsOf, textProblem, cleanDrawing, sameName } from '../../src/lib/signing';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
// The smallest real PNG: 1 x 1, transparent.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

beforeEach(async () => {
	s = await openStore(await freshWhere('cc'));
	setPluginSource(() => [maintenance, checkoutAgreement, userAgreement, quickCheckout]);
});

function form(v: Record<string, string>) {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
}
const ctx = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: { renews: '08-01' }, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });

async function setup() {
	const m = await modelId('Camcorder', 'Cameras', s);
	const items = await addItems(m, 3, [], null, s);
	const who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
	const b = await createBooking({ borrowerId: who, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
	if (!b.ok) throw new Error('booking failed');
	const codes: string[] = [];
	for (const i of items) codes.push((await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))!.code);
	return { m, codes, who, bookingId: b.id };
}

async function signCheckout(bookingId: number, over: Record<string, string> = {}) {
	const load = await checkoutAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/p/checkout-agreement/sign?booking=${bookingId}`) })) as { print: string; text: { version: number }; sections: unknown[] };
	const f: Record<string, string> = { booking: String(bookingId), print: load.print, version: String(load.text.version), name: 'Ada Park', drawing: PNG, ...over };
	load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
	return await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(f) });
}

describe('signing helpers', () => {
	it('splits sections and checks the text', async () => {
		expect(sectionsOf('## A\none\n## B\ntwo\nthree')).toEqual([{ heading: 'A', body: 'one' }, { heading: 'B', body: 'two\nthree' }]);
		expect(textProblem('no heading at all')).toMatch(/heading line/);
		expect(textProblem('## Fine\nbody')).toBeNull();
	});
	it('reads a signature: every tick, a name that matches, a real PNG or no_draw', async () => {
		const ok = readSignature(form({ agree_0: 'yes', agree_1: 'yes', name: ' ada  park ', drawing: PNG }), 2, 'Ada Park');
		expect(ok.ok).toBe(true);
		const bad = readSignature(form({ agree_0: 'yes', name: 'Bob', drawing: 'data:image/png;base64,AAAA' }), 2, 'Ada Park');
		expect(bad.ok).toBe(false);
		if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['agree_1', 'drawing', 'name']);
		expect(readSignature(form({ agree_0: 'yes', name: 'Ada Park', no_draw: 'yes' }), 1, 'Ada Park').ok).toBe(true);
		expect(cleanDrawing('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
		expect(sameName('José Núñez', 'jose nunez')).toBe(true);
	});
	it('works out the period from the renewal day in the program zone', async () => {
		expect(periodOf(new Date('2026-07-31T12:00:00Z'), 'UTC', '08-01').key).toBe('2025-08-01');
		expect(periodOf(new Date('2026-08-01T12:00:00Z'), 'UTC', '08-01')).toEqual({ key: '2026-08-01', from: '2026-08-01', to: '2027-07-31' });
		// 03:00 UTC on Aug 1 is still July 31 in Los Angeles.
		expect(periodOf(new Date('2026-08-01T03:00:00Z'), 'America/Los_Angeles', '08-01').key).toBe('2025-08-01');
		expect(periodOf(new Date(), 'UTC', '').key).toBe('always');
		expect(periodOf(new Date('2027-03-01T12:00:00Z'), 'UTC', '02-29').key).toBe('2027-03-01');
	});
});

describe('checkout agreement', () => {
	it('a quick checkout refuses the scan past its limit even while scans wait for a signature', async () => {
		const { m, codes, who } = await setup();
		for (const i of await addItems(m, 2, [], null, s)) codes.push((await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))!.code);
		await setEnabled('quick-checkout', true, null, s);
		await setEnabled('checkout-agreement', true, null, s);
		const settings = { maxItems: 2, maxDays: 1, returnHour: 23 };
		const q = await startQuick(ctx({ settings, now: new Date(), staffId: null as unknown as number, core: coreFor(null, s) }), who, returnChoices(new Date(), 'UTC', settings).at(-1)!.value, '');
		if (!q.ok) throw new Error('quick failed');
		const r1 = await scanOutAdding(q.id, codes[0], null, new Date(), s);
		const r2 = await scanOutAdding(q.id, codes[1], null, new Date(), s);
		expect([r1.ok === false && r1.held, r2.ok === false && r2.held]).toEqual([true, true]);
		const r3 = await scanOutAdding(q.id, codes[2], null, new Date(), s);
		expect(r3.ok).toBe(false);
		expect(r3.ok === false && r3.held).toBeFalsy();
		expect(r3.message).toMatch(/at most 2 items, and 0 are out and 2 are waiting to go out/);
		expect((await heldScans(q.id, s)).map((h) => h.code)).toEqual([codes[0], codes[1]]);
		expect(await signCheckout(q.id)).toMatchObject({ ok: true });
		expect(await handOverHeld(q.id, null, new Date(), s)).toEqual({ out: 2, waiting: 0, refused: [] });
		expect(await unitsOut(pluginDb(s), q.id)).toBe(2);
	});
	it('uninstalling it lets go of the scans it held, so a plugin that is off never holds checkout', async () => {
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		const r = await scanOut(bookingId, codes[0], null, new Date(), s);
		expect(r.ok === false && r.held).toBe(true);
		expect((await heldScans(bookingId, s)).length).toBe(1);
		await setEnabled('checkout-agreement', false, null, s);
		expect(await heldScans(bookingId, s)).toEqual([]);
		expect(await scanOut(bookingId, codes[1], null, new Date(), s)).toMatchObject({ ok: true });
	});
	it('holds a scan until they sign, then hands it over; nothing goes out unsigned', async () => {
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		const r = await scanOut(bookingId, codes[0], null, new Date(), s);
		expect(r.ok).toBe(false);
		expect(r.ok === false && r.held).toBe(true);
		expect(r.message).toMatch(/hasn’t signed the checkout agreement/);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments`, s))!.n).toBe(0);
		expect((await heldScans(bookingId, s)).map((h) => h.code)).toEqual([codes[0]]);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		expect((await stateOf(pluginDb(s), bookingId)).status).toBe('signed');
		expect(await handOverHeld(bookingId, null, new Date(), s)).toEqual({ out: 1, waiting: 0, refused: [] });
	});

	it('a signature for an earlier list counts as none', async () => {
		const { m, codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		expect((await scanOut(bookingId, codes[0], null, new Date(), s)).ok).toBe(true);
		expect((await setLine(bookingId, { modelId: m }, 2, null, s)).ok).toBe(true);
		const r = await scanOut(bookingId, codes[1], null, new Date(), s);
		expect(r.ok === false && r.message).toMatch(/signed for an earlier list/);
		expect((await stateOf(pluginDb(s), bookingId)).status).toBe('stale');
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		expect((await handOverHeld(bookingId, null, new Date(), s)).out).toBe(1);
	});

	it('scan to build keeps the added gear booked while it waits for the signature', async () => {
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		expect((await scanOutAdding(bookingId, codes[0], null, new Date(), s)).ok).toBe(false);
		// The first label waits on the line's one place, so the second asks for one more instead of doubling up.
		const r = await scanOutAdding(bookingId, codes[1], null, new Date(), s);
		expect(r.ok === false && r.held).toBe(true);
		expect((await scanOut(bookingId, codes[2], null, new Date(), s)).message).toMatch(/waiting to go out/);
		expect((await get<{ q: number }>(sql`SELECT qty AS q FROM booking_lines WHERE booking_id = ${bookingId}`, s))!.q).toBe(2);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		expect((await handOverHeld(bookingId, null, new Date(), s)).out).toBe(2);
	});

	it('one signature per list: a second press keeps the first and adds none, and the page offers no form', async () => {
		const { bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true, redirect: expect.stringMatching(/signed=checkout-agreement/) });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_checkout_agreement_signatures WHERE booking_id = ${bookingId}`, s))!.n).toBe(1);
		const page = await checkoutAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/?booking=${bookingId}`) })) as { state: string };
		expect(page.state).toBe('signed');
	});

	it('a held tripod is ready once its own hold is done, whatever another line still waits for', async () => {
		const { m, codes, bookingId } = await setup();
		const tri = await modelId('Tripod', 'Grip', s);
		const [t] = await addItems(tri, 1, [], null, s);
		const triCode = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${t}`, s))!.code;
		await setLine(bookingId, { modelId: tri }, 1, null, s);
		// A plugin that holds the camera only (as a certification does), beside the checkout agreement.
		const camOnly = { id: 'cam-only', name: 'Cam only', description: '', version: 1, migrations: [], hooks: { beforeCheckout: async (_c: unknown, e: { modelId: number }) => (e.modelId === m ? { ok: false, hold: true, reason: 'Needs Camera basics.' } : { ok: true }) } };
		setPluginSource(() => [maintenance, checkoutAgreement, userAgreement, quickCheckout, camOnly as never]);
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('cam-only', true, null, s);
		expect((await scanOut(bookingId, triCode, null, new Date(), s)).ok).toBe(false);
		expect((await heldWaits(bookingId, null, s))[0].waits).toMatch(/hasn’t signed/);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		// Signed: the tripod waits for nothing now, though the camera on the same booking still needs its certification.
		expect((await heldWaits(bookingId, null, s)).map((h) => h.waits)).toEqual([null]);
		expect((await scanOut(bookingId, codes[0], null, new Date(), s)).message).toMatch(/Camera basics/);
		const w = await heldWaits(bookingId, null, s);
		expect(w.find((h) => h.code === codes[0])?.waits).toMatch(/Camera basics/);
		expect(w.find((h) => h.code === triCode)?.waits).toBeNull();
		expect(await handOverHeld(bookingId, null, new Date(), s)).toEqual({ out: 1, waiting: 1, refused: [] });
	});

	it('on a locked screen both agreements are signed in one hand-over, from either end', async () => {
		const { who, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('user-agreement', true, null, s);
		const uaPage = `/p/user-agreement/sign?borrower=${who}&back=${encodeURIComponent(`/bookings/${bookingId}`)}`;
		const caPage = `/p/checkout-agreement/sign?booking=${bookingId}&back=${encodeURIComponent(`/bookings/${bookingId}`)}`;
		// Each sign page's lock also opens the other one for the same borrower and booking.
		const paths = (pg: typeof checkoutAgreement.pages, u: string) => pg!.sign.kioskPaths!({ db: pluginDb(s), url: new URL(u, 'http://x'), settings: {}, core: coreFor(1, s), now: new Date() });
		expect(await paths(userAgreement.pages, uaPage)).toEqual([caPage]);
		expect(await paths(checkoutAgreement.pages, `/p/checkout-agreement/sign?booking=${bookingId}`)).toEqual([uaPage]);
		// Locked on the user agreement: signing it goes straight on to the checkout agreement.
		const load = await userAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x${uaPage}`) })) as { text: { version: number }; sections: unknown[] };
		const f: Record<string, string> = { borrower: String(who), version: String(load.text.version), name: 'Ada Park', no_draw: 'yes', back: `/bookings/${bookingId}` };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		const r = await userAgreement.pages!.sign.actions!.sign({ ...ctx({ kiosk: uaPage }), form: form(f) });
		expect(r.redirect).toBe(`${caPage}&then=user-agreement`);
		const next = await checkoutAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x${r.redirect}`), kiosk: caPage })) as { after: string | null };
		expect(next.after).toBe('user agreement');
		// Signed there too: nothing more is due, so it goes back to the booking (the core thanks them on the locked page).
		expect((await signCheckout(bookingId)).redirect).toMatch(new RegExp(`^/bookings/${bookingId}\\?signed=checkout-agreement`));
		// Unlocked, it chains the same way: the person signing is still holding the screen.
		const { who: who2, bookingId: b2 } = await setup();
		const f2 = { ...f, borrower: String(who2), back: `/bookings/${b2}` };
		expect((await userAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(f2) })).redirect).toBe(`/p/checkout-agreement/sign?booking=${b2}&back=${encodeURIComponent(`/bookings/${b2}`)}&then=user-agreement`);
	});

	it('on a booking with no gear yet, the user agreement waits to be signed with the checkout agreement', async () => {
		const { who } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('user-agreement', true, null, s);
		const empty = (await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, note, created_at) VALUES (${who}, ${at(-1).toISOString()}, ${at(24).toISOString()}, 'reserved', '', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const ua = async (id: number) => (await bookingNotices({ bookingId: id, borrowerId: who, status: 'reserved' }, s)).filter((n) => n.plugin === 'user-agreement');
		const said = await ua(empty);
		expect(said).toEqual([expect.objectContaining({ tone: 'info', text: expect.stringMatching(/^Scan the gear first\./) })]);
		expect(said[0].action).toBeUndefined();
		// Once gear is on it, the signature is asked for (and goes on to the checkout agreement).
		const m = await modelId('Camcorder', 'Cameras', s);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${empty}, ${m}, 1)`, s);
		expect(await ua(empty)).toEqual([expect.objectContaining({ tone: 'warn', action: expect.objectContaining({ label: 'Sign the user agreement' }) })]);
		// Without the checkout agreement, an empty booking asks for it straight away too.
		await run(sql`DELETE FROM booking_lines WHERE booking_id = ${empty}`, s);
		await setEnabled('checkout-agreement', false, null, s);
		expect(await ua(empty)).toEqual([expect.objectContaining({ tone: 'warn' })]);
	});

	it('refuses a signature when the list changed since the page was read', async () => {
		const { m, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		const load = await checkoutAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/?booking=${bookingId}`) })) as { print: string };
		await setLine(bookingId, { modelId: m }, 2, null, s);
		expect(await signCheckout(bookingId, { print: load.print })).toMatchObject({ ok: false, changed: true });
	});

	it('a real no beats a wait: a flagged item is refused for good, not held', async () => {
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('maintenance', true, null, s);
		await maintenance.pages![''].actions!.flag({ ...ctx(), form: form({ code: codes[0], note: '' }) });
		const r = await scanOut(bookingId, codes[0], null, new Date(), s);
		expect(r.ok === false && !r.held && r.message).toMatch(/flagged/);
		expect(await heldScans(bookingId, s)).toEqual([]);
	});

	it('the database refuses to change or delete a signature', async () => {
		const { bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await signCheckout(bookingId);
		await expect(run(sql`UPDATE p_checkout_agreement_signatures SET name = 'Someone else'`, s)).rejects.toThrow(/never changed/);
		await expect(run(sql`DELETE FROM p_checkout_agreement_signatures`, s)).rejects.toThrow(/never deleted/);
		await expect(run(sql`UPDATE p_checkout_agreement_texts SET body = 'x'`, s)).rejects.toThrow(/never changed/);
	});

	it('a kit waits and goes out whole', async () => {
		const km = await kitModelId('Interview kit', s);
		const kit = await kitByName('Interview kit A', s);
		await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${kit}`, s);
		const mic = await modelId('Mic', 'Audio', s);
		await addItems(mic, 2, [], kit, s);
		const who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben Ortiz', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const b = await createBooking({ borrowerId: who, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('no booking');
		await setEnabled('checkout-agreement', true, null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code;
		expect((await scanOut(b.id, code, null, new Date(), s)).ok).toBe(false);
		expect(await all(sql`SELECT 1 FROM assignments`, s)).toEqual([]);
		await signCheckout(b.id, { name: 'Ben Ortiz' });
		expect((await handOverHeld(b.id, null, new Date(), s)).out).toBe(1);
		expect((await all(sql`SELECT 1 FROM assignments WHERE in_at IS NULL`, s)).length).toBe(2);
	});

	it('cancelling drops what was waiting; notices say what to do', async () => {
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await scanOut(bookingId, codes[0], null, new Date(), s);
		expect((await bookingNotices({ bookingId, borrowerId: 1, status: 'reserved' }, s))[0]).toMatchObject({ tone: 'warn', action: { label: 'Sign the checkout agreement' } });
		await cancelBooking(bookingId, null, s);
		expect(await heldScans(bookingId, s)).toEqual([]);
	});
});

describe('staff sign-off and the signed record', () => {
	const signoff = (bookingId: number, v: Record<string, string>) => checkoutAgreement.pages!.record.actions!.signoff({ ...ctx(), form: form({ booking: String(bookingId), ...v }) });
	it('a staff sign-off is needed before checkout when the setting says so, then the scan goes out', async () => {
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Rivera', 'sam@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
		const { codes, bookingId } = await setup();
		await setEnabled('checkout-agreement', true, null, s);
		await saveSettings('checkout-agreement', form({ require_signoff: 'yes', email_copy: 'yes' }), null, s);
		expect(await signCheckout(bookingId)).toMatchObject({ ok: true });
		const r = await scanOut(bookingId, codes[0], null, new Date(), s);
		expect(r.ok === false && r.held && r.message).toMatch(/staff member signs off/);
		expect(await signoff(bookingId, { kind: 'checkout', drawing: PNG })).toMatchObject({ ok: true });
		expect(await handOverHeld(bookingId, null, new Date(), s)).toMatchObject({ out: 1, waiting: 0 });
		// A second press doesn't add a second sign-off.
		expect(await signoff(bookingId, { kind: 'checkout' })).toMatchObject({ ok: true, message: /already/ });
		expect((await all(sql`SELECT * FROM p_checkout_agreement_signoffs`, s)).length).toBe(1);
		// The return: not before it is back; then it needs how it came back, and a note when something was wrong.
		expect(await signoff(bookingId, { kind: 'return', condition: 'ok' })).toMatchObject({ ok: false, message: /Not everything is back/ });
		expect((await scanIn(codes[0], null, {}, s)).ok).toBe(true);
		expect(await signoff(bookingId, { kind: 'return' })).toMatchObject({ ok: false, errors: { condition: expect.any(String) } });
		expect(await signoff(bookingId, { kind: 'return', condition: 'issues', note: '' })).toMatchObject({ ok: false, errors: { note: expect.any(String) } });
		expect(await signoff(bookingId, { kind: 'return', condition: 'issues', note: 'Lens cap missing' })).toMatchObject({ ok: true });
		await expect(run(sql`UPDATE p_checkout_agreement_signoffs SET note = 'fine'`, s)).rejects.toThrow(/never changed/);
		await expect(run(sql`DELETE FROM p_checkout_agreement_signoffs`, s)).rejects.toThrow(/never deleted/);
		const audit = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'agreement_signed_off'`, s);
		expect(audit.map((a) => a.data).join(' ')).not.toMatch(/Lens cap/);

		// The PDF: the gear, the borrower's and both staff sign-offs, the version and the fingerprint.
		const pdf = await recordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC' }, bookingId);
		expect(pdf.ok).toBe(true);
		const text = (await pdfText((pdf as { pdf: Uint8Array }).pdf)).flat().join(' ');
		const rec = (await checkoutAgreement.pages!.record.load!(ctx({ url: new URL(`http://x/?booking=${bookingId}`) }))) as { signatures: Array<{ fingerprint: string }> };
		for (const want of ['Camcorder', 'Ada Park', 'Sam Rivera', 'Checked out by (staff)', 'Return checked by (staff)', 'Lens cap missing', 'Version', rec.signatures[0].fingerprint]) expect(text).toContain(want);
	});

	it('the fingerprint changes with any part of what was signed, and is the same when nothing did', () => {
		const base = { body: '## A\nx', version: 1, name: 'Ada Park', drawing: PNG, signedAt: '2026-12-01T10:00:00.000Z', extra: 'b1:m1x1' };
		const fp = fingerprint(base);
		expect(fp).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){3}$/);
		expect(fingerprint({ ...base })).toBe(fp);
		for (const k of ['body', 'name', 'signedAt', 'extra'] as const) expect(fingerprint({ ...base, [k]: base[k] + '!' })).not.toBe(fp);
		expect(fingerprint({ ...base, version: 2 })).not.toBe(fp);
		expect(fingerprint({ ...base, drawing: null })).not.toBe(fp);
	});

	it('reads a sign-off form: a drawing is optional but must be a real PNG', () => {
		expect(readSignoff(form({}), 'checkout')).toMatchObject({ ok: true, drawing: null });
		expect(readSignoff(form({ drawing: 'data:image/png;base64,AAAA' }), 'checkout')).toMatchObject({ ok: false, errors: { drawing: expect.any(String) } });
		expect(readSignoff(form({ condition: 'ok', note: 'x'.repeat(601) }), 'return')).toMatchObject({ ok: false, errors: { note: expect.any(String) } });
	});
});

describe('user agreement', () => {
	it('holds until signed for this period, and a paper record counts', async () => {
		const { codes, who, bookingId } = await setup();
		await setEnabled('user-agreement', true, null, s);
		const r = await scanOut(bookingId, codes[0], null, new Date(), s);
		expect(r.ok === false && r.message).toMatch(/hasn’t signed this year’s user agreement/);
		expect((await borrowerNotices({ borrowerId: who }, s))[0].tone).toBe('warn');
		const bad = await userAgreement.pages![''].actions!.paper({ ...ctx(), form: form({ borrower: String(who), reason: 'x' }) });
		expect(bad.ok).toBe(false);
		expect((await userAgreement.pages![''].actions!.paper({ ...ctx(), form: form({ borrower: String(who), reason: 'Folder in the office' }) })).ok).toBe(true);
		expect((await handOverHeld(bookingId, null, new Date(), s)).out).toBe(1);
	});

	it('a new period needs a new signature', async () => {
		const { who, bookingId, codes } = await setup();
		await setEnabled('user-agreement', true, null, s);
		await saveSettings('user-agreement', form({ renews: '01-01' }), null, s);
		// Signed "last period": a row whose period is a year ago.
		await run(sql`INSERT INTO p_user_agreement_signatures (borrower_id, period, version, how, reason, signed_at) VALUES (${who}, '2000-01-01', 1, 'paper', 'old folder', ${new Date().toISOString()})`, s);
		expect((await scanOut(bookingId, codes[0], null, new Date(), s)).ok).toBe(false);
	});

	it('sign form: the name has to be the borrower’s', async () => {
		const { who } = await setup();
		await setEnabled('user-agreement', true, null, s);
		const load = await userAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/?borrower=${who}`) })) as { text: { version: number }; sections: unknown[] };
		const f: Record<string, string> = { borrower: String(who), version: String(load.text.version), name: 'Someone Else', no_draw: 'yes' };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		const r = await userAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(f) });
		expect(r.ok).toBe(false);
		const ok = await userAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form({ ...f, name: 'Ada Park' }) });
		expect(ok.redirect).toMatch(/signed=user-agreement/);
	});
});

describe('a handoff of gear that is out', () => {
	it('is held until the new borrower has signed the user agreement, and the booking stays with the first one', async () => {
		const { codes, who, bookingId } = await setup();
		await setEnabled('user-agreement', true, null, s);
		await userAgreement.pages![''].actions!.paper({ ...ctx(), form: form({ borrower: String(who), reason: 'Folder in the office' }) });
		expect((await scanOut(bookingId, codes[0], null, new Date(), s)).ok).toBe(true);
		const ben = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben Ortiz', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const r = await transferBooking(bookingId, ben, 1, s);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(/Ben Ortiz hasn’t signed this year’s user agreement/);
		expect(r.action?.href).toMatch(new RegExp(`borrower=${ben}`));
		expect((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${bookingId}`, s))!.borrower_id).toBe(who);
		expect(await all(sql`SELECT 1 FROM audit_log WHERE action = 'booking_transferred'`, s)).toEqual([]);
		await userAgreement.pages![''].actions!.paper({ ...ctx(), form: form({ borrower: String(ben), reason: 'Folder in the office' }) });
		expect((await transferBooking(bookingId, ben, 1, s)).ok).toBe(true);
		expect((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${bookingId}`, s))!.borrower_id).toBe(ben);
	});

	it('a booking with nothing out passes; the scan asks later', async () => {
		const { bookingId } = await setup();
		await setEnabled('user-agreement', true, null, s);
		const ben = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben Ortiz', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		expect((await transferBooking(bookingId, ben, 1, s)).ok).toBe(true);
	});
});

describe('deleting a person a plugin points at', () => {
	it('is refused in words on either database, and nothing else changes', async () => {
		await setEnabled('user-agreement', true, null, s);
		const zed = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Zed Judge', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		await userAgreement.pages![''].actions!.paper({ ...ctx(), form: form({ borrower: String(zed), reason: 'Folder in the office' }) });
		expect(await deleteRecord('borrower', zed, null, s)).toMatch(/A plugin’s records point at them/);
		expect(await get(sql`SELECT name FROM borrowers WHERE id = ${zed}`, s)).toEqual({ name: 'Zed Judge' });
		// The store still works after the refused delete (on Postgres the failed statement must not poison it).
		const amy = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Amy New', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		expect(await deleteRecord('borrower', amy, null, s)).toBeNull();
	});
});
