// Who hears what became of a room request: the emails (each off until somebody turns it on) and the bell. The events
// are the plugin's own (rooms.asked, .approved, .denied, .cancelled): these only listen.
import type { AutoEmail, PageContext } from '../../lib/plugin-api.ts';
import { span } from '../kit.ts';

type Moment = 'asked' | 'approved' | 'denied' | 'cancelled';
type Ctx = Pick<PageContext, 'db' | 'core' | 'zone' | 'staffId'>;

const HOLES = [
	{ key: 'name', label: 'the first name of whoever reads it' }, { key: 'who', label: 'who the room is for' },
	{ key: 'room', label: 'the room' }, { key: 'time', label: 'from when until when' },
	{ key: 'purpose', label: 'what it is for, when said' }, { key: 'link', label: 'the Rooms page, for staff' }
];
const THEIRS = 'Whoever it is for, or the person on staff who asked', without = 'The answer is on the Rooms page only.';
export const roomEmails: AutoEmail[] = [
	{
		key: 'to_decide', on: false, event: 'rooms.asked', label: 'A room request to decide', when: 'Somebody on staff asks for a room',
		to: 'Every administrator', without: 'Requests wait on Home and on the Rooms page.', subject: '{{who}} would like {{room}}, {{time}}',
		body: 'Hi {{name}},\n\nA room request is waiting for you:\n\n{{room}}\n{{time}}\nFor {{who}}\n{{purpose}}\n\nSay yes or no here: {{link}}',
		placeholders: HOLES
	},
	{
		key: 'yes', on: false, event: 'rooms.approved', label: 'Room: yes', when: 'A room booking is approved', to: THEIRS, without,
		subject: '{{room}} is yours, {{time}}', body: 'Hi {{name}},\n\n{{room}} is booked for {{who}}, {{time}}.\n\n{{business}}',
		placeholders: HOLES
	},
	{
		key: 'no', on: false, event: 'rooms.denied', label: 'Room: no', when: 'A room request is turned down', to: THEIRS, without,
		subject: 'No room this time: {{room}}, {{time}}',
		body: 'Hi {{name}},\n\nSorry, {{who}} can’t have {{room}}, {{time}}. Ask us about another time or room.\n\n{{business}}',
		placeholders: HOLES
	},
	{
		key: 'off', on: false, event: 'rooms.cancelled', label: 'Room booking cancelled', when: 'A room booking is cancelled by somebody else',
		to: THEIRS, without, subject: '{{room}} is cancelled, {{time}}',
		body: 'Hi {{name}},\n\nThe booking of {{room}} for {{who}}, {{time}}, was cancelled.\n\n{{business}}', placeholders: HOLES
	}
];
const EMAIL: Record<Moment, string> = { asked: 'to_decide', approved: 'yes', denied: 'no', cancelled: 'off' };
const BELL: Record<Moment, string> = { asked: 'Room request to decide', approved: 'Room approved', denied: 'Room turned down', cancelled: 'Room booking cancelled' };

/**
 * Tell people about one room booking. Call it inside the change's own transaction: nobody hears of a change that didn't
 * happen. Whoever pressed the button isn't told what they just did.
 */
export async function tell(ctx: Ctx, id: number, moment: Moment): Promise<void> {
	const r = await ctx.db.get<{ room: string; who: string; purpose: string; start_at: string; end_at: string; created_by: number | null; email: string | null }>(
		`SELECT r.name AS room, q.who, q.purpose, q.start_at, q.end_at, q.created_by, b.email FROM p_rooms_requests q JOIN p_rooms_rooms r ON r.id = q.room_id LEFT JOIN borrowers b ON b.id = q.borrower_id WHERE q.id = ?`, id);
	if (!r) return;
	const time = span(r.start_at, r.end_at, ctx.zone), others = `removed_at IS NULL AND id <> ?`, me = ctx.staffId ?? 0;
	const staff = moment === 'asked'
		? await ctx.db.all<{ id: number; name: string; email: string }>(`SELECT id, name, email FROM staff WHERE role = 'admin' AND ${others} ORDER BY id LIMIT 20`, me)
		: await ctx.db.all<{ id: number; name: string; email: string }>(`SELECT id, name, email FROM staff WHERE ${others} AND id = ?`, me, r.created_by ?? 0);
	const to = moment !== 'asked' && r.email ? [{ name: r.who, email: r.email }] : staff;
	for (const p of to)
		await ctx.core.autoEmail(`rooms.${EMAIL[moment]}`, {
			to: p.email, once: `${id}:${moment}:${p.email}`, about: { entity: 'room_booking', id },
			values: { name: p.name.split(' ')[0] || p.name, who: r.who, room: r.room, time, purpose: r.purpose, link: ctx.core.origin() ? `${ctx.core.origin()}/admin/p/rooms` : '' }
		});
	if (staff.length) await ctx.core.notify?.({ staffIds: staff.map((s) => s.id), title: `${BELL[moment]}: ${r.room}, ${time}`.slice(0, 140), href: '/p/rooms', kind: `rooms.${moment}` });
}
