// Helpers at the counter and in the account: the command card, ID cards in the scan box, what somebody needs before they
// can book, and a problem reported while the gear is out.
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Plugin } from '../../src/lib/plugin-api';
import { COMMAND_SHAPE, COMMANDS, UNDO } from '../../src/lib/scan-commands';
import { isItemCode } from '../../src/lib/item-code';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { bookingSteps, pluginDb, setEnabled, setPluginSource, useService } from '../../src/lib/server/plugins';
import { runCommand, scanCommands, whoseCard } from '../../src/lib/server/scan-commands';
import { ID_MISSES, setStudentId } from '../../src/lib/server/student-ids';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store, me: number, other: number, ada: number, lee: number, camera: number, codes: string[], now: Date, booking: number;
const H = 3_600_000, was = process.env.SECRET_KEY;
const staff = (o: Record<string, unknown> = {}) => ({ id: me, name: 'Sam', role: 'admin', all: true, perms: [], ...o }) as never;
const goes = async (code: string, who = staff(), at = new Date()) => {
	try {
		return (await runCommand(code, who, at, s))?.message ?? null;
	} catch (e) {
		const r = e as { status?: number; location?: string };
		if (r.status !== 303) throw e;
		return r.location;
	}
};
const setting = (id: string, o: Record<string, unknown>) => run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(o)} WHERE id = ${id}`, s);
const tell = (o: Record<string, unknown>, who = ada) => useService('incidents', 'tell', { borrowerId: who, bookingId: booking, kind: 'damage', words: 'The strap tore', ...o }, null, s) as Promise<{ ok: boolean; message: string; field?: string }>;
const item = (i: number) => get<{ id: number; status: string }>(sql`SELECT id, status FROM items WHERE code = ${codes[i]}`, s).then((r) => r!);

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('counter-helpers'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	now = new Date();
	const add = async (t: 'staff' | 'borrowers', n: string) => Number((await run(t === 'staff' ? sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${n + '@example.org'}, 'x', 'admin', ${now.toISOString()})` : sql`INSERT INTO borrowers (name, email, created_at) VALUES (${n}, ${n.replace(' ', '') + '@example.com'}, ${now.toISOString()})`, s)).lastInsertRowid);
	me = await add('staff', 'Sam');
	other = await add('staff', 'Jo');
	ada = await add('borrowers', 'Ada Park');
	lee = await add('borrowers', 'Lee Quill');
	camera = await modelId('Camera', 'Camera', s);
	await addItems(camera, 3, [], null, s);
	codes = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
	const b = await createBooking({ borrowerId: ada, pickupAt: now, returnAt: new Date(now.getTime() + 24 * H), lines: [{ target: { modelId: camera }, qty: 2 }], staffId: me }, s);
	booking = (b as { id: number }).id;
	expect((await scanOut(booking, codes[0], me, new Date(), s)).ok).toBe(true);
	expect((await scanOut(booking, codes[1], me, new Date(), s)).ok).toBe(true);
});
afterAll(() => {
	if (was === undefined) delete process.env.SECRET_KEY;
	else process.env.SECRET_KEY = was;
});

describe('the command card', () => {
	it('no code on it can be a label, and each goes to a page of the app', async () => {
		for (const c of [...COMMANDS, ...PLUGINS.flatMap((p) => p.scanCommands ?? [])]) {
			expect(c.code).toMatch(COMMAND_SHAPE);
			expect(isItemCode(c.code)).toBe(false);
			expect(c.href).toMatch(/^\/(admin|p\/)/);
		}
		const names = PLUGINS.flatMap((p) => p.scanCommands ?? []).map((c) => c.code);
		expect(new Set([...COMMANDS.map((c) => c.code), ...names]).size).toBe(COMMANDS.length + names.length);
	});
	it('goes where it says, however it is typed; a plugin’s only while it is on', async () => {
		expect(await goes(' golookup ')).toBe('/admin/scan?look=1');
		expect(await goes(codes[0])).toBeNull();
		expect(await goes('GOFISHING')).toBeNull();
		expect(await goes('GOWALKIN')).toBeNull();
		await setEnabled('walk-in', true, null, s);
		expect(await goes('GOWALKIN')).toBe('/admin/p/walk-in');
		expect((await scanCommands(s)).map((c) => c.code)).toContain('GOWALKIN');
	});
	it('gear that already has such a code of its own is still gear', async () => {
		await run(sql`UPDATE items SET code = 'GOTODAY' WHERE code = ${codes[2]}`, s);
		expect(await goes('GOTODAY')).toBeNull();
	});
	it('undoes only one’s own last check-in, and only for ten minutes', async () => {
		expect(await goes(UNDO)).toMatch(/nothing in over the last 10 minutes/);
		expect((await scanIn(codes[0], me, {}, s)).ok).toBe(true);
		expect(await goes(UNDO, staff({ id: other }))).toMatch(/nothing in/);
		expect(await goes(UNDO, staff({ all: false, perms: ['checkout'] }))).toMatch(/may not check gear in/);
		expect(await goes(UNDO, staff(), new Date(Date.now() + 11 * 60_000))).toMatch(/nothing in/);
		expect(await goes(UNDO)).toMatch(/^\/admin\/scan\?undone=\d+$/);
		expect(await get(sql`SELECT 1 AS x FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.code = ${codes[0]} AND a.in_at IS NULL`, s)).toBeTruthy();
	});
});

