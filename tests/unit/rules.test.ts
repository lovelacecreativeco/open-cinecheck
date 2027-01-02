// Checkout rules (opencinecheck.com/docs/settings/rules): which value counts (an exception replaces the default, the strictest exception
// wins, blank means no limit, never past the ceiling); every broken rule listed, not just the first; a booking that
// passes is never refused; refusals and allowances on record; allowing once only with a reason; changes asked only
// when they make a booking longer or bigger; groups renamed and removed with their borrowers. Runs on SQLite, and on
// Postgres with TEST_PG set.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, immediate, openStore, run, useStore } from '../../src/lib/server/db';
import { addItems, deleteRecord, kitByName, modelId } from '../../src/lib/server/catalog';
import { setPluginSource } from '../../src/lib/server/plugins';
import { changeReturn, createBooking, pickupNow, Refusal, refusalKey, setLine, transferBooking } from '../../src/lib/server/custody';
import { addGroup, groupOf, listGroups, readRules, recentRefusals, removeGroup, renameGroup, setRule, syncGroups } from '../../src/lib/server/rules';
import { CEILING_DAYS, checkBooking, parseValue, resolve, ruleDef, type BookingFacts, type RuleRow } from '../../src/lib/rules';
import { freshWhere } from '../fresh-db';

const row = (rule: string, scope: RuleRow['scope'], scopeId: number | null, value: number | null): RuleRow => ({ rule, scope, scopeId, value });
const DAY = 86_400_000;
const at = (days: number, base = new Date('2027-03-01T10:00:00Z')) => new Date(base.getTime() + days * DAY);

describe('which value counts (pure)', () => {
	const rows = [row('longest', 'all', null, 7), row('longest', 'group', 1, 14), row('longest', 'category', 5, 2), row('longest', 'model', 9, 3)];
	it('no exception: the default; none set: no limit', () => {
		expect(resolve(rows, 'longest', { groupId: 2, categoryId: 6, modelId: 10 })).toMatchObject({ value: 7, from: 'all', scopeId: null });
		expect(resolve([], 'longest', { groupId: 1, categoryId: 5, modelId: 9 }).value).toBeNull();
	});
	it('an exception replaces the default, even when looser', () => {
		expect(resolve(rows, 'longest', { groupId: 1, categoryId: 6, modelId: 10 })).toMatchObject({ value: 14, from: 'group', scopeId: 1 });
	});
	it('several exceptions: the strictest counts', () => {
		expect(resolve(rows, 'longest', { groupId: 1, categoryId: 5, modelId: 10 })).toMatchObject({ value: 2, from: 'category' });
		expect(resolve(rows, 'longest', { groupId: 1, categoryId: 5, modelId: 9 })).toMatchObject({ value: 2, from: 'category' });
		expect(resolve(rows, 'longest', { groupId: 1, categoryId: 6, modelId: 9 })).toMatchObject({ value: 3, from: 'model' });
	});
	it('a "no limit" exception loosens, unless a stricter one also applies', () => {
		const r = [row('per_model', 'all', null, 2), row('per_model', 'group', 1, null), row('per_model', 'model', 9, 1)];
		expect(resolve(r, 'per_model', { groupId: 1, categoryId: null, modelId: 3 }).value).toBeNull();
		expect(resolve(r, 'per_model', { groupId: 1, categoryId: null, modelId: 9 }).value).toBe(1);
	});
	it('values typed on the page', () => {
		const d = ruleDef('longest')!;
		expect(parseValue(d, '')).toEqual({ ok: true, value: null });
		expect(parseValue(d, ' 5 ')).toEqual({ ok: true, value: 5 });
		expect(parseValue(d, '0')).toMatchObject({ ok: false });
		expect(parseValue(d, '2.5')).toMatchObject({ ok: false });
		expect(parseValue(d, String(CEILING_DAYS + 1))).toMatchObject({ ok: false });
		expect(parseValue(ruleDef('counter_notice')!, '1')).toEqual({ ok: true, value: 1 });
		expect(parseValue(ruleDef('counter_notice')!, '')).toEqual({ ok: true, value: 0 });
	});
});

