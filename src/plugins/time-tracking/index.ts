// Time tracking for student workers (staff accounts): clock in and out. Administrators see hours per person for a
// date range, download them as a CSV, and fix a shift (with a reason kept on it). Nobody else changes anyone's time.
// shifts.ts starts and ends a shift, shared.ts is the clock everybody shares at a counter, api.ts the API's half.
import type { Block, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { day, dayAt, intOf, mig, parseDay, parseWall, refuse, spans, str, timeOnly, toDay, toWall, when } from '../kit.ts';
import { clock, clockedOut, closeForgotten, LONG_SHIFT_HOURS, S, worked } from './shifts.ts';
import { clearPin, clockByPin, N, numberOf, pinProblem, setPin } from './shared.ts';
import { apiRoutes, apiSchemas, apiScopes } from './api.ts';
import { csvCell, hoursOf, hoursText, inRange, tooShort, type Shift } from './hours.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';
import { approveHours, reopenHours } from './approve.ts';
import { dayBox, idBox, withPageApi } from '../../lib/page-api.ts';

/** The most shifts one page or CSV reads; past it, they say so and ask for fewer days. */
export const SHIFT_CAP = 5000;
interface Row extends Shift {
	id: number; name: string; note: string; edited_by: number | null; edit_reason: string; removed_at?: string | null;
	removed_reason?: string; remover?: string | null; forgot_at?: string | null; approved_at?: string | null
}

function range(ctx: Pick<PageContext, 'url' | 'now' | 'zone'>) {
	const to = parseDay(ctx.url.searchParams.get('to'), ctx.zone) ?? dayAt(ctx.now, 0, 0, 0, ctx.zone);
	const from = parseDay(ctx.url.searchParams.get('from'), ctx.zone) ?? dayAt(to, -13, 0, 0, ctx.zone);
	const end = dayAt(to, 1, 0, 0, ctx.zone); // the last day counts whole
	return from < end ? { from, to, end } : { from: dayAt(to, -13, 0, 0, ctx.zone), to, end };
}

export { clock, LONG_SHIFT_HOURS } from './shifts.ts';

const shiftsIn = (ctx: Pick<PageContext, 'db'>, from: Date, end: Date, staffId?: number) =>
	ctx.db.all<Row>(
		`SELECT s.*, st.name FROM ${S} s JOIN staff st ON st.id = s.staff_id WHERE s.removed_at IS NULL AND s.in_at < ? AND (s.out_at IS NULL OR s.out_at > ?)${staffId ? ' AND s.staff_id = ?' : ''} ORDER BY s.in_at DESC LIMIT ${SHIFT_CAP + 1}`,
		...(staffId ? [end.toISOString(), from.toISOString(), staffId] : [end.toISOString(), from.toISOString()])
	);

/** Shifts removed by an administrator in these dates: kept, never counted, shown with who and why. */
export const removedIn = (ctx: Pick<PageContext, 'db'>, from: Date, end: Date, staffId?: number) =>
	ctx.db.all<Row>(
		`SELECT s.*, st.name, r.name AS remover FROM ${S} s JOIN staff st ON st.id = s.staff_id LEFT JOIN staff r ON r.id = s.removed_by WHERE s.removed_at IS NOT NULL AND s.in_at < ? AND (s.out_at IS NULL OR s.out_at > ?)${staffId ? ' AND s.staff_id = ?' : ''} ORDER BY s.in_at DESC LIMIT 200`,
		...(staffId ? [end.toISOString(), from.toISOString(), staffId] : [end.toISOString(), from.toISOString()])
	);

/** A closed shift over 16 hours that nobody has fixed or explained: likely a forgotten clock-out. */
export const unchecked = (r: { in_at: string; out_at: string | null; edit_reason?: string | null }) =>
	!!r.out_at && !r.edit_reason && new Date(r.out_at).getTime() - new Date(r.in_at).getTime() > LONG_SHIFT_HOURS * 3_600_000;
const FORGOT = 'Forgot to clock out: not counted';
const CHECK_IT = `over ${LONG_SHIFT_HOURS} hours, check it`;

/** Write a shift an administrator fixed (id) or added (id null) for staff member `who`. The same checks for both:
 *  your own shift only when no other administrator exists, times in order and not in the future, a reason, a tick
 *  for a very long shift, and no overlap with another shift of the same person (an open one runs to now). The
 *  overlap is checked and the row written in one transaction. */
export async function writeShift(ctx: PageContext & { form: FormData }, id: number | null, who: number): Promise<Record<string, unknown>> {
	const values = { in_at: str(ctx.form, 'in_at', 20), out_at: str(ctx.form, 'out_at', 20), reason: str(ctx.form, 'reason', 200), long: ctx.form.get('long') === 'yes' ? 'yes' : '' };
	if (who === ctx.staffId) {
		const other = await ctx.db.get(`SELECT 1 AS x FROM staff WHERE role = 'admin' AND removed_at IS NULL AND id <> ?`, ctx.staffId);
		if (other) return { ok: false, message: 'Another administrator changes your own shifts.' };
	}
	const inAt = parseWall(values.in_at, ctx.zone), outAt = values.out_at ? parseWall(values.out_at, ctx.zone) : null;
	if (!inAt) return refuse('Enter when they clocked in.', 'in_at', values);
	if (id === null && !values.out_at) return refuse('Enter when they clocked out.', 'out_at', values);
	if (values.out_at && !outAt) return refuse(id === null ? 'Enter when they clocked out.' : 'Enter when they clocked out, or leave it blank.', 'out_at', values);
	const was = id === null ? undefined : await ctx.db.get<{ forgot_at: string | null }>(`SELECT forgot_at FROM ${S} WHERE id = ?`, id);
	if (was?.forgot_at && !outAt) return refuse('Enter when they clocked out.', 'out_at', values);
	if (outAt && outAt <= inAt) return refuse('Clocked out has to be after clocked in.', 'out_at', values);
	if (outAt && outAt > ctx.now) return refuse('Clocked out can’t be in the future.', 'out_at', values);
	if (inAt > ctx.now) return refuse('Clocked in can’t be in the future.', 'in_at', values);
	const hours = ((outAt ?? ctx.now).getTime() - inAt.getTime()) / 3_600_000;
	if (outAt && hours > LONG_SHIFT_HOURS && !values.long) return refuse(`That is ${hoursText(hours)} in one shift. If it really was, tick “Yes, it really was that long”.`, 'long', values);
	if (!values.reason) return refuse(id === null ? 'Say why it’s added.' : 'Say why it’s changed.', 'reason', values);
	const clash = await ctx.core.transaction(async () => {
		const end = (outAt ?? ctx.now).toISOString();
		const other = await ctx.db.get<{ in_at: string; out_at: string | null }>(
			`SELECT in_at, out_at FROM ${S} WHERE staff_id = ? AND id <> ? AND removed_at IS NULL AND in_at < ? AND (out_at IS NULL OR out_at > ?) ORDER BY in_at LIMIT 1`,
			who, id ?? 0, end, inAt.toISOString()
		);
		if (other) return other;
		if (id === null) await ctx.db.run(
			`INSERT INTO ${S} (staff_id, in_at, out_at, edited_by, edit_reason) VALUES (?, ?, ?, ?, ?)`, who, inAt.toISOString(),
			outAt!.toISOString(), ctx.staffId, values.reason
		);
		else await ctx.db.run(
			`UPDATE ${S} SET in_at = ?, out_at = ?, edited_by = ?, edit_reason = ?, forgot_at = NULL, approved_at = NULL, approved_by = NULL WHERE id = ?`, inAt.toISOString(),
			outAt?.toISOString() ?? null, ctx.staffId, values.reason, id
		);
		return null;
	});
	if (clash) return refuse(
		`That overlaps their shift from ${when(clash.in_at, ctx.zone)}${clash.out_at ? ` to ${when(clash.out_at, ctx.zone)}` : ' (still in)'}. Change one of them so they don’t cover the same time.`,
		'in_at', values
	);
	return { redirect: '/p/time-tracking/hours' };
}

/** Remove a shift an administrator says is wrong: it is kept, marked removed with who, when and
 *  why, and left out of every count and the CSV. A reason is required; your own only when no other administrator exists. */
export async function removeShift(ctx: Pick<PageContext, 'db' | 'staffId' | 'now'>, id: number, reason: string): Promise<Record<string, unknown>> {
	const s = await ctx.db.get<{ staff_id: number; removed_at: string | null }>(`SELECT staff_id, removed_at FROM ${S} WHERE id = ?`, id);
	if (!s) return { ok: false, message: 'That shift isn’t here.' };
	if (s.removed_at) return { ok: false, message: 'That shift is already removed.' };
	if (s.staff_id === ctx.staffId) {
		const other = await ctx.db.get(`SELECT 1 AS x FROM staff WHERE role = 'admin' AND removed_at IS NULL AND id <> ?`, ctx.staffId);
		if (other) return { ok: false, message: 'Another administrator changes your own shifts.' };
	}
	if (!reason.trim()) return refuse('Say why it’s removed.', 'reason');
	// An open shift is closed as it is removed, so the person can clock in again.
	const now = ctx.now.toISOString();
	await ctx.db.run(
		`UPDATE ${S} SET removed_at = ?, removed_by = ?, removed_reason = ?, out_at = CASE WHEN out_at IS NULL THEN (CASE WHEN in_at > ? THEN in_at ELSE ? END) ELSE out_at END WHERE id = ? AND removed_at IS NULL`,
		now, ctx.staffId, reason.trim(), now, now, id
	);
	return { redirect: '/p/time-tracking/hours' };
}

const removedFold = (rows: Row[], zone: string, who: boolean): Block => ({
	type: 'fold', id: 'removed', title: 'Removed shifts', note: `${rows.length}`,
	blocks: [{
		type: 'table', caption: 'Removed shifts', columns: [...(who ? ['Name'] : []), 'In', 'Out', 'Removed', 'By', 'Why'], empty: 'None.',
		rows: rows.map((r) =>
			({ cells: [...(who ? [r.name] : []), when(r.in_at, zone), r.out_at ? when(r.out_at, zone) : '—', r.removed_at ? when(r.removed_at, zone) : '—', r.remover ?? '—', r.removed_reason || '—'] }))
	}]
});

/** The PIN, typed twice. */
const PIN_FIELDS = [
	{ name: 'pin', label: 'A PIN', type: 'text' as const, max: 20, required: true, hint: '4 to 8 digits. Not one you use for anything else.' },
	{ name: 'again', label: 'The same PIN again', type: 'text' as const, max: 20, required: true }
];

const longField = { name: 'long', label: 'Yes, it really was that long', type: 'checkbox' as const, hint: `Needed for a shift over ${LONG_SHIFT_HOURS} hours.` };

const APPROVE = { from: dayBox('from', 'The first day.', true), to: dayBox('to', 'The last day, counted in.', true), staff_id: idBox('who', 'Only this person’s; left out, everybody’s.') };

export const timeTracking: Plugin = withPageApi({
	id: 'time-tracking',
	name: 'Time tracking',
	description: 'Staff clock in and out. Administrators see hours per person for any dates and download them as a spreadsheet.',
	version: 2,
	category: 'People',
	bestFor: ['education', 'higher-ed'],
	icon: 'clock',
	adds: [
		'A Time clock page: clock in and out, your own hours', 'A shared clock for the counter: a number and a PIN each, nobody signs in',
		'Hours per person for any dates, and a CSV (administrators)', 'Fix a shift with a reason (administrators)',
		'Approve hours for the pay run (administrators)'
	],
	migrations: [
		mig('001_shifts', `CREATE TABLE ${S} (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), in_at TEXT NOT NULL, out_at TEXT, note TEXT NOT NULL DEFAULT '', edited_by INTEGER, edit_reason TEXT NOT NULL DEFAULT '', CHECK (out_at IS NULL OR out_at >= in_at));
CREATE UNIQUE INDEX ${S}_one_open ON ${S}(staff_id) WHERE out_at IS NULL;
CREATE INDEX ${S}_when ON ${S}(staff_id, in_at)`),
		// A removed shift is kept and marked, never deleted.
		mig('002_removed', `ALTER TABLE ${S} ADD COLUMN removed_at TEXT;
ALTER TABLE ${S} ADD COLUMN removed_by INTEGER;
ALTER TABLE ${S} ADD COLUMN removed_reason TEXT NOT NULL DEFAULT ''`),
		// forgot_at: ended by itself because nobody clocked out. Its out_at is its in_at, so it counts nothing.
		mig('003_shared', `ALTER TABLE ${S} ADD COLUMN forgot_at TEXT;
CREATE TABLE ${N} (staff_id INTEGER PRIMARY KEY REFERENCES staff(id), number INTEGER NOT NULL UNIQUE, pin TEXT NOT NULL DEFAULT '', set_at TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, wait_until TEXT)`),
		mig('004_approved', `ALTER TABLE ${S} ADD COLUMN approved_at TEXT;
ALTER TABLE ${S} ADD COLUMN approved_by INTEGER`)
	],
	settings: [{
		key: 'forgot_hours', label: 'End a shift nobody clocked out of after (hours)', type: 'number', default: LONG_SHIFT_HOURS,
		hint: 'It isn’t counted until an administrator says when they left. 0 leaves it open.'
	}],
	events: [
		{ type: 'time-tracking.in', label: 'Somebody clocked in', actions: ['clocked_in'] },
		{ type: 'time-tracking.out', label: 'Somebody clocked out', actions: ['clocked_out'] },
		{ type: 'time-tracking.approved', label: 'Somebody’s hours are approved', actions: ['hours_approved'] },
		{ type: 'time-tracking.reopened', label: 'Somebody’s approved hours are opened again', actions: ['hours_reopened'] },
		{ type: 'time-tracking.forgotten', label: 'A shift nobody clocked out of was ended', actions: ['shift_forgotten'] },
		{ type: 'time-tracking.shut', label: 'A number at the shared clock was shut after wrong PINs', actions: ['clock_number_shut'] },
		{ type: 'time-tracking.pin', label: 'Somebody’s PIN for the shared clock was set or cleared', actions: ['clock_pin_set', 'clock_pin_cleared'] }
	],
	apiScopes,
	apiSchemas,
	apiRoutes,
	// The shared clock as a choice on a kiosk's start screen (the Kiosks plugin).
	kioskModes: [{
		key: 'clock', label: 'Clock in or out', icon: 'clock', path: '/p/time-tracking/clock', prompt: 'Type your number and your PIN.',
		description: 'Staff clock in and out with a number and a PIN of their own. Nobody signs in to the app.'
	}],
	homeWidgets,
	provides: { worked, clockedOut },
	dimensions, figures, reports,
	hooks: {
		async tick(ctx) {
			await closeForgotten(ctx);
		},
		async staffHolds(ctx, e) {
			const open = await ctx.db.get<{ in_at: string }>(`SELECT in_at FROM ${S} WHERE staff_id = ? AND out_at IS NULL AND removed_at IS NULL`, e.staffId);
			return [{
				key: 'open', count: open ? 1 : 0, label: open ? `Clock them out: in since ${when(open.in_at, ctx.zone)}` : '', then: 'end',
				href: '/p/time-tracking/hours',
				hint: 'They can’t do it themselves once they are removed. It ends now; fix the time under Hours if they left earlier.'
			}];
		},
		async staffLeaves(ctx, e) {
			const r = await clock({ ...ctx, staffId: e.staffId }, 'out');
			return r.ok ? [r.message.replace('Clocked out', 'They are clocked out')] : [];
		},
		async waiting(ctx) {
			if (ctx.staffRole !== 'admin') return null;
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${S} WHERE forgot_at IS NOT NULL AND removed_at IS NULL`))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'shift nobody clocked out of' : 'shifts nobody clocked out of', href: '/p/time-tracking/hours' } : null;
		}
	},
	menu: [{ label: 'Time clock', href: '/p/time-tracking', group: 'crew', icon: 'clock', sub: [{ label: 'Everyone’s hours', href: '/p/time-tracking/hours' }] }],
	files: {
		hours: {
			admin: true,
			async make(ctx) {
				const { from, to, end } = range(ctx);
				const rows = await shiftsIn(ctx, from, end);
				if (rows.length > SHIFT_CAP) return { filename: 'too-many-shifts.txt', type: 'text/plain', body: `More than ${SHIFT_CAP} shifts in these dates. Download fewer days at a time.\r\n` };
				const lines = [['Name', 'Clocked in', 'Clocked out', 'Hours in these dates', 'Note', 'Changed because', 'Check', 'Approved'].map(csvCell).join(',')];
				for (const r of [...rows].reverse()) lines.push([
					r.name, toWall(new Date(r.in_at), ctx.zone).replace('T', ' '),
					r.forgot_at ? 'forgot to clock out' : r.out_at ? toWall(new Date(r.out_at), ctx.zone).replace('T', ' ') : 'still in',
					r.forgot_at ? 'not counted' : tooShort(r) ? 'under a minute, not counted' : (inRange(r, from, end) / 3_600_000).toFixed(2),
					r.note, r.edit_reason, unchecked(r) ? CHECK_IT : '', r.approved_at ? 'yes' : ''
				].map(csvCell).join(','));
				return { filename: `hours-${toDay(from, ctx.zone)}-to-${toDay(to, ctx.zone)}.csv`, type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		}
	},
	pages: {
		'': {
			async load(ctx) {
				const open = await ctx.db.get<{ in_at: string }>(`SELECT in_at FROM ${S} WHERE staff_id = ? AND out_at IS NULL`, ctx.staffId);
				const from = dayAt(ctx.now, -13, 0, 0, ctx.zone), end = dayAt(ctx.now, 1, 0, 0, ctx.zone);
				const mine = await shiftsIn(ctx, from, end, ctx.staffId);
				const total = hoursOf(mine, from, end).get(ctx.staffId) ?? 0;
				const blocks: Block[] = [
					open ? { type: 'notice', tone: 'ok', title: `Clocked in since ${when(open.in_at, ctx.zone)}` } : { type: 'notice', tone: 'info', title: 'You’re not clocked in' },
					// The note is asked at clock-out, when there is something to say about the shift.
					{
						type: 'form', id: 'clock', action: open ? 'out' : 'in', submit: open ? 'Clock out' : 'Clock in', inline: true,
						fields: open ? [{ name: 'note', label: 'A note on this shift', type: 'text', max: 200, hint: 'What you worked on.' }] : []
					},
					{ type: 'stats', items: [{ label: 'Your hours, last 14 days', value: hoursText(total) }, { label: 'Shifts', value: mine.filter((s) => s.out_at && !tooShort(s)).length }] },
					{
						type: 'table', caption: 'Your shifts, last 14 days', columns: ['In', 'Out', 'Hours', 'Note'], empty: 'None yet.',
						rows: mine.map((s) =>
							({ cells: [
								when(s.in_at, ctx.zone),
								s.forgot_at ? '—' : s.out_at ? when(s.out_at, ctx.zone) : { text: 'Still in', tone: 'ok' as const },
								s.forgot_at
									? { text: FORGOT, tone: 'warn' as const }
									: s.out_at
										? (tooShort(s)
											? { text: 'Under a minute, not counted', tone: 'info' as const }
											: unchecked(s) ? { text: `${hoursText(inRange(s, from, end) / 3_600_000)} • ${CHECK_IT}`, tone: 'warn' as const } : hoursText(inRange(s, from, end) / 3_600_000))
										: '—',
								s.edit_reason ? `${s.note ? s.note + ' • ' : ''}changed: ${s.edit_reason}` : s.note || '—'
							] }))
					}
				];
				const gone = await removedIn(ctx, from, end, ctx.staffId);
				if (gone.length) blocks.push(removedFold(gone, ctx.zone, false));
				const number = await numberOf(ctx, ctx.staffId);
				blocks.push({
					type: 'fold', id: 'shared', title: 'The shared clock', note: number === null ? 'Clock in at the counter without signing in' : `Your number is ${number}`,
					blocks: [
						{ type: 'text', text: `${number === null ? 'Choose a PIN and you get a number. Type both' : 'Type your number and your PIN'} at the clock by the counter to clock in or out.` },
						{ type: 'form', id: 'pin', action: 'pin', submit: number === null ? 'Get my number' : 'Change my PIN', fields: PIN_FIELDS }
					]
				});
				blocks.push({
					type: 'links', head: true,
					items: [{ label: 'Open the shared clock', href: '/p/time-tracking/clock' }, ...(ctx.staffRole === 'admin' ? [{ label: 'Everyone’s hours', href: '/p/time-tracking/hours' }] : [])]
				});
				return { title: 'Time clock', intro: 'Clock in when you start and out when you leave. Only an administrator can change a shift.', blocks };
			},
			actions: {
				in: async (ctx) => await clock(ctx, 'in'),
				out: async (ctx) => await clock(ctx, 'out', str(ctx.form, 'note', 200)),
				async pin(ctx) {
					const pin = str(ctx.form, 'pin', 20), bad = pinProblem(pin, str(ctx.form, 'again', 20));
					if (bad) return refuse(bad, bad.startsWith('The two') ? 'again' : 'pin');
					return { ok: true, message: `Your number is ${await setPin(ctx, ctx.staffId, pin)}. Type it with your PIN at the shared clock.` };
				}
			}
		},
		clock: {
			kiosk: true,
			load: (ctx) => ({ title: 'Clock in or out', program: ctx.program ?? '', locked: !!ctx.kiosk, time: timeOnly(ctx.now, ctx.zone), day: day(ctx.now, ctx.zone), zone: ctx.zone, away: !!ctx.kiosk }),
			actions: {
				async press(ctx) {
					const number = str(ctx.form, 'number', 9);
					const r = await clockByPin(ctx, /^\d+$/.test(number) ? Number(number) : null, str(ctx.form, 'pin', 20));
					return r.ok ? { ok: true, message: r.message, name: r.name, way: r.way, note: r.note } : { ok: false, message: r.message, values: { number } };
				}
			}
		},
		hours: {
			admin: true,
			adminActions: ['add', 'number', 'clear', 'approve', 'reopen'],
			async load(ctx) {
				const { from, to, end } = range(ctx);
				// However long ago: each waits until somebody says when they left.
				const lost = await ctx.db.all<Row>(
					`SELECT s.*, st.name FROM ${S} s JOIN staff st ON st.id = s.staff_id WHERE s.forgot_at IS NOT NULL AND s.removed_at IS NULL ORDER BY s.in_at DESC LIMIT 100`
				);
				const numbers = await ctx.db.all<{ staff_id: number; number: number; pin: string; name: string }>(
					`SELECT n.staff_id, n.number, n.pin, st.name FROM ${N} n JOIN staff st ON st.id = n.staff_id WHERE st.removed_at IS NULL ORDER BY n.number`
				);
				const rows = await shiftsIn(ctx, from, end);
				if (rows.length > SHIFT_CAP)
					return {
						title: 'Hours',
						blocks: [
							{ type: 'notice', tone: 'warn', title: `More than ${SHIFT_CAP} shifts in these dates`, text: 'Choose fewer days so every shift is counted.' },
							{
								type: 'form', id: 'range', action: 'range', submit: 'Show these dates', inline: true, tone: 'quiet',
								fields: [
									{ name: 'from', label: 'From', type: 'date', required: true, value: toDay(from, ctx.zone) },
									{ name: 'to', label: 'To', type: 'date', required: true, value: toDay(to, ctx.zone) }
								]
							}
						]
					};
				const sums = hoursOf(rows, from, end);
				const people = [...new Map(rows.map((r) => [r.staff_id, r.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
				const q = `from=${toDay(from, ctx.zone)}&to=${toDay(to, ctx.zone)}`;
				const open = rows.filter((r) => !r.out_at), days = { from: toDay(from, ctx.zone), to: toDay(to, ctx.zone) };
				const gone = await removedIn(ctx, from, end);
				const long = rows.filter(unchecked);
				return {
					title: 'Hours',
					intro: 'Closed shifts only: an open shift counts once it is clocked out. Changing an approved shift takes its approval off.',
					blocks: [
						{
							type: 'form', id: 'range', action: 'range', submit: 'Show these dates', inline: true, tone: 'quiet',
							fields: [
								{ name: 'from', label: 'From', type: 'date', required: true, value: toDay(from, ctx.zone) },
								{ name: 'to', label: 'To', type: 'date', required: true, value: toDay(to, ctx.zone) }
							]
						},
						{ type: 'links', items: [{ label: 'Download these hours (CSV)', href: `/p/time-tracking/files/hours?${q}` }] },
						...(lost.length
							? [{
								type: 'table' as const, caption: 'Nobody clocked out', people: [0], columns: ['Name', 'Clocked in'],
								rows: lost.map((r) =>
									({
										cells: [r.name, when(r.in_at, ctx.zone)],
										actions: [{ label: 'Say when they left', name: `Say when they left: ${r.name}, ${when(r.in_at, ctx.zone)}`, action: 'go', values: { id: r.id } }]
									}))
							}, { type: 'text' as const, muted: true, text: 'These shifts aren’t counted until you say when they left.' }]
							: []),
						...(long.length
							? [{
								type: 'notice' as const, tone: 'warn' as const,
								title: `${long.length === 1 ? 'A shift is' : `${long.length} shifts are`} over ${LONG_SHIFT_HOURS} hours`,
								text: `Likely a forgotten clock-out: ${long.map((r) => `${r.name}, ${when(r.in_at, ctx.zone)}`).join('; ')}. Fix it under “Every shift in these dates”; until then it counts in full and is marked in the CSV.`
							}]
							: []),
						...(rows.some((r) => r.out_at)
							? [{
								type: 'bars' as const, over: 'time' as const, title: 'Hours worked, over time', unit: ['hour', 'hours'] as [string, string],
								items: spans(from, end, ctx.zone).map((s) =>
									({ label: s.label, say: s.say, value: Math.round(rows.reduce((n, r) => n + (tooShort(r) ? 0 : inRange(r, s.from, s.to)), 0) / 360_000) / 10 }))
							}]
							: []),
						{
							type: 'table', caption: `Hours, ${day(from, ctx.zone)} to ${day(to, ctx.zone)}`, people: [0], columns: ['Name', 'Shifts', 'Hours', 'Approved'],
							empty: 'None in these dates.',
							rows: people.map(([id, name]) => {
								// What an approval of these days counts: shifts that began in them.
								const theirs = rows.filter((r) => r.staff_id === id && r.out_at && !r.forgot_at && r.in_at >= from.toISOString()),
									yes = theirs.filter((r) => r.approved_at).length,
									v = { who: id, ...days };
								return {
									cells: [
										name, rows.filter((r) => r.staff_id === id && r.out_at && !tooShort(r)).length, hoursText(sums.get(id) ?? 0),
										yes && yes === theirs.length ? { text: 'Yes', tone: 'ok' as const } : yes ? `${yes} of ${theirs.length}` : 'Not yet'
									],
									actions: [
										...(yes < theirs.length ? [{ label: 'Approve', action: 'approve', values: v, name: `Approve: ${name}` }] : []),
										...(yes ? [{ label: 'Open again', action: 'reopen', values: v, name: `Open again: ${name}` }] : [])
									]
								};
							})
						},
						...(rows.some((r) => r.out_at && !r.forgot_at && !r.approved_at && r.in_at >= from.toISOString())
							? [{
								type: 'form' as const, id: 'approve', action: 'approve', submit: 'Approve everybody’s hours', tone: 'quiet' as const,
								fields: Object.entries(days).map(([name, value]) => ({ name, label: '', type: 'hidden' as const, value }))
							}]
							: []),
						{
							type: 'fold', id: 'add', title: 'Add a shift', note: 'For someone who forgot to clock in',
							blocks: [{
								type: 'form', id: 'add-shift', action: 'add', submit: 'Add the shift',
								fields: [
									{ name: 'who', label: 'Who', type: 'select', required: true, options: (await ctx.core.staff()).map((p) => ({ value: p.id, label: p.name })) },
									{ name: 'in_at', label: 'Clocked in', type: 'datetime', required: true },
									{ name: 'out_at', label: 'Clocked out', type: 'datetime', required: true },
									{ name: 'reason', label: 'Why it’s added', type: 'text', max: 200, required: true, hint: 'Kept with the shift and shown on their time clock.' },
									longField
								]
							}]
						},
						{
							type: 'table', caption: 'Clocked in now', people: [0], columns: ['Name', 'Since'], empty: 'Nobody.',
							rows: open.map((r) => ({ cells: [r.name, when(r.in_at, ctx.zone)], actions: [{ label: 'Fix', action: 'go', values: { id: r.id } }] }))
						},
						{
							type: 'fold', title: 'Every shift in these dates', note: `${rows.length}`, open: long.length > 0,
							blocks: [{
								type: 'table', caption: 'Shifts', people: [0], columns: ['Name', 'In', 'Out', 'Hours', 'Changed because'], empty: 'None.',
								rows: rows.map((r) =>
									({
										cells: [
											r.name, when(r.in_at, ctx.zone), r.forgot_at ? '—' : r.out_at ? when(r.out_at, ctx.zone) : 'Still in',
											r.forgot_at
												? { text: FORGOT, tone: 'warn' as const }
												: r.out_at
													? (tooShort(r)
														? { text: 'Under a minute, not counted', tone: 'info' as const }
														: unchecked(r) ? { text: `${hoursText(inRange(r, from, end) / 3_600_000)} • ${CHECK_IT}`, tone: 'warn' as const } : hoursText(inRange(r, from, end) / 3_600_000))
													: '—',
											r.edit_reason || '—'
										],
										actions: [{ label: 'Fix', action: 'go', values: { id: r.id } }]
									}))
							}]
						},
						...(gone.length ? [removedFold(gone, ctx.zone, true)] : []),
						{
							type: 'fold', id: 'numbers', title: 'The shared clock', note: numbers.length === 1 ? '1 person has a number' : `${numbers.length} people have a number`,
							blocks: [
								{
									type: 'text',
									text: 'One screen at the counter where everybody clocks in with a number and a PIN. Each person chooses their PIN on their own Time clock page, or you choose one for them here.'
								},
								{
									type: 'table', caption: 'Numbers', people: [0], columns: ['Name', 'Number', 'PIN'], empty: 'Nobody has a number yet.',
									rows: numbers.map((x) =>
										({
											cells: [x.name, x.number, x.pin ? 'Set' : { text: 'None', tone: 'warn' as const }],
											actions: x.pin ? [{ label: 'Clear the PIN', name: `Clear the PIN: ${x.name}`, action: 'clear', values: { who: x.staff_id } }] : []
										}))
								},
								{
									type: 'form', id: 'number', title: 'Choose somebody’s PIN', action: 'number', submit: 'Save their PIN', tone: 'quiet',
									fields: [{ name: 'who', label: 'Whose', type: 'select', required: true, options: (await ctx.core.staff()).map((p) => ({ value: p.id, label: p.name })) }, ...PIN_FIELDS]
								},
								{ type: 'links', items: [{ label: 'Open the shared clock', href: '/p/time-tracking/clock' }] }
							]
						}
					]
				};
			},
			actions: {
				approve: (ctx) => approveHours(ctx, { from: str(ctx.form, 'from', 10), to: str(ctx.form, 'to', 10), staffId: intOf(ctx.form, 'who') }),
				reopen: (ctx) => reopenHours(ctx, { from: str(ctx.form, 'from', 10), to: str(ctx.form, 'to', 10), staffId: intOf(ctx.form, 'who') }),
				async range(ctx) {
					const from = str(ctx.form, 'from', 10), to = str(ctx.form, 'to', 10);
					if (!parseDay(from, ctx.zone) || !parseDay(to, ctx.zone)) return refuse('Choose both dates.', 'from');
					if (to < from) return refuse('“To” is before “From”.', 'to');
					return { redirect: `/p/time-tracking/hours?from=${from}&to=${to}` };
				},
				async number(ctx) {
					const who = intOf(ctx.form, 'who') ?? 0, p = (await ctx.core.staff()).find((x) => x.id === who), values = { who: String(who || '') };
					if (!p) return refuse('Choose whose PIN it is.', 'who', values);
					const pin = str(ctx.form, 'pin', 20), bad = pinProblem(pin, str(ctx.form, 'again', 20));
					if (bad) return refuse(bad, bad.startsWith('The two') ? 'again' : 'pin', values);
					return { ok: true, message: `${p.name}’s number is ${await setPin(ctx, who, pin)}, and the PIN is saved. They can change it on their own Time clock page.` };
				},
				async clear(ctx) {
					return (await clearPin(ctx, intOf(ctx.form, 'who') ?? 0))
						? { ok: true, message: 'The PIN is cleared. They keep their number, and choose a new PIN on their own Time clock page.' }
						: { ok: false, message: 'They have no PIN.' };
				},
				go: async (ctx) => ({ redirect: `/p/time-tracking/edit?id=${intOf(ctx.form, 'id') ?? 0}` }),
				async add(ctx) {
					const who = intOf(ctx.form, 'who') ?? 0;
					if (!(await ctx.core.staff()).some((p) => p.id === who)) return refuse('Choose who it’s for.', 'who', {
						who: str(ctx.form, 'who', 10), in_at: str(ctx.form, 'in_at', 20), out_at: str(ctx.form, 'out_at', 20),
						reason: str(ctx.form, 'reason', 200)
					});
					return await writeShift(ctx, null, who);
				}
			}
		},
		edit: {
			admin: true,
			adminActions: ['save', 'remove'],
			async load(ctx) {
				const s = await ctx.db.get<Row>(`SELECT s.*, st.name FROM ${S} s JOIN staff st ON st.id = s.staff_id WHERE s.id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!s) return { title: 'No such shift', blocks: [{ type: 'notice', tone: 'error', title: 'That shift isn’t here.', action: { label: 'Hours', href: '/p/time-tracking/hours' } }] };
				if (s.removed_at) return {
					title: `${s.name}’s removed shift`,
					blocks: [{
						type: 'notice', tone: 'info', title: `Removed ${when(s.removed_at, ctx.zone)}`,
						text: `Why: ${s.removed_reason || '—'}. It isn’t counted in any hours.`,
						action: { label: 'Hours', href: '/p/time-tracking/hours' }
					}]
				};
				return {
					title: `Fix ${s.name}’s shift`,
					intro: 'The reason is kept with the shift and shows on their time clock. A removed shift is kept too, under “Removed shifts”, and isn’t counted.',
					blocks: [
						{ type: 'links', items: [{ label: 'Back to hours', href: '/p/time-tracking/hours' }] },
						{
							type: 'form', id: 'fix', action: 'save', submit: 'Save the shift',
							fields: [
								{ name: 'id', label: '', type: 'hidden', value: s.id },
								{ name: 'in_at', label: 'Clocked in', type: 'datetime', required: true, value: toWall(new Date(s.in_at), ctx.zone) },
								{
									name: 'out_at', label: 'Clocked out', type: 'datetime',
									value: s.out_at && !s.forgot_at ? toWall(new Date(s.out_at), ctx.zone) : '',
									...(s.forgot_at ? { required: true, hint: 'Nobody clocked out. Ask them when they left.' } : { hint: 'Leave blank while they’re still in.' })
								},
								{ name: 'reason', label: 'Why it’s changed', type: 'text', max: 200, required: true }, longField
							]
						},
						// A shift added for the wrong person, or a double press, can be taken away.
						{
							type: 'fold', id: 'remove', title: 'Remove this shift', note: 'Kept, not counted',
							blocks: [{
								type: 'form', id: 'remove-shift', action: 'remove', submit: 'Remove the shift', tone: 'danger',
								fields: [{ name: 'id', label: '', type: 'hidden', value: s.id }, { name: 'reason', label: 'Why it’s removed', type: 'text', max: 200, required: true }]
							}]
						}
					]
				};
			},
			actions: {
				async save(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const s = await ctx.db.get<{ staff_id: number; removed_at: string | null }>(`SELECT staff_id, removed_at FROM ${S} WHERE id = ?`, id);
					if (!s || s.removed_at) return { ok: false, message: 'That shift isn’t here.' };
					return await writeShift(ctx, id, s.staff_id);
				},
				remove: async (ctx) => await removeShift(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'reason', 200))
			}
		}
	}
}, {
	scope: 'shifts', scopes: [],
	acts: [
		{
			op: 'approveHours', path: '/shifts/approve', page: 'hours', action: 'approve', summary: 'Approve hours', takes: APPROVE, undoes: true,
			description: 'Every finished shift that began in these days. One nobody clocked out of, and one over 16 hours nobody explained, wait until they are fixed.'
		},
		{ op: 'reopenHours', path: '/shifts/reopen', page: 'hours', action: 'reopen', summary: 'Open approved hours again', takes: APPROVE, undoes: true }
	]
});
