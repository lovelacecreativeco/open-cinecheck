// Damage photos on an incident: the limits (checked by bytes, never names), several in one upload, the most an
// incident keeps, removal by the uploader or an administrator only, the booking's notice counting them, and the
// picture served only to signed-in staff with a private cache. Runs on SQLite, and on Postgres when TEST_PG is set.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { addPhotos, incidents, keepPhotos, openIncident, removePhoto } from '../../src/plugins/incidents/index';
import { PHOTO_LIMITS, photoAlt, photoCount, photoHint, readPhotos } from '../../src/plugins/incidents/rules';
import { bodyLimitBytes, bytesWords, sniffImage } from '../../src/lib/images';
import { readPost } from '../../src/lib/server/read-post';
import { GET as fileRoute } from '../../src/routes/admin/p/[plugin]/files/[name]/+server';
import { freshWhere } from '../fresh-db';

const png = new Uint8Array(readFileSync('tests/fixtures/damage-1.png'));
const jpg = new Uint8Array(readFileSync('tests/fixtures/damage-2.jpg'));
/** A PNG header claiming a size, padded to `bytes` long. */
function fakePng(w: number, h: number, bytes = 64): Uint8Array {
	const b = new Uint8Array(bytes);
	b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const v = new DataView(b.buffer);
	v.setUint32(16, w);
	v.setUint32(20, h);
	return b;
}
const MB = 1024 * 1024;

describe('photo rules (pure)', () => {
	it('reads the fixtures by their bytes', () => {
		expect(sniffImage(png)).toMatchObject({ type: 'image/png', w: 160, h: 120 });
		expect(sniffImage(jpg)).toMatchObject({ type: 'image/jpeg', w: 160, h: 120 });
	});
	it('keeps the limits where a test can reach them', () => {
		expect(PHOTO_LIMITS).toMatchObject({ maxBytes: 10 * MB, perUpload: 6, perIncident: 24, sideMax: 10_000 });
	});
	it('takes several at once and skips empty boxes', () => {
		const r = readPhotos([{ bytes: png }, { bytes: new Uint8Array(0) }, { bytes: jpg }], 0, sniffImage);
		expect(r.ok && r.photos.map((p) => p.type)).toEqual(['image/png', 'image/jpeg']);
		expect(readPhotos([{ bytes: new Uint8Array(0) }], 0, sniffImage)).toEqual({ ok: true, photos: [] });
	});
	it('refuses, in words, what breaks a limit', () => {
		const one = (b: Uint8Array) => readPhotos([{ bytes: b }], 0, sniffImage);
		expect(one(fakePng(800, 600, 10 * MB + 1))).toEqual({ ok: false, error: expect.stringMatching(/^That photo is over 10 MB/) });
		expect(one(fakePng(800, 600, 10 * MB))).toMatchObject({ ok: true });
		expect(one(new TextEncoder().encode('<svg onload=alert(1)>'))).toEqual({ ok: false, error: expect.stringMatching(/Upload JPEG, PNG or WebP photos/) });
		// A picture named photo.jpg that is really text is still refused: only the bytes count.
		expect(one(new TextEncoder().encode('GIF89a not a jpeg at all'))).toMatchObject({ ok: false });
		expect(one(fakePng(10_000, 600))).toEqual({ ok: false, error: expect.stringMatching(/10000 × 600 pixels; keep each side under 10,000/) });
		expect(one(fakePng(9_999, 9_999))).toMatchObject({ ok: true });
		expect(readPhotos([{ bytes: png }, { bytes: new Uint8Array([1, 2, 3]) }], 0, sniffImage)).toEqual({ ok: false, error: expect.stringMatching(/Photo 2 of 2 isn’t one/) });
		expect(readPhotos(Array.from({ length: 7 }, () => ({ bytes: png })), 0, sniffImage)).toEqual({ ok: false, error: expect.stringMatching(/7 photos; upload up to 6 at a time/) });
		expect(readPhotos([{ bytes: png }, { bytes: png }], 23, sniffImage)).toEqual({ ok: false, error: expect.stringMatching(/add 1 more at most/) });
		expect(readPhotos([{ bytes: png }], 24, sniffImage)).toEqual({ ok: false, error: expect.stringMatching(/the most it keeps/) });
	});
	it('says the server’s total limit in the hint when six photos could pass it', () => {
		expect(bodyLimitBytes('25M')).toBe(25 * MB);
		expect(bodyLimitBytes('512K')).toBe(512 * 1024);
		expect(bodyLimitBytes(undefined)).toBe(512 * 1024);
		expect(bodyLimitBytes('Infinity')).toBeNull();
		expect(photoHint(bodyLimitBytes('25M'), bytesWords)).toBe('JPEG, PNG or WebP, up to 6 at a time, each up to 10 MB, all together under 25 MB.');
		expect(photoHint(bodyLimitBytes('100M'), bytesWords)).toBe('JPEG, PNG or WebP, up to 6 at a time, each up to 10 MB.');
		expect(photoHint(null, bytesWords)).not.toMatch(/together/);
		expect(photoAlt({ caption: '' }, 1, 12)).toBe('Photo 1 of incident #12');
		expect(photoAlt({ caption: 'Cracked hood' }, 1, 12)).toBe('Cracked hood');
		expect(photoCount(2)).toBe('2 photos');
		expect(photoCount(1)).toBe('1 photo');
	});
	it('answers a post over the server’s limit in words, not an error page', async () => {
		const tooBig = new Request('http://localhost/p/incidents/incident?/act', {
			method: 'POST',
			headers: { 'content-type': 'multipart/form-data; boundary=x' },
			body: new ReadableStream({ start: (c) => c.error(Object.assign(new Error('Content-length of 70000000 exceeds limit of 26214400 bytes.'), { status: 413 })) }),
			duplex: 'half'
		} as RequestInit);
		const prev = process.env.BODY_SIZE_LIMIT;
		process.env.BODY_SIZE_LIMIT = '25M';
		try {
			const r = await readPost(tooBig);
			expect(r).not.toBeInstanceOf(FormData);
			expect(r).toMatchObject({ status: 413, data: { ok: false, message: expect.stringMatching(/too much to send at once: everything in one form must be under 25 MB together/) } });
		} finally {
			if (prev === undefined) delete process.env.BODY_SIZE_LIMIT;
			else process.env.BODY_SIZE_LIMIT = prev;
		}
		const fine = new FormData();
		fine.set('caption', 'x');
		expect(await readPost(new Request('http://localhost/', { method: 'POST', body: fine }))).toBeInstanceOf(FormData);
	});
});