describe('what a booking breaks (pure)', () => {
	const now = new Date('2027-03-01T09:00:00Z');
	const camera = { name: 'Cinema camera', qty: 1, groupId: 1, categoryId: 5, modelId: 9 };
	const tripod = { name: 'Tripod', qty: 3, groupId: 1, categoryId: 6, modelId: 10 };
	const facts = (over: Partial<BookingFacts> = {}): BookingFacts => ({ pickupAt: at(0), returnAt: at(1), now, byStaff: true, lines: [camera, tripod], groupId: 1, ...over });
	it('nothing set: only the ceiling', () => {
		expect(checkBooking([], facts())).toEqual([]);
		expect(checkBooking([], facts({ returnAt: at(CEILING_DAYS + 1) })).map((b) => b.rule)).toEqual(['longest']);
	});
	it('every broken rule is listed, each with words; the strictest line is named', () => {
		const rows = [row('longest', 'all', null, 7), row('longest', 'category', 5, 2), row('items', 'all', null, 3), row('per_model', 'all', null, 2), row('ahead', 'all', null, 30)];
		const broken = checkBooking(rows, facts({ pickupAt: at(40), returnAt: at(43) }), (sc, id) => (sc === 'category' && id === 5 ? '(for Cameras)' : ''));
		expect(broken.map((b) => b.rule).sort()).toEqual(['ahead', 'items', 'longest', 'per_model']);
		expect(broken.find((b) => b.rule === 'longest')!.message).toBe('Cinema camera can go out for at most 2 days (for Cameras). Choose an earlier return time.');
		expect(broken.find((b) => b.rule === 'per_model')!.message).toMatch(/At most 2 of Tripod on one checkout; this one has 3/);
	});
	it('a booking within every rule passes', () => {
		const rows = [row('longest', 'all', null, 7), row('items', 'all', null, 4), row('per_model', 'all', null, 3), row('ahead', 'all', null, 30), row('notice', 'all', null, 0)];
		expect(checkBooking(rows, facts())).toEqual([]);
	});
	it('notice: asked of borrowers; of staff only when it is switched on for the counter', () => {
		const rows = [row('notice', 'all', null, 24)];
		expect(checkBooking(rows, facts({ byStaff: true }))).toEqual([]);
		expect(checkBooking(rows, facts({ byStaff: false })).map((b) => b.rule)).toEqual(['notice']);
		expect(checkBooking([...rows, row('counter_notice', 'all', null, 1)], facts({ byStaff: true })).map((b) => b.rule)).toEqual(['notice']);
	});
	it('a change is asked only what it can break; added gear is asked the time rules too', () => {
		const rows = [row('longest', 'all', null, 1), row('items', 'all', null, 1), row('notice', 'all', null, 48)];
		const f = facts({ byStaff: false, returnAt: at(3), zone: 'UTC' });
		expect(checkBooking(rows, f, undefined, 'return').map((b) => b.rule)).toEqual(['longest']);
		// Notice is never asked of a change; the longest checkout is asked of the gear added.
		expect(checkBooking(rows, f, undefined, 'lines').map((b) => b.rule).sort()).toEqual(['items', 'longest']);
	});
	it('gear added to a checkout is asked its own category limit, not the lines already on it', () => {
		const rows = [row('longest', 'category', 5, 2), row('ahead', 'model', 9, 10)];
		const f = facts({ returnAt: at(5), zone: 'UTC' });
		// A tripod added to a 5-day checkout: passes (no limit for Grip).
		expect(checkBooking(rows, { ...f, timeLines: [tripod] }, undefined, 'lines')).toEqual([]);
		// The camera added: refused, in the category's words.
		const cam = checkBooking(rows, { ...f, timeLines: [camera] }, (sc, id) => (sc === 'category' && id === 5 ? '(for Cameras)' : ''), 'lines');
		expect(cam.map((b) => b.message)).toEqual(['Cinema camera can go out for at most 2 days (for Cameras). Choose an earlier return time.']);
		// How far ahead, for a model's exception, asked of the added line too.
		expect(checkBooking(rows, { ...f, pickupAt: at(20), returnAt: at(21), timeLines: [camera] }, undefined, 'lines').map((b) => b.rule)).toEqual(['ahead']);
	});
	it('days are calendar days in the program’s zone, whatever the times', () => {
		const rows = [row('longest', 'all', null, 1)];
		const zone = 'America/Los_Angeles';
		const t = (iso: string) => new Date(iso);
		// 10:06 AM today to 3 PM tomorrow (29 hours): 1 day.
		expect(checkBooking(rows, facts({ pickupAt: t('2027-03-01T18:06:00Z'), returnAt: t('2027-03-02T23:00:00Z'), zone }))).toEqual([]);
		// The same day: 0 days.
		expect(checkBooking(rows, facts({ pickupAt: t('2027-03-01T16:00:00Z'), returnAt: t('2027-03-02T07:00:00Z'), zone }))).toEqual([]);
		// Monday 9 AM to Wednesday 9 AM: 2 days, refused under 1.
		expect(checkBooking(rows, facts({ pickupAt: t('2027-03-01T17:00:00Z'), returnAt: t('2027-03-03T17:00:00Z'), zone })).map((b) => b.rule)).toEqual(['longest']);
		// Across the night the clocks go back (Nov 7 2027): Saturday 9 AM to Monday 9 AM is 2 days, not 49 hours.
		const two = [row('longest', 'all', null, 2)];
		expect(checkBooking(two, facts({ pickupAt: t('2027-11-06T16:00:00Z'), returnAt: t('2027-11-08T17:00:00Z'), zone }))).toEqual([]);
	});
});

