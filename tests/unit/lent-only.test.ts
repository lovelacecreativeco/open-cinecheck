// Who may borrow what (opencinecheck.com/docs/settings/rules): gear lent only to some groups is refused to everyone else wherever the rules are
// asked, the closest list counts, a kit follows what is inside it, and nothing opens to everyone by accident.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, categoryId, deleteRecord, modelId } from '../../src/lib/server/catalog';
import { createBooking, Refusal, setLine, transferBooking } from '../../src/lib/server/custody';
import { ensureGroup, lendOnlyTo, lentOnly, modelLentTo, removeGroup, stopLendingTo } from '../../src/lib/server/rules';
import { combineGear } from '../../src/lib/server/combine-gear';
import { freshWhere } from '../fresh-db';

let s: Store, cam: number, tripod: number, cameras: number, seniors: number, staffGroup: number, senior: number, junior: number, nobody: number;
const at = (h: number) => new Date(Date.now() + h * 3_600_000);
const person = async (name: string, group: string) => Number((await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES (${name}, ${name + '@example.org'}, ${group}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const book = async (who: number, lines: Array<{ target: { modelId: number } | { kitModelId: number }; qty: number }>): Promise<{ id: number; said: string }> => {
	try {
		const r = await createBooking({ borrowerId: who, pickupAt: at(1), returnAt: at(30), lines, staffId: null }, s);
		return r.ok ? { id: r.id, said: 'booked' } : { id: 0, said: r.problems.map((p) => p.message).join(' ') };
	} catch (e) {
		if (e instanceof Refusal) return { id: 0, said: e.message };
		throw e;
	}
};
const why = (r: { said: string }) => r.said;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-lent'));
	useStore(s);
	cam = await modelId('Cinema camera', 'Cameras', s); tripod = await modelId('Tripod', 'Support', s);
	cameras = (await categoryId('Cameras', s))!;
	await addItems(cam, 4, [], null, s); await addItems(tripod, 4, [], null, s);
	seniors = (await ensureGroup('Seniors', s))!; staffGroup = (await ensureGroup('Teaching staff', s))!;
	senior = await person('Ada', 'seniors'); junior = await person('Ben', 'Juniors'); nobody = await person('Cy', '');
});

describe('who may borrow what', () => {
	it('everyone, until a group is named; then only it, by name, whoever books', async () => {
		expect(why(await book(junior, [{ target: { modelId: cam }, qty: 1 }]))).toBe('booked');
		expect(await lendOnlyTo('category', cameras, seniors, null, s)).toEqual({ ok: true, message: 'Cameras is lent only to Seniors.' });
		for (const who of [junior, nobody]) expect(why(await book(who, [{ target: { modelId: cam }, qty: 1 }]))).toBe('Cinema camera is lent only to Seniors.');
		expect(why(await book(senior, [{ target: { modelId: cam }, qty: 1 }]))).toBe('booked');
		expect(why(await book(junior, [{ target: { modelId: tripod }, qty: 1 }]))).toBe('booked');
		expect(await lendOnlyTo('category', cameras, staffGroup, null, s)).toEqual({ ok: true, message: 'Cameras is lent only to Seniors and Teaching staff.' });
		expect(await stopLendingTo('category', cameras, seniors, null, s)).toEqual({ ok: true, message: 'Cameras is lent only to Teaching staff.' });
		expect(await stopLendingTo('category', cameras, staffGroup, null, s)).toEqual({ ok: true, message: 'Everyone may borrow Cameras again.' });
		expect(why(await book(junior, [{ target: { modelId: cam }, qty: 1 }]))).toBe('booked');
	});
	it('a model’s own groups count before its category’s; a kit follows what is inside it', async () => {
		await lendOnlyTo('category', cameras, staffGroup, null, s);
		await lendOnlyTo('model', cam, seniors, null, s);
		expect((await modelLentTo(cam, s))?.groups.map((g) => g.name)).toEqual(['Seniors']);
		expect(why(await book(senior, [{ target: { modelId: cam }, qty: 1 }]))).toBe('booked');
		const kind = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Interview kit', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const [item] = await addItems(cam, 1, [], null, s);
		const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, main_item_id, created_at) VALUES (${kind}, 'KIT-1', 'Interview kit', ${item}, ${new Date().toISOString()})`, s)).lastInsertRowid);
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id = ${item}`, s);
		expect(why(await book(junior, [{ target: { kitModelId: kind }, qty: 1 }]))).toBe('Cinema camera (in Interview kit) is lent only to Seniors.');
	});
	it('asked when gear is added and when a booking is passed on, not of what is there already', async () => {
		const b = await book(junior, [{ target: { modelId: cam }, qty: 1 }]);
		expect(b.said).toBe('booked');
		await lendOnlyTo('category', cameras, seniors, null, s);
		expect((await setLine(b.id, { modelId: tripod }, 1, null, s)).ok).toBe(true);
		const more = await setLine(b.id, { modelId: cam }, 2, null, s);
		expect(more).toMatchObject({ ok: false });
		expect(JSON.stringify(more)).toContain('Cinema camera is lent only to Seniors.');
		const c = await book(senior, [{ target: { modelId: cam }, qty: 1 }]);
		expect(await transferBooking(c.id, junior, null, s)).toMatchObject({ ok: false, message: expect.stringContaining('lent only to Seniors') });
	});
	it('two models made one: the kept one’s list stays, or else it takes the other’s', async () => {
		const twin = await modelId('Cinema camera B', 'Cameras', s);
		await lendOnlyTo('model', twin, seniors, null, s);
		expect(await combineGear('model', cam, twin, null, null, [], s)).toMatchObject({ ok: true });
		expect((await modelLentTo(cam, s))?.groups.map((g) => g.name)).toEqual(['Seniors']);
		expect((await lentOnly(s)).map((x) => x.name)).toEqual(['Cinema camera']);
	});
	it('no gear opens to everyone by accident: its last group stays, and a deleted model takes its list with it', async () => {
		await lendOnlyTo('category', cameras, seniors, null, s);
		await lendOnlyTo('model', tripod, seniors, null, s);
		const no = await removeGroup(seniors, null, s);
		expect(no).toMatchObject({ ok: false, message: expect.stringContaining('Cameras, Tripod are lent only to Seniors') });
		expect(await get(sql`SELECT 1 AS x FROM borrower_groups WHERE id = ${seniors}`, s)).toBeTruthy();
		await lendOnlyTo('category', cameras, staffGroup, null, s); await lendOnlyTo('model', tripod, staffGroup, null, s);
		expect(await removeGroup(seniors, null, s)).toMatchObject({ ok: true });
		expect((await lentOnly(s)).map((x) => x.groups.map((g) => g.name))).toEqual([['Teaching staff'], ['Teaching staff']]);
		const lens = await modelId('Lens', 'Glass', s);
		await lendOnlyTo('model', lens, staffGroup, null, s);
		expect(await deleteRecord('model', lens, null, s)).toBeFalsy();
		expect(await all(sql`SELECT 1 AS x FROM lent_only WHERE scope_id = ${lens} AND scope = 'model'`, s)).toHaveLength(0);
	});
});
