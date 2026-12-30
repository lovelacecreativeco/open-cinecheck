// Time tracking for other programs: the shifts, for a pay run, and the shared clock, for a badge reader or a screen of
// your own. By the same rules as the pages.
import type { ApiRoute, ApiScope } from '../../lib/plugin-api.ts';
import { fault, fields, intField, intParam, isoTime, MAX_ID, nullable, ok, paged, PAGE, S as T, textField } from '../../lib/api-kit.ts';
import { tooShort } from './hours.ts';
import { clockByPin } from './shared.ts';
import { S } from './shifts.ts';

const ADMIN = 'time-tracking.admin', USE = 'time-tracking.use';

export const apiScopes: ApiScope[] = [
	{ key: 'shifts:read', label: 'Read everyone’s shifts', hint: 'From Time tracking: who worked when, for the pay run.', permission: ADMIN },
	{ key: 'shifts:manage', label: 'Approve hours', hint: 'And open approved ones again.', permission: ADMIN },
	{ key: 'shifts:clock', label: 'Clock people in and out', hint: 'At the shared clock, with each person’s own number and PIN.', permission: USE }
];
export const apiSchemas = {
	Shift: {
		type: 'object',
		properties: {
			id: T.id, staff_id: T.id, name: T.str, in_at: T.time, out_at: { ...nullable(T.time), description: 'Null while they are in, and when nobody clocked out.' },
			state: { type: 'string', enum: ['in', 'closed', 'forgotten'], description: '`forgotten`: nobody clocked out, so it isn’t counted until an administrator says when they left.' },
			hours: {
				type: 'number', description: 'What counts: 0 while they are in, for a forgotten shift and for one under a minute.'
			}, note: T.str, changed_because: { ...T.str, description: 'Why an administrator changed it, or empty.' },
			approved_at: { ...nullable(T.time), description: 'When an administrator approved it for the pay run. Changing a shift takes it off again.' }
		}
	},
	ClockPress: {
		type: 'object', required: ['number', 'pin'],
		properties: { number: { type: 'integer', minimum: 1, description: 'Their number at the shared clock.' }, pin: { type: 'string', description: 'Their PIN, as digits.' } }
	},
	ClockAnswer: {
		type: 'object',
		properties: {
			name: { ...T.str, description: 'Who was clocked in or out: show it to them.' }, way: { type: 'string', enum: ['in', 'out'] },
			message: T.str, note: { ...T.str, description: 'Something they should know, or empty.' }
		}
	}
};

interface Row { id: number; staff_id: number; name: string; in_at: string; out_at: string | null; forgot_at: string | null; note: string; edit_reason: string; approved_at: string | null }
const shown = (r: Row) => ({
	id: Number(r.id), staff_id: Number(r.staff_id), name: r.name, in_at: r.in_at, out_at: r.forgot_at ? null : r.out_at, state: r.forgot_at ? 'forgotten' : r.out_at ? 'closed' : 'in',
	hours: r.out_at && !r.forgot_at && !tooShort({ ...r, staff_id: Number(r.staff_id) })
		? Math.round((new Date(r.out_at).getTime() - new Date(r.in_at).getTime()) / 36_000) / 100
		: 0, note: r.note, changed_because: r.edit_reason, approved_at: r.approved_at
});

export const apiRoutes: ApiRoute[] = [
	{
		op: 'listShifts', method: 'GET', path: '/shifts', scope: 'shifts:read', permission: ADMIN, summary: 'Who worked when', description: 'From the Time tracking plugin (404 while it isn’t installed). In the order they were made; removed shifts are left out.',
		query: [
			PAGE[0], PAGE[1], { name: 'from', type: 'string', format: 'date-time', description: 'Only shifts that began at this time or later.' },
			{ name: 'to', type: 'string', format: 'date-time', description: 'Only shifts that began before this time.' },
			{ name: 'staff_id', type: 'integer', description: 'Only this person’s.' }
		],
		ok: { status: 200, schema: 'Shift', list: true },
		run: async (ctx, { query }) => {
			const limit = intParam(query, 'limit', 1, 200) ?? 50, after = intParam(query, 'after', 0) ?? 0, who = intParam(query, 'staff_id');
			const day = (n: string) => (query.get(n) ? isoTime(query.get(n), n).toISOString() : null), from = day('from'), to = day('to');
			const rows = await ctx.db.all<Row>(
				`SELECT s.id, s.staff_id, st.name, s.in_at, s.out_at, s.forgot_at, s.note, s.edit_reason, s.approved_at FROM ${S} s JOIN staff st ON st.id = s.staff_id WHERE s.removed_at IS NULL AND s.id > ?${from ? ' AND s.in_at >= ?' : ''}${to ? ' AND s.in_at < ?' : ''}${who ? ' AND s.staff_id = ?' : ''} ORDER BY s.id LIMIT ?`,
				after, ...(from ? [from] : []), ...(to ? [to] : []), ...(who ? [who] : []), limit + 1
			);
			return ok(paged(rows.map(shown), limit));
		}
	},
	{
		op: 'clockInOut', method: 'POST', path: '/clock', scope: 'shifts:clock', permission: USE, writes: true, summary: 'Clock somebody in or out', description: 'What the shared clock does: in when they are out, out when they are in. Five wrong PINs shut a number for five minutes, and a second press within a minute changes nothing; both are 409.', body: 'ClockPress', ok: { status: 200, schema: 'ClockAnswer' },
		run: async (ctx, { body }) => {
			const v = fields(body, ['number', 'pin']), number = intField(v, 'number', 1, MAX_ID, null), pin = textField(v, 'pin', 20, true) ?? '';
			const r = await clockByPin({ ...ctx, staffId: ctx.staffId ?? 0 }, number, pin);
			return r.ok ? ok({ name: r.name, way: r.way, message: r.message, note: r.note }) : fault(409, 'refused', r.message);
		}
	}
];