async function setup(name: string) {
	const s = await openStore(await freshWhere(name));
	useStore(s);
	setPluginSource(() => []);
	const staffId = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
	const borrower = async (n: string, g: string) => Number((await run(sql`INSERT INTO borrowers (name, group_name, created_at) VALUES (${n}, ${g}, ${new Date().toISOString()})`, s)).lastInsertRowid);
	const cam = await modelId('Cinema camera', 'Cameras', s);
	const tri = await modelId('Tripod', 'Grip', s);
	await addItems(cam, 4, [], null, s);
	await addItems(tri, 6, [], null, s);
	return { s, staffId, borrower, cam, tri };
}

describe('on and off; how far ahead in days (pure)', () => {
	const f = { groupId: null, categoryId: 6, modelId: 10 };
	const base: BookingFacts = { pickupAt: new Date('2027-03-01T17:00:00Z'), returnAt: new Date('2027-03-06T17:00:00Z'), now: new Date('2027-03-01T16:00:00Z'), byStaff: true, lines: [{ name: 'Camera', qty: 1, ...f }], groupId: null, zone: 'America/Los_Angeles' };
	it('a rule turned off keeps its numbers and asks nothing', () => {
		const rows = [row('longest', 'all', null, 2), row('longest', 'category', 6, 1)];
		expect(checkBooking(rows, base).map((b) => b.rule)).toEqual(['longest']);
		expect(checkBooking([...rows, row('longest_off', 'all', null, 1)], base)).toEqual([]);
		expect(checkBooking([...rows, row('longest_off', 'all', null, 0)], base).map((b) => b.rule)).toEqual(['longest']);
	});
	it('how far ahead counts calendar days: a week from today at a later hour passes 7 days', () => {
		const rows = [row('ahead', 'all', null, 7)];
		const now = new Date('2027-03-01T20:14:00Z');
		const later = (d: number, h: number) => new Date(Date.UTC(2027, 2, 1 + d, h));
		expect(checkBooking(rows, { ...base, now, pickupAt: later(7, 22), returnAt: later(8, 22) })).toEqual([]);
		expect(checkBooking(rows, { ...base, now, pickupAt: later(8, 22), returnAt: later(9, 22) }).map((b) => b.rule)).toEqual(['ahead']);
	});
	it('0 is refused for a length or a count, allowed for notice and how far ahead', () => {
		for (const k of ['longest', 'items', 'per_model']) expect(parseValue(ruleDef(k)!, '0').ok).toBe(false);
		for (const k of ['notice', 'ahead']) expect(parseValue(ruleDef(k)!, '0')).toEqual({ ok: true, value: 0 });
	});
});