describe('an ID card in the scan box', () => {
	it('names the person to staff who may open people, and stops after ten guesses without locking People', async () => {
		await setStudentId(ada, '900123456', me, s);
		expect(await whoseCard('900123456', staff(), s)).toEqual({ id: ada, name: 'Ada Park' });
		expect(await whoseCard('900123456', staff({ all: false, perms: ['checkin'] }), s)).toBeNull();
		for (let i = 0; i < ID_MISSES; i++) expect(await whoseCard(`90012${i}`, staff({ id: other }), s)).toBeNull();
		expect(await whoseCard('900123456', staff({ id: other }), s)).toBeNull();
		const { studentIdTriesLeft } = await import('../../src/lib/server/student-ids');
		expect(studentIdTriesLeft(other)).toBe(true);
	});
});

describe('what somebody needs before they can book', () => {
	it('asks every plugin that is on, puts what is missing first, and never says a staff note', async () => {
		expect(await bookingSteps({ borrowerId: ada }, s)).toEqual([]);
		for (const id of ['borrowing-limits', 'holds', 'user-agreement', 'certifications', 'insurance']) await setEnabled(id, true, null, s);
		await run(sql`INSERT INTO p_holds_holds (borrower_id, note, created_at) VALUES (${ada}, 'Rude to Jo', ${now.toISOString()})`, s);
		await run(sql`INSERT INTO p_certifications_certs (name, created_at) VALUES ('Drone pilot', ${now.toISOString()})`, s).catch(() => {});
		const steps = await coreFor(null, s).bookingSteps!(ada);
		expect(steps[0]).toMatchObject({ done: false });
		expect(steps.filter((x) => !x.done && !x.for).map((x) => x.label)).toEqual(expect.arrayContaining(['Your account is on hold until we lift it']));
		expect(steps.map((x) => x.label)).toContain('You have 1 of the 3 bookings you can have at once');
		expect(JSON.stringify(steps)).not.toMatch(/Rude|They |administrator/);
		const firstDone = steps.findIndex((x) => x.done);
		expect(steps.slice(firstDone).every((x) => x.done)).toBe(true);
	});
	it('a plugin that fails is left out', async () => {
		const bad = { id: 'bad', name: 'Bad', description: 'x', version: 1, migrations: [], hooks: { bookingSteps: () => { throw new Error('no'); } } } as unknown as Plugin;
		setPluginSource(() => [bad]);
		await setEnabled('bad', true, null, s);
		expect(await bookingSteps({ borrowerId: ada }, s)).toEqual([]);
	});
});

describe('a problem reported while the gear is out', () => {
	beforeEach(async () => {
		await setEnabled('incidents', true, null, s);
	});
	it('is off until it is switched on', async () => {
		expect(await useService('incidents', 'mayTell', { borrowerId: ada }, null, s)).toBeNull();
		expect((await tell({ piece: `i${(await item(0)).id}` })).ok).toBe(false);
	});
	it('one’s own gear that is out, never another’s; a second report is a note; out of service once it is back', async () => {
		await setting('incidents', { borrower_reports: true });
		const id = (await item(0)).id, shelf = (await item(2)).id;
		const may = (await useService('incidents', 'mayTell', { borrowerId: ada }, null, s)) as { bookings: Record<number, { pieces: unknown[]; told: string[] }> };
		expect(may.bookings[booking].pieces).toHaveLength(2);
		expect((await tell({ piece: `i${id}` }, lee)).ok).toBe(false);
		expect(await tell({ piece: `i${shelf}` })).toMatchObject({ ok: false, field: 'piece' });
		expect(await tell({ piece: `i${id}`, words: ' ' })).toMatchObject({ ok: false, field: 'words' });
		expect(await tell({ piece: `i${id}`, kind: 'fire' })).toMatchObject({ ok: false, field: 'kind' });
		expect(await tell({ piece: `i${id}`, photo: new Uint8Array([1, 2, 3]) })).toMatchObject({ ok: false, field: 'photo' });
		expect(await tell({ piece: `i${id}` })).toMatchObject({ ok: true });
		expect((await item(0)).status).toBe('in_service');
		expect(await tell({ piece: `i${id}`, words: 'And the lens is loose' })).toMatchObject({ ok: true });
		const rows = await all<{ id: number; borrower_id: number; booking_id: number; from_account: number }>(sql`SELECT id, borrower_id, booking_id, from_account FROM p_incidents_incidents`, s);
		expect(rows.map((r) => [Number(r.borrower_id), Number(r.booking_id), Number(r.from_account)])).toEqual([[ada, booking, 1]]);
		expect((await all<{ staff_name: string; text: string }>(sql`SELECT staff_name, text FROM p_incidents_notes`, s))).toEqual([{ staff_name: 'Ada Park, from their account', text: 'Damage: And the lens is loose' }]);
		expect(JSON.stringify(await all(sql`SELECT data FROM audit_log`, s))).not.toMatch(/strap|lens/);
		expect((await scanIn(codes[0], me, {}, s)).ok).toBe(true);
		expect((await item(0)).status).toBe('maintenance');
		expect((await tell({ piece: `i${id}` })).ok).toBe(false);
	});
	it('told as lost and then checked in: it was not lost', async () => {
		await setting('incidents', { borrower_reports: true });
		expect((await tell({ piece: `i${(await item(1)).id}`, kind: 'loss' })).ok).toBe(true);
		expect((await scanIn(codes[1], me, {}, s)).ok).toBe(true);
		expect(await item(1)).toMatchObject({ status: 'in_service' });
		expect(pluginDb(s)).toBeTruthy();
	});
});