describe('photos against the database', () => {
	let s: Store;
	const H = 3600_000;
	const at = (h: number) => new Date(Date.now() + h * H);
	const ctx = (staffId = 1) => ({ db: pluginDb(s), core: coreFor(staffId, s), staffId, now: new Date() });
	let incidentId = 0, bookingId = 0;

	beforeEach(async () => {
		s = await openStore(await freshWhere('cc-incphotos'));
		useStore(s);
		setPluginSource(() => PLUGINS);
		const now = new Date().toISOString();
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin One', 'admin@example.org', 'x', 'admin', ${now})`, s);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Desk', 'sam@example.org', 'x', 'staff', ${now})`, s);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Lee Desk', 'lee@example.org', 'x', 'staff', ${now})`, s);
		expect(await setEnabled('incidents', true, 1, s)).toBe(true);
		const cam = await modelId('Camera', 'Camera', s);
		const [item] = await addItems(cam, 1, [], null, s);
		const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${now})`, s)).lastInsertRowid);
		const made = await createBooking({ borrowerId: who, pickupAt: at(0.01), returnAt: at(2), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: 1 }, s);
		if (!made.ok) throw new Error('not booked');
		bookingId = made.id;
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
		expect((await scanOut(bookingId, code, 1, new Date(), s)).ok).toBe(true);
		expect((await scanIn(code, 1, {}, s)).ok).toBe(true);
		const o = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Cracked LCD', bookingId, source: 'return' });
		if (!o.ok) throw new Error(o.message);
		incidentId = o.id;
	});
	afterEach(() => useStore(null));

	it('the migration made the table on this database, with its index', async () => {
		const cols = await all<{ name: string }>(
			s.dialect === 'postgres'
				? sql`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'p_incidents_photos'`
				: sql`SELECT name FROM pragma_table_info('p_incidents_photos')`,
			s
		);
		expect(cols.map((c) => c.name).sort()).toEqual(['b64', 'caption', 'created_at', 'h', 'hash', 'id', 'incident_id', 'size', 'staff_id', 'type', 'w'].sort());
		expect(incidents.migrations.map((m) => m.name)).toEqual(['001_incidents', '002_photos', '003_owed', '004_told', '005_part', '006_follow']);
	});

	it('adds several photos at once, counts them on the booking, and audits counts only', async () => {
		const r = await addPhotos(ctx(2), incidentId, [{ bytes: png }, { bytes: jpg }], 'Crack on the lens hood');
		expect(r).toMatchObject({ ok: true, message: '2 photos added.' });
		const rows = await all<{ type: string; w: number; h: number; size: number; caption: string; staff_id: number }>(
			sql`SELECT type, w, h, size, caption, staff_id FROM p_incidents_photos WHERE incident_id = ${incidentId} ORDER BY id`, s
		);
		expect(rows).toEqual([
			{ type: 'image/png', w: 160, h: 120, size: png.length, caption: 'Crack on the lens hood', staff_id: 2 },
			{ type: 'image/jpeg', w: 160, h: 120, size: jpg.length, caption: 'Crack on the lens hood', staff_id: 2 }
		]);
		const notices = await incidents.hooks!.bookingNotices!({ ...ctx(), settings: {}, zone: 'UTC' } as never, { bookingId, status: 'returned' } as never);
		expect(notices.map((n) => n.title)).toContain(`Incident #${incidentId}: damage, open — 2 photos`);
		const logs = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE entity = 'incident' AND action LIKE 'incident_photo%'`, s);
		expect(logs.map((l) => [l.action, JSON.parse(String(l.data))])).toEqual([['incident_photos_added', { photos: 2 }]]);
		for (const l of logs) expect(String(l.data)).not.toMatch(/lens|hood/i);
		// Refused in words, and nothing kept.
		expect(await addPhotos(ctx(), incidentId, [{ bytes: new TextEncoder().encode('<svg/>') }], '')).toMatchObject({ ok: false, errors: { photos: expect.stringMatching(/JPEG, PNG or WebP/) } });
		expect(await addPhotos(ctx(), incidentId, [{ bytes: new Uint8Array(0) }], '')).toMatchObject({ ok: false, errors: { photos: 'Choose one or more photos.' } });
		expect(await addPhotos(ctx(), 99999, [{ bytes: png }], '')).toMatchObject({ ok: false, message: 'That incident isn’t here.' });
	});

	it('keeps at most 24 on an incident, counted inside the write', async () => {
		const p = readPhotos([{ bytes: png }], 0, sniffImage);
		if (!p.ok) throw new Error(p.error);
		for (let n = 0; n < 4; n++) expect(await keepPhotos(ctx(), incidentId, Array(6).fill(p.photos[0]), '')).toMatchObject({ ok: true, count: 6 });
		expect(await keepPhotos(ctx(), incidentId, p.photos, '')).toMatchObject({ ok: false, message: expect.stringMatching(/up to 24 photos/) });
		expect(await addPhotos(ctx(), incidentId, [{ bytes: png }], '')).toMatchObject({ ok: false, errors: { photos: expect.stringMatching(/the most it keeps/) } });
	});

	it('removes a photo for its uploader or an administrator, nobody else', async () => {
		await addPhotos(ctx(2), incidentId, [{ bytes: png }, { bytes: jpg }], '');
		const [a, b] = (await all<{ id: number }>(sql`SELECT id FROM p_incidents_photos ORDER BY id`, s)).map((r) => r.id);
		expect(await removePhoto(ctx(3), a, false)).toMatchObject({ ok: false, message: expect.stringMatching(/Only the person who added a photo, or an administrator/) });
		expect(await removePhoto(ctx(2), a, false)).toMatchObject({ ok: true, message: 'Photo removed.' });
		expect(await removePhoto(ctx(2), a, false)).toMatchObject({ ok: false, message: 'That photo was removed already.' });
		expect(await removePhoto(ctx(1), b, true)).toMatchObject({ ok: true });
		expect(await get(sql`SELECT 1 AS x FROM p_incidents_photos`, s)).toBeUndefined();
		const logs = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'incident_photo_removed' ORDER BY id`, s);
		expect(logs.map((l) => JSON.parse(String(l.data)))).toEqual([{ photo: a }, { photo: b }]);
	});

	it('serves a photo only to signed-in staff who may use incidents, privately cached', async () => {
		await addPhotos(ctx(2), incidentId, [{ bytes: png }], '');
		const id = (await get<{ id: number }>(sql`SELECT id FROM p_incidents_photos`, s))!.id;
		const call = async (staff: unknown, photo = id): Promise<Response> =>
			fileRoute({
				locals: { staff, kiosk: null, kioskHome: null }, params: { plugin: 'incidents', name: 'photo' },
				url: new URL(`http://localhost/p/incidents/files/photo?id=${photo}`), request: new Request('http://localhost/')
			} as never);
		const status = async (p: Promise<unknown>) => p.then((r) => (r as Response).status, (e: { status?: number }) => e.status ?? 0);
		// Signed out, and a borrower (a borrower's portal never signs them in as staff): refused before anything is read.
		expect(await status(call(null))).toBe(401);
		expect(await status(call(undefined))).toBe(401);
		// Staff whose role doesn't include incidents: refused.
		expect(await status(call({ id: 3, name: 'Lee Desk', email: 'lee@example.org', role: 'staff', roleName: 'Shop floor', all: false, perms: ['bookings.view'] }))).toBe(403);
		// Staff who may use incidents get the picture, inline, kept only by their browser.
		const res = (await call({ id: 2, name: 'Sam Desk', email: 'sam@example.org', role: 'staff', roleName: 'Staff', all: false, perms: ['incidents.use'] })) as Response;
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
		expect(res.headers.get('content-disposition')).toMatch(/^inline; filename="incident-\d+-photo-\d+\.png"$/);
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
		// Removed: a 404 in words.
		await removePhoto(ctx(1), id, true);
		const gone = await call({ id: 1, name: 'Admin One', email: 'admin@example.org', role: 'admin', roleName: 'Administrator', all: true, perms: [] }).then(
			() => null,
			(e: { status: number; body: { message: string } }) => e
		);
		expect(gone).toMatchObject({ status: 404, body: { message: expect.stringMatching(/That photo isn’t here/) } });
	});
});
