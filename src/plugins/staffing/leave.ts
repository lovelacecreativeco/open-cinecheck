// Time off: somebody asks for days, an administrator says yes or no, and the schedule says which shifts nobody covers
// while they are away. The weekly schedule itself isn't changed: it is the same again once they are back.
import type { Saved as Answer } from '../../lib/types/answers.ts';
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { Block, BusyTime, FieldBlock, HookContext, PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { day, dayAt, intOf, isDay, parseDay, refuse, str, toDay } from '../kit.ts';
import { clock } from './schedule.ts';
export type { Ctx };

export const L = 'p_staffing_leave';
const PEOPLE = 'p_staffing_people', SH = 'p_staffing_shifts';
export const LEAVE = '/p/staffing/leave' as const;
/** The kinds, and whether a day of it comes out of the days somebody has a year. */
export const KINDS = { vacation: 'Vacation', sick: 'Sick', personal: 'Personal', school: 'School or exams', other: 'Something else' } as const;
export type Kind = keyof typeof KINDS;
const STATUS = { asked: 'Waiting', approved: 'Approved', declined: 'Declined', cancelled: 'Taken back' } as const;
/** The longest one request may be. */
const MOST = 366;

export interface Leave {
	id: number; staff_id: number; kind: Kind; from_on: string; to_on: string; note: string; status: keyof typeof STATUS; days: number;
	asked_at: string; decided_at: string | null; decided_by: number | null; answer: string; name: string; decider: string | null
}
const rowsOf = async (ctx: Pick<Ctx, 'db'>, where: string, args: Array<string | number | null> = [], order = 'l.from_on, l.id'): Promise<Leave[]> =>
	(await ctx.db.all<Leave>(
		`SELECT l.*, s.name, d.name AS decider FROM ${L} l JOIN staff s ON s.id = l.staff_id LEFT JOIN staff d ON d.id = l.decided_by WHERE ${where} ORDER BY ${order} LIMIT 500`,
		...args
	))
		.map((r) => ({ ...r, id: Number(r.id), staff_id: Number(r.staff_id), days: Number(r.days) }));
export const leaveOf = async (ctx: Pick<Ctx, 'db'>, id: number) => (await rowsOf(ctx, 'l.id = ?', [id]))[0] as Leave | undefined;

const next = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/** 1 Monday … 7 Sunday. Pure. */
export const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
/** Every day from one to the other, both in. Pure. */
export function daysFrom(from: string, to: string): string[] {
	const out: string[] = [];
	for (let d = from; d <= to && out.length <= MOST; d = next(d)) out.push(d);
	return out;
}
/** How many days it takes: those the schedule has. Pure. */
export const workDays = (from: string, to: string, week: number[]) => daysFrom(from, to).filter((d) => week.includes(weekdayOf(d))).length;
const dayWords = (d: string) => day(`${d}T12:00:00Z`, 'UTC');
/** "Mon, Jun 15 to Fri, Jun 19", or the one day. */
export const spanWords = (l: Pick<Leave, 'from_on' | 'to_on'>) => (l.from_on === l.to_on ? dayWords(l.from_on) : `${dayWords(l.from_on)} to ${dayWords(l.to_on)}`);
const plural = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The published shifts of theirs that fall in it, each with its day. */
export async function shiftsIn(ctx: Pick<Ctx, 'db'>, l: Pick<Leave, 'staff_id' | 'from_on' | 'to_on'>, from = l.from_on): Promise<Array<{ on: string; start: number; end: number; place: string }>> {
	const mine = await ctx.db.all<{ weekday: number; start_min: number; end_min: number; place: string }>(
		`SELECT weekday, start_min, end_min, place FROM ${SH} WHERE staff_id = ? AND published = 1 ORDER BY start_min`, l.staff_id
	);
	return daysFrom(from > l.from_on ? from : l.from_on, l.to_on).flatMap((on) =>
		mine.filter((s) => s.weekday === weekdayOf(on)).map((s) => ({ on, start: s.start_min, end: s.end_min, place: s.place })));
}

/** The days of vacation somebody has in a year, taken and still asked for. `year`: the calendar year. */
export async function balance(ctx: Ctx, staffId: number, year: number, week: number[]): Promise<{ has: number | null; taken: number; asked: number; left: number | null }> {
	const own = await ctx.db.get<{ leave_days: number | null }>(`SELECT leave_days FROM ${PEOPLE} WHERE staff_id = ?`, staffId), all = Number(ctx.settings.leaveDays ?? 0);
	const has = own?.leave_days ?? (all > 0 ? all : null), first = `${year}-01-01`, last = `${year}-12-31`;
	let taken = 0, asked = 0;
	for (const l of await rowsOf(ctx, `l.staff_id = ? AND l.kind = 'vacation' AND l.status IN ('asked', 'approved') AND l.from_on <= ? AND l.to_on >= ?`, [staffId, last, first])) {
		const n = workDays(l.from_on < first ? first : l.from_on, l.to_on > last ? last : l.to_on, week);
		if (l.status === 'approved') taken += n; else asked += n;
	}
	return { has, taken, asked, left: has === null ? null : has - taken };
}
const yearOf = (ctx: Pick<Ctx, 'now' | 'zone'>) => Number(toDay(ctx.now, ctx.zone).slice(0, 4));

const no = (field: string, message: string) => ({ ok: false as const, field, message });
const facts = (l: Pick<Leave, 'staff_id' | 'kind' | 'days'>) => ({ staff: l.staff_id, days: l.days });
const link = (ctx: Pick<Ctx, 'core'>) => (ctx.core.origin() ? `${ctx.core.origin()}/admin${LEAVE}` : '');

/** Asks for days off. `approved`: an administrator writes down what was settled already. */
export async function askLeave(ctx: Ctx, a: { staffId: number; kind: string; from: string; to: string; note: string; approved: boolean }, week: number[]): Promise<Answer> {
	const who = (await ctx.core.staff()).find((s) => s.id === a.staffId);
	if (!who) return no('who', 'Choose someone on staff.');
	if (!Object.hasOwn(KINDS, a.kind)) return no('kind', 'Choose what kind of time off it is.');
	if (!isDay(a.from)) return no('from', 'Choose the first day.');
	if (!isDay(a.to)) return no('to', 'Choose the last day.');
	if (a.to < a.from) return no('to', 'The last day is before the first.');
	if (daysFrom(a.from, a.to).length > MOST) return no('to', 'At most a year at once.');
	const made = await ctx.core.transaction(async () => {
		const other = (await rowsOf(ctx, `l.staff_id = ? AND l.status IN ('asked', 'approved') AND l.from_on <= ? AND l.to_on >= ?`, [a.staffId, a.to, a.from]))[0];
		if (other) return no('from', `${other.status === 'approved' ? 'Off' : 'Asked for'} already: ${spanWords(other)}. Take that back first, or choose other days.`);
		const days = workDays(a.from, a.to, week), at = ctx.now.toISOString();
		const id = Number((await ctx.db.run(
			`INSERT INTO ${L} (staff_id, kind, from_on, to_on, note, status, days, asked_at, decided_at, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			a.staffId, a.kind, a.from, a.to, a.note, a.approved ? 'approved' : 'asked', days, at, a.approved ? at : null, a.approved ? ctx.staffId : null
		)).lastInsertRowid);
		await ctx.core.audit(a.approved ? 'staffing_leave_approved' : 'staffing_leave_asked', 'time_off', id, facts({ staff_id: a.staffId, kind: a.kind as Kind, days }));
		return { ok: true as const, id };
	});
	if (!made.ok) return made;
	const l = (await leaveOf(ctx, made.id))!;
	if (a.approved) await answered(ctx, l);
	else {
		const admins = (await ctx.db.all<{ id: number; email: string }>(`SELECT id, email FROM staff WHERE role = 'admin' AND removed_at IS NULL AND id <> ?`, a.staffId));
		await ctx.core.autoEmail('staffing.leave_asked', {
			to: admins.map((x) => x.email), about: { entity: 'time_off', id: l.id }, data: facts(l),
			values: { name: l.name, days: spanWords(l), kind: KINDS[l.kind].toLowerCase(), note: l.note, shifts: await shiftWords(ctx, l), link: link(ctx) }
		});
		if (admins.length) await ctx.core.notify?.({ staffIds: admins.map((x) => Number(x.id)), title: `${l.name} asks for time off: ${spanWords(l)}`.slice(0, 140), href: LEAVE, kind: 'staffing.leave' });
	}
	return made;
}
const shiftWords = async (ctx: Ctx, l: Leave) => {
	const s = await shiftsIn(ctx, l);
	return s.length ? s.slice(0, 20).map((x) => `- ${dayWords(x.on)}, ${clock(x.start)} to ${clock(x.end)}`).join('\n') : 'No shifts on those days.';
};
/** Tells them what was decided, unless they decided it themselves. */
async function answered(ctx: Ctx, l: Leave): Promise<void> {
	if (l.staff_id === ctx.staffId) return;
	const yes = l.status === 'approved', p = await ctx.db.get<{ email: string }>('SELECT email FROM staff WHERE id = ? AND removed_at IS NULL', l.staff_id);
	await ctx.core.autoEmail('staffing.leave_answered', {
		to: p?.email ? [p.email] : [], about: { entity: 'time_off', id: l.id }, data: facts(l),
		values: { name: l.name.split(' ')[0] || l.name, days: spanWords(l), answer: yes ? 'approved' : 'declined', note: l.answer, link: link(ctx) }
	});
	await ctx.core.notify?.({ staffIds: [l.staff_id], title: `Your time off is ${yes ? 'approved' : 'declined'}: ${spanWords(l)}`.slice(0, 140), href: LEAVE, kind: 'staffing.leave' });
}

/** Says yes or no, once. Nobody but the only administrator answers their own. */
export async function decide(ctx: Ctx, id: number, yes: boolean, words: string): Promise<{ ok: boolean; message: string }> {
	const l = await leaveOf(ctx, id);
	if (!l) return { ok: false, message: 'That request isn’t here.' };
	if (l.staff_id === ctx.staffId
		&& await ctx.db.get(
			`SELECT 1 AS x FROM staff WHERE role = 'admin' AND removed_at IS NULL AND id <> ?`, ctx.staffId
		)) return { ok: false, message: 'Another administrator answers your own request.' };
	const done = await ctx.core.transaction(async () => {
		const r = await ctx.db.run(
			`UPDATE ${L} SET status = ?, decided_at = ?, decided_by = ?, answer = ? WHERE id = ? AND status = 'asked'`,
			yes ? 'approved' : 'declined', ctx.now.toISOString(), ctx.staffId, words, id
		);
		if (r.changes) await ctx.core.audit(yes ? 'staffing_leave_approved' : 'staffing_leave_declined', 'time_off', id, facts(l));
		return r.changes;
	});
	if (!done) return { ok: false, message: `That one is ${STATUS[l.status].toLowerCase()} already.` };
	await answered(ctx, (await leaveOf(ctx, id))!);
	const open = yes ? (await shiftsIn(ctx, l)).length : 0;
	return { ok: true, message: `${yes ? 'Approved' : 'Declined'}: ${l.name}, ${spanWords(l)}.${open ? ` ${open === 1 ? '1 shift needs' : `${open} shifts need`} somebody else.` : ''}` };
}
/** Takes one back: their own before it is over, or anybody's by an administrator. */
export async function cancelLeave(ctx: Ctx, id: number, admin: boolean): Promise<{ ok: boolean; message: string }> {
	const l = await leaveOf(ctx, id);
	if (!l || (l.staff_id !== ctx.staffId && !admin)) return { ok: false, message: 'That request isn’t here.' };
	if (!admin && l.to_on < toDay(ctx.now, ctx.zone)) return { ok: false, message: 'Those days are over. An administrator can take it back.' };
	const r = await ctx.db.run(`UPDATE ${L} SET status = 'cancelled' WHERE id = ? AND status IN ('asked', 'approved')`, id);
	if (!r.changes) return { ok: false, message: `That one is ${STATUS[l.status].toLowerCase()} already.` };
	await ctx.core.audit('staffing_leave_cancelled', 'time_off', id, facts(l));
	return { ok: true, message: `Taken back: ${spanWords(l)}.` };
}

/** Approved time off from today on, with the shifts nobody covers: for the schedule page. */
export async function awayBlocks(ctx: Ctx, placeName: (key: string) => string): Promise<Block[]> {
	const today = toDay(ctx.now, ctx.zone), until = toDay(dayAt(ctx.now, 28, 0, 0, ctx.zone), ctx.zone), rows = [];
	for (const l of await rowsOf(
		ctx, `l.status = 'approved' AND l.to_on >= ? AND l.from_on <= ?`, [today, until]
	)) for (const s of await shiftsIn(ctx, l, today)) if (s.on <= until) rows.push({ ...s, name: l.name });
	rows.sort((a, b) => a.on.localeCompare(b.on) || a.start - b.start);
	return rows.length ? [{
		type: 'section', id: 'away', title: 'Shifts nobody covers', note: 'Somebody is off, in the next four weeks',
		blocks: [{
			type: 'table', first: 10, caption: 'Shifts nobody covers', columns: ['Day', 'From', 'Until', 'Where', 'Usually'],
			rows: rows.map((s) => ({ cells: [dayWords(s.on), clock(s.start), clock(s.end), placeName(s.place), s.name] }))
		}, { type: 'text', muted: true, text: 'The weekly schedule stays as it is. Ask somebody to step in for these days.' }]
	}] : [];
}
/** Who is off between two days, for the Calendar. */
export const awayDays = async (ctx: Ctx, from: string, to: string) =>
	(await rowsOf(ctx, `l.status = 'approved' AND l.to_on >= ? AND l.from_on < ?`, [from, to])).flatMap((l) =>
		daysFrom(l.from_on > from ? l.from_on : from, l.to_on).filter((d) => d < to).map((d) => ({ day: d, what: 'Time off', who: l.name, href: LEAVE, detail: '', status: 'Off' })));
/** Time off and published shifts between two instants, for a plugin that plans people. Never why somebody is off. */
export async function busyBetween(ctx: Pick<HookContext, 'db' | 'zone'>, from: Date, to: Date): Promise<BusyTime[]> {
	const first = toDay(from, ctx.zone), last = toDay(new Date(to.getTime() - 1), ctx.zone), at = (d: string, min: number) => dayAt(parseDay(d, ctx.zone)!, 0, Math.floor(min / 60), min % 60, ctx.zone).toISOString();
	const off = await rowsOf(ctx, `l.status = 'approved' AND s.removed_at IS NULL AND l.to_on >= ? AND l.from_on <= ?`, [first, last]);
	const shifts = await ctx.db.all<{ staff_id: number; weekday: number; start_min: number; end_min: number }>(
		`SELECT h.staff_id, h.weekday, h.start_min, h.end_min FROM ${SH} h JOIN staff s ON s.id = h.staff_id WHERE h.published = 1 AND s.removed_at IS NULL ORDER BY h.start_min, h.id`
	);
	// A plan shows some weeks at once; a year of shifts is nothing anybody looks through.
	const days = shifts.length ? daysFrom(first, last).slice(0, 62) : [];
	return [
		...off.map((l) => ({ staffId: Number(l.staff_id), start: at(l.from_on, 0), end: dayAt(parseDay(l.to_on, ctx.zone)!, 1, 0, 0, ctx.zone).toISOString(), what: 'Time off', off: true, href: LEAVE })),
		...days.flatMap((d) => shifts.filter((x) => Number(x.weekday) === weekdayOf(d) && !off.some((l) => Number(l.staff_id) === Number(x.staff_id) && l.from_on <= d && l.to_on >= d))
			.map((x) => ({ staffId: Number(x.staff_id), start: at(d, Number(x.start_min)), end: at(d, Number(x.end_min)), what: 'Shift', href: '/p/staffing/schedule' })))
	];
}
export const waitingFor = async (db: HookContext['db']) =>
	Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${L} l JOIN staff s ON s.id = l.staff_id WHERE l.status = 'asked' AND s.removed_at IS NULL`))!.n);

const askFields = async (ctx: PageContext, admin: boolean): Promise<FieldBlock[]> => [
	...(admin ? [{ name: 'who', label: 'Who', type: 'select' as const, required: true, value: ctx.staffId, options: (await ctx.core.staff()).map((s) => ({ value: s.id, label: s.name })) }] : []),
	{ name: 'from', label: 'First day', type: 'date', required: true }, { name: 'to', label: 'Last day', type: 'date', hint: 'Leave blank for one day.' },
	{ name: 'kind', label: 'What for', type: 'select', value: 'vacation', options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) },
	{ name: 'note', label: 'Note', type: 'text', max: 300, hint: 'Only administrators read it.' },
	...(admin ? [{ name: 'approved', label: 'It is settled: approve it now', type: 'checkbox' as const }] : [])
];
const badge = (l: Leave) => ({ text: STATUS[l.status], tone: l.status === 'approved' ? 'ok' as const : l.status === 'declined' ? 'warn' as const : 'info' as const });

/** The Time off page. `week`: the days the schedule has. */
export const leavePage = (week: (ctx: Pick<Ctx, 'settings'>) => number[]): PluginPage => ({
	adminActions: ['approve', 'decline', 'allow'],
	async load(ctx) {
		const admin = ctx.staffRole === 'admin', today = toDay(ctx.now, ctx.zone), year = yearOf(ctx), w = week(ctx);
		const mine = await rowsOf(ctx, 'l.staff_id = ?', [ctx.staffId], 'l.from_on DESC, l.id DESC'), b = await balance(ctx, ctx.staffId, year, w);
		const ask = admin ? await rowsOf(ctx, `l.status = 'asked' AND s.removed_at IS NULL`) : [], ahead = await rowsOf(ctx, `l.status = 'approved' AND l.to_on >= ? AND s.removed_at IS NULL`, [today]);
		const asks = await Promise.all(
			ask.map(async (l) => ({ l, open: (await shiftsIn(ctx, l)).length, b: l.kind === 'vacation' ? await balance(ctx, l.staff_id, Number(l.from_on.slice(0, 4)), w) : null }))
		);
		const back = (l: Leave) => (['asked', 'approved'].includes(l.status) && (admin || l.to_on >= today)
			? [{ label: 'Take back', action: 'cancel', values: { id: l.id }, name: `Take back: ${l.name}, ${spanWords(l)}`, confirm: `Take back ${spanWords(l)}?` }] : []);
		const people = admin ? await Promise.all((await ctx.core.staff()).map(async (s) => ({ s, b: await balance(ctx, s.id, year, w) }))) : [];
		return {
			title: 'Time off', intro: 'Ask for days off here. An administrator answers, and the schedule says which shifts need somebody else.',
			blocks: [
				...(b.has !== null
					? [{
						type: 'stats' as const,
						items: [{ label: `Vacation days left in ${year}`, value: b.left! }, { label: 'Taken or approved', value: b.taken }, ...(b.asked ? [{ label: 'Waiting', value: b.asked }] : [])]
					}]
					: []),
				...(asks.length ? [{
					type: 'table' as const, caption: 'Waiting for an answer', columns: ['Who', 'When', 'What for', 'Note', 'Shifts'],
					rows: asks.map(({ l, open, b: x }) => ({
						cells: [
							l.name, { text: spanWords(l), note: plural(l.days) },
							{ text: KINDS[l.kind], ...(x && x.left !== null ? { note: `${plural(Math.max(0, x.left))} left` } : {}) }, l.note || '—',
							open ? { text: `${open} to cover`, tone: 'warn' as const } : 'None'
						],
						actions: [
							{ label: 'Approve', action: 'approve', values: { id: l.id }, name: `Approve: ${l.name}, ${spanWords(l)}` },
							{ label: 'Decline', action: 'decline', values: { id: l.id }, name: `Decline: ${l.name}, ${spanWords(l)}`, tone: 'danger' as const }
						]
					}))
				}] : []),
				{
					type: 'fold', id: 'ask', title: admin ? 'Ask for time off, or write some down' : 'Ask for time off', open: !admin && !mine.length,
					blocks: [{ type: 'form', id: 'ask-form', action: 'ask', submit: admin ? 'Save it' : 'Ask', fields: await askFields(ctx, admin) }]
				},
				{
					type: 'table', first: 10, caption: 'Yours', columns: ['When', 'What for', 'Answer'], empty: 'None yet.',
					rows: mine.map((l) => ({ cells: [{ text: spanWords(l), note: plural(l.days) }, KINDS[l.kind], { ...badge(l), ...(l.answer ? { note: l.answer } : {}) }], actions: back(l) }))
				},
				// Who is away is everybody's business; why is not.
				{
					type: 'table', first: 10, caption: 'Who is off', columns: ['Who', 'When', ...(admin ? ['What for'] : [])],
					empty: 'Nobody, from today on.',
					rows: ahead.map((l) => ({ cells: [l.name, spanWords(l), ...(admin ? [KINDS[l.kind]] : [])], actions: admin ? back(l) : [] }))
				},
				...(admin ? [{
					type: 'fold' as const, id: 'days', title: 'Vacation days a year', note: Number(ctx.settings.leaveDays ?? 0) > 0
						? `${ctx.settings.leaveDays} unless set for somebody`
						: 'Not counted unless set for somebody',
					blocks: [
						{
							type: 'table' as const, first: 10, caption: `Vacation in ${year}`,
							people: [0], columns: ['Name', 'Days a year', 'Taken or approved', 'Left'],
							rows: people.map(({ s, b: x }) => ({ cells: [s.name, x.has ?? '—', x.taken, x.left === null ? '—' : x.left < 0 ? { text: x.left, tone: 'warn' as const } : x.left] }))
						},
						{ type: 'form' as const, id: 'allow-form', action: 'allow', submit: 'Save', tone: 'quiet' as const, title: 'Set somebody’s days', fields: [
							{ name: 'who', label: 'Who', type: 'select' as const, required: true, options: people.map(({ s }) => ({ value: s.id, label: s.name })) },
							{ name: 'days', label: 'Days a year', type: 'number' as const, min: 0, max: 366, hint: 'Leave blank for the usual number, under Settings, Plugins, Staffing schedule.' }
						] }
					]
				}] : [])
			]
		};
	},
	actions: {
		async ask(ctx) {
			const admin = ctx.staffRole === 'admin',
				who = intOf(ctx.form, 'who') ?? ctx.staffId,
				from = str(ctx.form, 'from', 10),
				values = Object.fromEntries(['who', 'from', 'to', 'kind', 'note', 'approved'].map((k) => [k, String(ctx.form.get(k) ?? '')]));
			if (who !== ctx.staffId && !admin) return { ok: false, message: 'Only an administrator writes down somebody else’s time off.' };
			const approved = admin && ctx.form.get('approved') === 'yes';
			const r = await askLeave(ctx, { staffId: who, kind: str(ctx.form, 'kind', 20) || 'vacation', from, to: str(ctx.form, 'to', 10) || from, note: str(ctx.form, 'note', 300), approved }, week(ctx));
			return r.ok ? { ok: true, message: approved ? 'Saved, and approved.' : 'Asked. You are told when it is answered.', id: r.id } : refuse(r.message, r.field, values);
		},
		approve: (ctx) => decide(ctx, intOf(ctx.form, 'id') ?? 0, true, str(ctx.form, 'answer', 300)),
		decline: (ctx) => decide(ctx, intOf(ctx.form, 'id') ?? 0, false, str(ctx.form, 'answer', 300)),
		cancel: (ctx) => cancelLeave(ctx, intOf(ctx.form, 'id') ?? 0, ctx.staffRole === 'admin'),
		async allow(ctx) {
			const who = (await ctx.core.staff()).find((s) => s.id === intOf(ctx.form, 'who')),
				typed = str(ctx.form, 'days', 5),
				n = typed ? Number(typed) : null,
				values = { who: str(ctx.form, 'who', 10), days: typed };
			if (!who) return refuse('Choose someone on staff.', 'who', values);
			if (n !== null && !(n >= 0 && n <= 366 && Number.isInteger(n))) return refuse('Days a year: a whole number from 0 to 366, or blank.', 'days', values);
			const at = ctx.now.toISOString();
			if (!(await ctx.db.run(`UPDATE ${PEOPLE} SET leave_days = ?, updated_at = ? WHERE staff_id = ?`, n, at, who.id)).changes) await ctx.db.run(
				`INSERT INTO ${PEOPLE} (staff_id, leave_days, updated_at) VALUES (?, ?, ?)`, who.id, n, at
			);
			await ctx.core.audit('staffing_leave_days_set', 'staff', who.id, { days: n ?? -1 });
			return { ok: true, message: n === null ? `${who.name} has the usual number of days.` : `${who.name} has ${plural(n)} a year.` };
		}
	}
});
