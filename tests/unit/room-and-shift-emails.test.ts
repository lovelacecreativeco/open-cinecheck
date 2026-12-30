// Who hears of a room request's answer and of a changed shift: nobody until the email is turned on, never whoever
// pressed the button, once each; and booked rooms on the Calendar's week and in its feed.
import { beforeEach, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { hookContext, pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import type { PageContext } from '../../src/lib/plugin-api';
import { approveRequest, requestRoom, rooms } from '../../src/plugins/rooms/index';
import { publish, putShift, staffing } from '../../src/plugins/staffing/index';
import { feedEvents } from '../../src/plugins/calendar/index';
import { freshWhere } from '../fresh-db';

let s: Store, room: number, ada: number;
const at = (h: number) => new Date(Date.now() + h * 3600_000);
const form = (v: Record<string, string | number>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, String(x)); return f; };
const ctx = async (id: string, staffId: number, extra: object = {}) => ({ ...(await hookContext(s, await settingsFor(id, s), staffId)), staffId, staffRole: staffId < 3 ? 'admin' : 'staff', zone: 'UTC', now: new Date(), ...extra }) as unknown as PageContext & { form: FormData };
const mail = () => all<{ to_email: string; subject: string }>(sql`SELECT to_email, subject FROM email_log ORDER BY id`, s);
const press = async (action: 'deny' | 'cancel', who: number, id: number) => await rooms.pages![''].actions![action](await ctx('rooms', who, { form: form({ id }) }));
async function ask(who: number, borrowerId: number | null, name: string, from: number) {
	const r = await requestRoom(await ctx('rooms', who), { roomId: room, borrowerId, who: name, purpose: 'Rehearsal', start: at(from), end: at(from + 2) });
	if (!r.ok) throw new Error(r.message);
	return r.id;
}

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('told'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	const now = new Date().toISOString();
	for (const [name, role] of [['Olive One', 'admin'], ['Otto Two', 'admin'], ['Wim Worker', 'staff']]) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.split(' ')[0].toLowerCase() + '@example.org'}, 'x', ${role}, ${now})`, s);
	for (const [k, v] of [['email_via', 'smtp'], ['smtp_host', '127.0.0.1'], ['email_from', 'desk@example.org'], ['time_zone', 'UTC']]) await run(sql`INSERT INTO settings (key, value) VALUES (${k}, ${v}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now})`, s)).lastInsertRowid);
	for (const id of ['rooms', 'staffing', 'calendar', 'notify']) await setEnabled(id, true, 1, s);
	room = Number((await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES ('Studio A', ?)`, now)).lastInsertRowid);
});
const turnOn = async (...ids: string[]) => { for (const id of ids) await changeAutoEmail(id, { on: true }, 1, s); };

it('sends nothing until it is turned on, and the bell still says it', async () => {
	const id = await ask(3, ada, 'Ada Park', 24);
	expect((await approveRequest(await ctx('rooms', 1), id)).ok).toBe(true);
	expect(await mail()).toEqual([]);
	const bell = await pluginDb(s).all<{ staff_id: number; title: string }>(`SELECT staff_id, title FROM p_notify_items ORDER BY id`);
	expect(bell.map((b) => [Number(b.staff_id), b.title.split(':')[0]])).toEqual([[1, 'Room request to decide'], [2, 'Room request to decide'], [3, 'Room approved']]);
});

it('emails administrators about a request, and the answer to whoever it is for, once', async () => {
	await turnOn('rooms.to_decide', 'rooms.yes', 'rooms.no', 'rooms.off');
	const a = await ask(3, ada, 'Ada Park', 24), b = await ask(3, null, 'Film club', 30);
	expect((await mail()).map((m) => m.to_email)).toEqual(['olive@example.org', 'otto@example.org', 'olive@example.org', 'otto@example.org']);
	await approveRequest(await ctx('rooms', 1), a);
	await approveRequest(await ctx('rooms', 1), a); // pressed twice
	expect(await press('deny', 1, b)).toMatchObject({ ok: true });
	expect(await press('deny', 1, b)).toMatchObject({ ok: false });
	expect(await press('cancel', 2, a)).toMatchObject({ ok: true });
	const later = (await mail()).slice(4);
	// The one with no borrower goes to the person on staff who asked.
	expect(later.map((m) => [m.to_email, m.subject.split(',')[0]])).toEqual([['ada@example.org', 'Studio A is yours'], ['wim@example.org', 'No room this time: Studio A'], ['ada@example.org', 'Studio A is cancelled']]);
	// Somebody taking their own back isn't told so.
	const own = await ask(3, null, 'Film club', 40), n = (await mail()).length;
	await press('cancel', 3, own);
	expect((await mail()).length).toBe(n);
});

it('tells each person their shifts when the week is published, and when one they knew of goes', async () => {
	await turnOn('staffing.your_shifts', 'staffing.shift_gone');
	const c = await ctx('staffing', 1);
	const one = await putShift(c, { personId: 3, place: 'counter', weekday: 1, start: 540, end: 720 }, false) as { ok: boolean; id: number };
	await putShift(c, { personId: 1, place: 'counter', weekday: 2, start: 540, end: 720 }, false);
	const quiet = await putShift(c, { personId: 3, place: 'counter', weekday: 3, start: 540, end: 720 }, false) as { id: number };
	const remove = async (id: number) => await staffing.pages!.schedule.actions!.removeShift(await ctx('staffing', 1, { form: form({ id }) }));
	await remove(quiet.id); // not published: nobody was told of it
	expect(await mail()).toEqual([]);
	await publish(c);
	await publish(c); // nothing new
	expect((await mail()).map((m) => m.to_email)).toEqual(['wim@example.org']); // not the one who published
	expect(await remove(one.id)).toMatchObject({ ok: true });
	expect((await mail()).map((m) => m.subject)).toEqual([expect.stringMatching(/^Your shifts at /), 'Your shift was taken off: Monday 9:00 am to 12:00 pm, The counter']);
});

it('puts booked rooms, not waiting ones, on the calendar and in its feed, and none when Room bookings is off', async () => {
	const a = await ask(1, ada, 'Ada Park', 48);
	await ask(3, null, 'Film club', 60);
	const c = await ctx('calendar', 1), day = (n: number) => at(n * 24).toISOString().slice(0, 10), span = { from: day(-1), to: day(9) };
	const items = (await c.core.use<Array<{ id: number; at: string; end: string; what: string; who: string }>>('rooms', 'calendar', span))!;
	expect(items.map((i) => i.id)).toEqual([a]);
	expect(await feedEvents(c.db, c.now, 'https://gear.example', items)).toMatchObject([{ uid: `room-${a}@gear.example`, summary: 'Studio A: Ada Park', url: 'https://gear.example/admin/p/rooms' }]);
	await setEnabled('rooms', false, 1, s);
	expect(await (await ctx('calendar', 1)).core.use('rooms', 'calendar', span)).toBeNull();
});