describe('rules at the counter', () => {
	it('groups come from the names in use; exceptions for a group and a category; a passing booking is made', async () => {
		const { s, staffId, borrower, cam, tri } = await setup('rules-book');
		const ada = await borrower('Ada Park', 'Seniors');
		const ben = await borrower('Ben Ode', 'freshmen');
		await borrower('Cy Lee', 'Freshmen ');
		await immediate(() => syncGroups(s), s);
		const groups = await listGroups(s);
		// One group for names that differ only in case or spaces (which spelling is kept depends on the database).
		expect(groups.map((g) => [g.name.toLowerCase(), g.borrowers])).toEqual([['freshmen', 2], ['seniors', 1]]);
		const seniors = groups.find((g) => g.name === 'Seniors')!.id;
		const cameras = Number((await get<{ id: number }>(sql`SELECT id FROM categories WHERE name = 'Cameras'`, s))!.id);
		expect(await groupOf(ada, s)).toBe(seniors);
		await setRule('longest', 'all', null, 3, staffId, s);
		await setRule('longest', 'group', seniors, 7, staffId, s);
		await setRule('longest', 'category', cameras, 2, staffId, s);
		const start = new Date(Date.now() + 2 * 3_600_000);
		// Ada (Seniors, 7) with tripods: 5 days is fine. With a camera (Cameras, 2): refused, the camera named.
		expect(await createBooking({ borrowerId: ada, pickupAt: start, returnAt: new Date(start.getTime() + 5 * DAY), lines: [{ target: { modelId: tri }, qty: 1 }], staffId }, s)).toMatchObject({ ok: true });
		const no = await createBooking({ borrowerId: ada, pickupAt: start, returnAt: new Date(start.getTime() + 5 * DAY), lines: [{ target: { modelId: cam }, qty: 1 }], staffId }, s).catch((e) => e);
		expect(no).toBeInstanceOf(Refusal);
		expect((no as Refusal).refused).toEqual([{ source: 'Longest checkout', message: 'Cinema camera can go out for at most 2 days (for Cameras). Choose an earlier return time.', field: 'return' }]);
		// Ben (freshmen: the default, 3): 4 days refused.
		await expect(createBooking({ borrowerId: ben, pickupAt: start, returnAt: new Date(start.getTime() + 4 * DAY), lines: [{ target: { modelId: tri }, qty: 1 }], staffId }, s)).rejects.toThrow(/at most 3 days/);
		// Both refusals are on record, by borrower, and nothing was booked by them.
		const refused = await recentRefusals(10, s);
		expect(refused.filter((r) => r.action === 'booking_refused').map((r) => r.borrower)).toEqual(['Ben Ode', 'Ada Park']);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n)).toBe(1);
	});

	it('allowed once: only with a reason and by staff; kept on the booking; refusal lists every rule', async () => {
		const { s, staffId, borrower, tri } = await setup('rules-allow');
		const ada = await borrower('Ada Park', '');
		await setRule('items', 'all', null, 2, staffId, s);
		await setRule('per_model', 'all', null, 1, staffId, s);
		const start = new Date(Date.now() + 3_600_000);
		const input = { borrowerId: ada, pickupAt: start, returnAt: new Date(start.getTime() + DAY), lines: [{ target: { modelId: tri }, qty: 3 }], staffId };
		const no = await createBooking(input, s).catch((e) => e);
		expect((no as Refusal).refused!.map((r) => r.source)).toEqual(['Most items on one checkout', 'Most of one model']);
		await expect(createBooking({ ...input, allowOnce: { reason: '   ' } }, s)).rejects.toThrow(/Say why/);
		await expect(createBooking({ ...input, staffId: null, allowOnce: { reason: 'shoot' } }, s)).rejects.toThrow(/Say why/);
		// Only what was shown is allowed: nothing seen, or only part of it, is refused again.
		await expect(createBooking({ ...input, allowOnce: { reason: 'Senior thesis shoot' } }, s)).rejects.toThrow(/Something else refuses it now/);
		const seen = (no as Refusal).refused!.map(refusalKey);
		await expect(createBooking({ ...input, allowOnce: { reason: 'Senior thesis shoot', seen: seen.slice(0, 1) } }, s)).rejects.toThrow(/Something else refuses it now/);
		const ok = await createBooking({ ...input, allowOnce: { reason: 'Senior thesis shoot', seen } }, s);
		expect(ok).toMatchObject({ ok: true });
		const rec = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE entity = 'booking' AND action = 'booking_allowed_once'`, s);
		expect(rec).toHaveLength(1);
		expect(JSON.parse(rec[0].data)).toMatchObject({ reason: 'Senior thesis shoot', rules: 'Most items on one checkout, Most of one model' });
		// Changes after: taking gear off is never refused; adding more is.
		const id = (ok as { id: number }).id;
		expect(await setLine(id, { modelId: tri }, 2, staffId, s)).toMatchObject({ ok: true });
		const more = await setLine(id, { modelId: tri }, 3, staffId, s);
		expect(more).toMatchObject({ ok: false, message: expect.stringMatching(/at most 2 items/) });
		// A refused change is on record, and may be allowed once too, with the same reason and list.
		const refusedRows = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_refused' AND entity_id = ${id}`, s);
		expect(JSON.parse(refusedRows.at(-1)!.data)).toMatchObject({ change: 'lines' });
		const keys = (more as { refused: Array<{ source: string; message: string }> }).refused.map(refusalKey);
		expect(await setLine(id, { modelId: tri }, 3, staffId, s, { reason: 'Extra for the second unit', seen: keys })).toMatchObject({ ok: true });
		const twice = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_allowed_once' AND entity_id = ${id}`, s);
		expect(JSON.parse(twice.at(-1)!.data)).toMatchObject({ change: 'lines', reason: 'Extra for the second unit' });
	});

	it('a longer return is asked; a shorter one never is', async () => {
		const { s, staffId, borrower, tri } = await setup('rules-return');
		const ada = await borrower('Ada Park', '');
		const start = new Date(Date.now() + 3_600_000);
		const r = await createBooking({ borrowerId: ada, pickupAt: start, returnAt: new Date(start.getTime() + 5 * DAY), lines: [{ target: { modelId: tri }, qty: 1 }], staffId }, s);
		await setRule('longest', 'all', null, 2, staffId, s);
		const id = (r as { id: number }).id;
		expect(await changeReturn(id, new Date(start.getTime() + 6 * DAY), staffId, undefined, s)).toMatchObject({ ok: false, message: expect.stringMatching(/at most 2 days/) });
		expect(await changeReturn(id, new Date(start.getTime() + 4 * DAY), staffId, undefined, s)).toMatchObject({ ok: true });
	});

	it('groups: renamed on their borrowers; removed with their exceptions, borrowers kept', async () => {
		const { s, staffId, borrower } = await setup('rules-groups');
		const ada = await borrower('Ada Park', 'Seniors');
		await immediate(() => syncGroups(s), s);
		expect(await addGroup('seniors', '', staffId, s)).toMatchObject({ ok: false, message: 'There is already a group called Seniors.' });
		expect(await addGroup('Juniors', '', staffId, s)).toMatchObject({ ok: true });
		const g = (await listGroups(s)).find((x) => x.name === 'Seniors')!;
		await setRule('longest', 'group', g.id, 9, staffId, s);
		expect(await renameGroup(g.id, 'Juniors', staffId, s)).toMatchObject({ ok: false });
		expect(await renameGroup(g.id, 'Year 4', staffId, s)).toMatchObject({ ok: true });
		expect((await get<{ group_name: string }>(sql`SELECT group_name FROM borrowers WHERE id = ${ada}`, s))!.group_name).toBe('Year 4');
		expect(await groupOf(ada, s)).toBe(g.id);
		expect(await removeGroup(g.id, staffId, s)).toMatchObject({ ok: true });
		expect((await get<{ group_name: string }>(sql`SELECT group_name FROM borrowers WHERE id = ${ada}`, s))!.group_name).toBe('');
		expect((await readRules(s)).filter((r) => r.scope === 'group')).toEqual([]);
	});

	it('a kit follows the gear inside it; hand over now and passing it on are asked too', async () => {
		const { s, staffId, borrower, cam } = await setup('rules-kits');
		const ada = await borrower('Ada Park', '');
		const ben = await borrower('Ben Ode', 'Juniors');
		await immediate(() => syncGroups(s), s);
		const juniors = (await listGroups(s)).find((g) => g.name === 'Juniors')!.id;
		const kit = await kitByName('Camera kit 1', s);
		await addItems(cam, 1, [], kit, s);
		const km = Number((await get<{ kit_model_id: number }>(sql`SELECT kit_model_id FROM kits WHERE id = ${kit}`, s))!.kit_model_id);
		const cameras = Number((await get<{ id: number }>(sql`SELECT id FROM categories WHERE name = 'Cameras'`, s))!.id);
		await setRule('longest', 'category', cameras, 1, staffId, s);
		const start = new Date(Date.now() + 2 * 3_600_000);
		const no = await createBooking({ borrowerId: ada, pickupAt: start, returnAt: new Date(start.getTime() + 3 * DAY), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId }, s).catch((e) => e);
		expect(no).toBeInstanceOf(Refusal);
		expect((no as Refusal).message).toMatch(/Cinema camera \(in Camera kit/);
		// Two days ahead for an hour: fine. Handed over now, it would be out two days or more: refused, on record.
		const later = new Date(Date.now() + 50 * 3_600_000);
		const ok = await createBooking({ borrowerId: ada, pickupAt: later, returnAt: new Date(later.getTime() + 3_600_000), lines: [{ target: { modelId: cam }, qty: 1 }], staffId }, s);
		const id = (ok as { id: number }).id;
		expect(await pickupNow(id, staffId, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/Move the return earlier first/) });
		const why = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_refused' AND entity_id = ${id}`, s);
		expect(JSON.parse(why.at(-1)!.data)).toMatchObject({ change: 'pickup' });
		// Passed on to someone whose group allows fewer items: refused, on record, nothing changed.
		await setRule('items', 'group', juniors, 0, staffId, s);
		const t = await transferBooking(id, ben, staffId, s);
		expect(t).toMatchObject({ ok: false, message: expect.stringMatching(/^Not handed over:/) });
		expect(Number((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${id}`, s))!.borrower_id)).toBe(ada);
		const rec = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_refused' AND entity_id = ${id}`, s);
		expect(JSON.parse(rec.at(-1)!.data)).toMatchObject({ change: 'borrower' });
	});

	it('a deleted model takes its exceptions with it; group names match across spaces and accents', async () => {
		const { s, staffId, borrower } = await setup('rules-orphans');
		const lens = await modelId('Old lens', 'Lenses', s);
		await setRule('longest', 'model', lens, 1, staffId, s);
		expect(await deleteRecord('model', lens, staffId, s)).toBeNull();
		expect((await readRules(s)).filter((r) => r.scope === 'model')).toEqual([]);
		await borrower('Émile Roy', 'Film  Club');
		await borrower('Ana Sol', 'film club');
		await immediate(() => syncGroups(s), s);
		expect((await listGroups(s)).filter((g) => g.name.toLowerCase().replace(/\s+/g, ' ') === 'film club').map((g) => g.borrowers)).toEqual([2]);
		await borrower('Zoë Kim', 'Équipe');
		await borrower('Zed Kay', 'équipe');
		await immediate(() => syncGroups(s), s);
		const eq = (await listGroups(s)).filter((g) => g.name.toLowerCase() === 'équipe');
		expect(eq.map((g) => g.borrowers)).toEqual([2]);
		expect(await addGroup('ÉQUIPE', '', staffId, s)).toMatchObject({ ok: false });
	});
});
