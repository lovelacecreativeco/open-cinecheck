// Student workers: each worker's details for the school's paperwork (type, student ID, assignment, dates, most hours
// a week) and their weekly time card from Time tracking's shifts, as a CSV and a PDF to sign on paper.
//
// It needs Time tracking (the shifts, read only) and Staffing schedule (the most hours a week, kept in ONE place:
// staffing's p_staffing_people.max_minutes, read and written here through staffing's own setMax, so both pages show
// and change the same number). The student ID is shown to the worker and administrators only, is never in the audit
// log, and is in no CSV but the administrators' list of workers.
import type { Block, DocumentSpec, FieldBlock, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { csvCell, day, dayAt, intOf, mig, parseDay, refuse, str, timeOnly, toDay, toWall } from '../kit.ts';
import { maxOf, setMax, hoursField } from '../staffing/index.ts';
import { hoursWords } from '../staffing/schedule.ts';
import { DETAIL_WORDS, STATE_WORDS, decimalHours, missingOf, rounded, stateOf, type TimeShift } from './card.ts';

const W = 'p_student_workers_people';
const TT = 'p_time_tracking_shifts';
type Ctx = Pick<PageContext, 'db' | 'core' | 'settings' | 'staffId' | 'staffRole' | 'now' | 'zone' | 'url'>;

export interface Worker { staff_id: number; name: string; kind: string; student_id: string; position: string; assignment_no: string; start_on: string; end_on: string }

const KINDS = 'Work-study, Department-paid';
const listOf = (s: string) => s.split(',').map((k) => k.trim()).filter(Boolean).slice(0, 20);
/** The worker types from the setting; a setting saved empty falls back to the usual two, so the choice is never blank. */
const kindsOf = (ctx: Pick<Ctx, 'settings'>) => { const k = listOf(String(ctx.settings.kinds ?? '')); return k.length ? k : listOf(KINDS); };

/** What this plugin can't work without, in words, or null. */
export async function missingPlugins(ctx: Pick<Ctx, 'core'>): Promise<string[]> {
	const on = await ctx.core.installed();
	return [['time-tracking', 'Time tracking'], ['staffing', 'Staffing schedule']].filter(([id]) => !on.includes(id)).map(([, name]) => name);
}
const needsBlock = (names: string[]): Block =>
	({
		type: 'notice', tone: 'warn', title: `Install ${names.join(' and ')} first`,
		text: 'Student workers reads shifts from Time tracking and keeps the most hours a week with Staffing schedule.',
		action: { label: 'Settings → Plugins', href: '/settings/plugins' }
	});

export const workers = (ctx: Pick<Ctx, 'db'>) =>
	ctx.db.all<Worker>(
		`SELECT w.staff_id, st.name, w.kind, w.student_id, w.position, w.assignment_no, w.start_on, w.end_on FROM ${W} w JOIN staff st ON st.id = w.staff_id WHERE st.removed_at IS NULL ORDER BY lower(st.name)`
	);
export const workerOf = (ctx: Pick<Ctx, 'db'>, id: number) =>
	ctx.db.get<Worker>(
		`SELECT w.staff_id, st.name, w.kind, w.student_id, w.position, w.assignment_no, w.start_on, w.end_on FROM ${W} w JOIN staff st ON st.id = w.staff_id WHERE w.staff_id = ? AND st.removed_at IS NULL`,
		id
	);

/** Mark someone on staff as a student worker (administrators). */
export async function markWorker(ctx: Ctx, who: number): Promise<{ ok: boolean; message: string }> {
	const s = (await ctx.core.staff()).find((p) => p.id === who);
	if (!s) return { ok: false, message: 'Choose someone on staff.' };
	if (await workerOf(ctx, who)) return { ok: false, message: `${s.name} is already a student worker.` };
	await ctx.db.run(`INSERT INTO ${W} (staff_id, updated_at) VALUES (?, ?)`, who, ctx.now.toISOString());
	await ctx.core.audit('student_worker_added', 'staff', who);
	return { ok: true, message: `${s.name} is a student worker. They can fill in their details now.` };
}

const DETAIL_KEYS = ['kind', 'student_id', 'position', 'assignment_no', 'start_on', 'end_on'] as const;

/** A worker's student ID as it may be shown, printed or exported: the end of it only. The column keeps the core's
 *  sealed form ("#k:<keyed hash>:<end>"), never the ID; one an older version kept readable is sealed by the tick. */
export function shownSid(v: string): string {
	if (!v) return '';
	const m = /^#k:[0-9a-f]{64}:([A-Z0-9._/]{0,4})$/.exec(v);
	if (m) return m[1] ? `•••• ${m[1]}` : 'On file';
	return v.length >= 8 ? `•••• ${v.slice(-4)}` : 'On file';
}

/** Save a worker's details: their own, or anyone's for an administrator (who may also set the most hours a week).
 *  The audit entry names which fields changed, never their values. */
export async function saveDetails(ctx: Ctx & { form: FormData }, who: number): Promise<Record<string, unknown>> {
	const admin = ctx.staffRole === 'admin';
	if (who !== ctx.staffId && !admin) return { ok: false, message: 'Only an administrator changes someone else’s details.' };
	const w = await workerOf(ctx, who);
	if (!w) return { ok: false, message: 'They aren’t a student worker.' };
	const v = {
		kind: str(ctx.form, 'kind', 60), student_id: str(ctx.form, 'student_id', 60), position: str(ctx.form, 'position', 120),
		assignment_no: str(ctx.form, 'assignment_no', 40), start_on: str(ctx.form, 'start_on', 10), end_on: str(ctx.form, 'end_on', 10)
	};
	const values: Record<string, string> = { ...v, who: String(who), max: str(ctx.form, 'max', 6) };
	if (v.kind && !kindsOf(ctx).includes(v.kind)) return refuse('Choose a worker type from the list.', 'kind', values);
	// The ID box is left empty to keep the one on file; a typed one is sealed before it is kept (or compared).
	values.student_id = '';
	if (ctx.form.get('clear_sid') === 'yes') v.student_id = '';
	else if (!v.student_id) v.student_id = w.student_id;
	else {
		if (!/^[A-Za-z0-9-]{3,20}$/.test(v.student_id)) return refuse('Student ID number: letters, digits and dashes, 3 to 20 of them.', 'student_id', values);
		const sealed = ctx.core.sealStudentId(v.student_id);
		if (!sealed) return refuse(ctx.core.studentIdsProblem() ?? 'Student ID number: letters, digits and dashes, 3 to 20 of them.', 'student_id', values);
		v.student_id = sealed;
	}
	for (const k of ['start_on', 'end_on'] as const) if (v[k] && !parseDay(v[k], ctx.zone)) return refuse('Use a date.', k, values);
	if (v.start_on && v.end_on && v.end_on < v.start_on) return refuse('The end date is before the start date.', 'end_on', values);
	const max = admin ? hoursField(ctx.form, 'max') : undefined;
	if (Number.isNaN(max)) return refuse('Most hours a week: a number from 0 to 80, or blank.', 'max', values);
	if (admin && max !== undefined && max !== (await maxOf(ctx.db, who))) {
		const r = await setMax(ctx, who, max);
		if (!r.ok) return refuse(r.message, 'max', values);
	}
	const changed = DETAIL_KEYS.filter((k) => (w[k] ?? '') !== v[k]);
	await ctx.db.run(
		`UPDATE ${W} SET kind = ?, student_id = ?, position = ?, assignment_no = ?, start_on = ?, end_on = ?, updated_at = ? WHERE staff_id = ?`,
		v.kind, v.student_id, v.position, v.assignment_no, v.start_on, v.end_on, ctx.now.toISOString(), who
	);
	if (changed.length) await ctx.core.audit('student_worker_saved', 'staff', who, { fields: changed.length, student_id_changed: changed.includes('student_id') });
	return { ok: true, message: who === ctx.staffId ? 'Your details are saved.' : `${w.name}’s details are saved.` };
}

/** The Monday the week of `?week=` starts (this week without one), and the next Monday. */
export function weekOf(ctx: Pick<Ctx, 'url' | 'now' | 'zone'>): { start: Date; end: Date } {
	const d = parseDay(ctx.url.searchParams.get('week'), ctx.zone) ?? dayAt(ctx.now, 0, 0, 0, ctx.zone);
	const [y, m, dd] = toDay(d, ctx.zone).split('-').map(Number);
	const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
	const start = dayAt(d, -((wd + 6) % 7), 0, 0, ctx.zone);
	return { start, end: dayAt(start, 7, 0, 0, ctx.zone) };
}

/** A worker's shifts that started in the week (removed ones never), each with its state and rounded minutes. */
export async function weekFor(ctx: Pick<Ctx, 'db' | 'now'>, who: number, start: Date, end: Date) {
	const rows = await ctx.db.all<TimeShift>(
		`SELECT id, in_at, out_at, edit_reason, forgot_at FROM ${TT} WHERE staff_id = ? AND removed_at IS NULL AND in_at >= ? AND in_at < ? ORDER BY in_at LIMIT 500`,
		who, start.toISOString(), end.toISOString()
	);
	const shifts = rows.map((s) => {
		const state = stateOf(s, ctx.now);
		return { ...s, state, r: state === 'counted' ? rounded({ in_at: s.in_at, out_at: s.out_at! }) : null };
	});
	return { shifts, minutes: shifts.reduce((n, s) => n + (s.r?.minutes ?? 0), 0), flagged: shifts.filter((s) => s.state === 'forgot' || s.state === 'long').length };
}

/** Who a time card is for: the signed-in worker, or any worker for an administrator. */
async function cardWho(ctx: Ctx): Promise<Worker | null> {
	const asked = intOf(ctx.url.searchParams, 'who') ?? ctx.staffId;
	if (asked !== ctx.staffId && ctx.staffRole !== 'admin') return null;
	return (await workerOf(ctx, asked)) ?? null;
}

/** One row per day of the week: its shifts' rounded in and out times and hours (shifts not counted are left off). */
function cardRows(week: Awaited<ReturnType<typeof weekFor>>, start: Date, zone: string): string[][] {
	const rows: string[][] = [];
	for (let i = 0; i < 7; i++) {
		const d0 = dayAt(start, i, 0, 0, zone), d1 = dayAt(start, i + 1, 0, 0, zone);
		const mine = week.shifts.filter((s) => s.r && new Date(s.in_at) >= d0 && new Date(s.in_at) < d1);
		if (!mine.length) rows.push([day(d0, zone), '—', '—', '0.00']);
		for (const s of mine) rows.push([day(d0, zone), timeOnly(s.r!.in, zone), timeOnly(s.r!.out, zone), decimalHours(s.r!.minutes)]);
	}
	return rows;
}

/** A worker's time card for the week, as a document: boxes for their signature and the supervisor's. */
async function cardOf(ctx: Ctx, w: Worker, start: Date, end: Date): Promise<DocumentSpec> {
	const week = await weekFor(ctx, w.staff_id, start, end);
	return {
		kind: 'time-card',
		ref: w.staff_id,
		title: 'Time card',
		number: `Week of ${toDay(start, ctx.zone)}`,
		parties: [
			{ label: 'Student worker', lines: [w.name, ...(w.student_id ? [`Student ID ${shownSid(w.student_id)}`] : []), ...(w.kind ? [w.kind] : [])] },
			{ label: 'Assignment', lines: [w.position || '—', ...(w.assignment_no ? [`Number ${w.assignment_no}`] : [])] }
		],
		facts: [{ label: 'Week', value: `${day(start, ctx.zone)} to ${day(dayAt(start, 6, 0, 0, ctx.zone), ctx.zone)}` }, { label: 'Printed', value: toWall(ctx.now, ctx.zone).replace('T', ' ') }],
		intro: 'Times are rounded to the nearest 15 minutes.',
		table: {
			columns: [{ label: 'Day', width: 2 }, { label: 'In' }, { label: 'Out' }, { label: 'Hours', align: 'right' }],
			rows: cardRows(week, start, ctx.zone), totals: [{ label: 'Total hours', value: decimalHours(week.minutes), strong: true }]
		},
		sections: week.flagged
			? [{ heading: 'Not counted yet', text: `${week.flagged} ${week.flagged === 1 ? 'shift needs' : 'shifts need'} fixing in Time tracking first (a missing clock-out, or over 12 hours).` }]
			: undefined,
		signatures: [{ label: 'Student worker', name: '' }, { label: 'Supervisor', name: '' }]
	};
}

const refusedFile = (why: string) => ({ filename: 'not-available.txt', type: 'text/plain', body: why + '\r\n' });

export const studentWorkers: Plugin = {
	id: 'student-workers',
	name: 'Student workers',
	description: 'Keep each student worker’s details for the school’s paperwork and download their weekly time card, from Time tracking’s shifts.',
	version: 1,
	category: 'People',
	bestFor: ['education', 'higher-ed'],
	icon: 'people',
	adds: [
		'Each worker’s type, student ID, assignment, dates and most hours a week', 'What is left to fill in, per worker (administrators)',
		'Weekly hours, rounded to 15 minutes, flagged shifts set apart', 'A time card per week: PDF to sign, and CSV'
	],
	settings: [{ key: 'kinds', label: 'Worker types', type: 'text', default: KINDS, hint: 'Separated by commas. Each worker is one of them. Left empty, the list is Work-study and Department-paid.' }],
	events: [
		{ type: 'added', label: 'A student worker is added (Student workers plugin)', actions: ['student_worker_added'] },
		{ type: 'removed', label: 'A student worker is removed (Student workers plugin)', actions: ['student_worker_removed'] }
	],
	migrations: [
		mig(
			'001_workers',
			`CREATE TABLE ${W} (staff_id INTEGER PRIMARY KEY REFERENCES staff(id), kind TEXT NOT NULL DEFAULT '', student_id TEXT NOT NULL DEFAULT '', position TEXT NOT NULL DEFAULT '', assignment_no TEXT NOT NULL DEFAULT '', start_on TEXT NOT NULL DEFAULT '', end_on TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)`
		)
	],
	menu: [{ label: 'Student workers', href: '/p/student-workers', group: 'crew', icon: 'hands', sub: [{ label: 'Hours and time cards', href: '/p/student-workers/hours' }] }],
	provides: {
		/** Semesters' list at the end of a term: whose last day is by then, and who can still sign in. */
		async endOfTerm(ctx, args) {
			const to = String((args as { to?: unknown } | null)?.to ?? '');
			return [{ count: (await workers(ctx)).filter((w) => w.end_on && w.end_on <= to).length, label: 'Student workers whose last day is by then', href: '/p/student-workers' }];
		}
	},
	files: {
		/** Every worker's details, the student ID included: administrators only. */
		workers: {
			admin: true,
			async make(ctx) {
				const lines = [['Name', ...Object.values(DETAIL_WORDS), 'To fill in'].map(csvCell).join(',')];
				for (const w of await workers(ctx)) {
					const max = await maxOf(ctx.db, w.staff_id);
					lines.push([
						w.name, w.kind, shownSid(w.student_id), w.position, w.assignment_no, w.start_on, w.end_on,
						max === null ? '' : decimalHours(max), missingOf(w, max).join('; ')
					].map(csvCell).join(','));
				}
				return { filename: 'student-workers.csv', type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		},
		/** A week's time card as a CSV: no student ID in it. */
		timecard: {
			async make(ctx) {
				if ((await missingPlugins(ctx)).length) return refusedFile('Install Time tracking and Staffing schedule first.');
				const w = await cardWho(ctx);
				if (!w) return refusedFile('That time card isn’t yours to download.');
				const { start, end } = weekOf(ctx);
				const week = await weekFor(ctx, w.staff_id, start, end);
				const lines = [['Day', 'In', 'Out', 'Hours'].map(csvCell).join(',')];
				for (const r of cardRows(week, start, ctx.zone)) lines.push(r.map(csvCell).join(','));
				lines.push(['Total', '', '', decimalHours(week.minutes)].map(csvCell).join(','));
				if (week.flagged) lines.push(csvCell(`${week.flagged} flagged ${week.flagged === 1 ? 'shift isn’t' : 'shifts aren’t'} counted until fixed in Time tracking`));
				return { filename: `time-card-${w.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${toDay(start, ctx.zone)}.csv`, type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		},
		/** A week's time card as a PDF with boxes for the worker's and the supervisor's signatures. */
		'timecard-pdf': {
			async make(ctx) {
				if ((await missingPlugins(ctx)).length) return refusedFile('Install Time tracking and Staffing schedule first.');
				const w = await cardWho(ctx);
				if (!w) return refusedFile('That time card isn’t yours to download.');
				const { start, end } = weekOf(ctx);
				const doc = await ctx.core.document(await cardOf(ctx, w, start, end));
				if (!doc.ok) return refusedFile(doc.message);
				return { filename: `time-card-${toDay(start, ctx.zone)}.pdf`, type: 'application/pdf', body: doc.pdf };
			}
		},
		/** Everybody's time cards for the week in one PDF, a page each, to print and hand out. */
		'timecards-pdf': {
			admin: true,
			async make(ctx) {
				if ((await missingPlugins(ctx)).length) return refusedFile('Install Time tracking and Staffing schedule first.');
				const { start, end } = weekOf(ctx), list = await workers(ctx);
				if (!list.length) return refusedFile('No student workers yet.');
				if (!ctx.core.documents) return refusedFile('Update the app to print them all at once.');
				const cards: DocumentSpec[] = [];
				for (const w of list) cards.push(await cardOf(ctx, w, start, end));
				const all = await ctx.core.documents(cards);
				return all.ok ? { filename: `time-cards-${toDay(start, ctx.zone)}.pdf`, type: 'application/pdf', body: all.pdf } : refusedFile(all.message);
			}
		}
	},
	hooks: {
		// Student IDs an older version kept readable: sealed in place (needs SECRET_KEY; until then they stay and the
		// page shows only their end).
		async tick(ctx) {
			const old = await ctx.db.all<{ staff_id: number; student_id: string }>(`SELECT staff_id, student_id FROM ${W} WHERE student_id <> '' AND student_id NOT LIKE '#k:%' LIMIT 200`);
			for (const o of old) {
				const sealed = ctx.core.sealStudentId(o.student_id);
				if (sealed) await ctx.db.run(`UPDATE ${W} SET student_id = ? WHERE staff_id = ?`, sealed, o.staff_id);
			}
		}
	},
	pages: {
		'': {
			adminActions: ['add', 'remove'],
			async load(ctx) {
				const lacking = await missingPlugins(ctx);
				if (lacking.length) return { title: 'Student workers', blocks: [needsBlock(lacking)] };
				const admin = ctx.staffRole === 'admin';
				const asked = admin ? intOf(ctx.url.searchParams, 'who') : null;
				const who = asked ?? ctx.staffId;
				const w = await workerOf(ctx, who);
				const blocks: Block[] = [];
				if (w && (asked || !admin)) {
					const max = await maxOf(ctx.db, who);
					const missing = missingOf(w, max);
					const fields: FieldBlock[] = [
						{ name: 'who', label: '', type: 'hidden', value: who },
						// Every detail is asked for (the page lists the blank ones to fill in), so none is labeled "(optional)",
						// though each can be saved blank and filled in later. The select's one blank choice is the form's own.
						{
							name: 'kind', label: DETAIL_WORDS.kind, type: 'select', optionalText: false, value: w.kind,
							options: kindsOf(ctx).map((k) => ({ value: k, label: k })),
							hint: admin ? 'The list of worker types is set in Settings → Plugins → Student workers.' : undefined
						},
						{
							name: 'student_id', label: DETAIL_WORDS.student_id, type: 'text', optionalText: false, value: '',
							hint: w.student_id
								? `On file: ${shownSid(w.student_id)}. Leave it empty to keep it, or type a new one. It is kept scrambled; only the end of it shows.`
								: 'It is kept scrambled; only the end of it shows, to you and administrators.'
						},
						...(w.student_id ? [{ name: 'clear_sid', label: 'Remove the student ID', type: 'checkbox' as const, value: false }] : []),
						{ name: 'position', label: DETAIL_WORDS.position, type: 'text', max: 120, optionalText: false, value: w.position },
						{ name: 'assignment_no', label: DETAIL_WORDS.assignment_no, type: 'text', max: 40, optionalText: false, value: w.assignment_no },
						{ name: 'start_on', label: DETAIL_WORDS.start_on, type: 'date', optionalText: false, value: w.start_on },
						{ name: 'end_on', label: DETAIL_WORDS.end_on, type: 'date', optionalText: false, value: w.end_on },
						...(admin
							? [{
								name: 'max', label: DETAIL_WORDS.max, type: 'number' as const, optionalText: false as const, min: 0, max: 80,
								value: max === null ? '' : String(max / 60), hint: 'The same number as on the Staffing schedule.'
							}]
							: [])
					];
					blocks.push(
						missing.length ? { type: 'notice', tone: 'warn', title: 'Still to fill in', items: missing } : { type: 'notice', tone: 'ok', title: 'All filled in' },
						...(admin ? [] : [{ type: 'facts' as const, items: [{ label: DETAIL_WORDS.max, value: max === null ? 'Not set yet' : hoursWords(max) }] }]),
						{ type: 'form', id: 'details', action: 'save', submit: 'Save the details', fields },
						{
							type: 'links', style: 'plain',
							items: [
								{ label: 'Hours and time cards', href: `/p/student-workers/hours${who !== ctx.staffId ? `?who=${who}` : ''}` },
								...(admin ? [{ label: 'All student workers', href: '/p/student-workers' }] : [])
							]
						}
					);
					return { title: who === ctx.staffId ? 'Your student worker details' : `${w.name}: student worker details`, blocks };
				}
				if (!admin) return { title: 'Student workers', blocks: [{ type: 'notice', tone: 'info', title: 'You aren’t set up as a student worker', text: 'Ask an administrator to add you.' }] };
				const list = await workers(ctx);
				const staff = (await ctx.core.staff()).filter((s) => !list.some((w) => w.staff_id === s.id));
				const rows = [];
				for (const x of list) {
					const missing = missingOf(x, await maxOf(ctx.db, x.staff_id));
					rows.push({
						cells: [
							{ text: x.name, href: `/p/student-workers?who=${x.staff_id}` }, x.kind || '—', shownSid(x.student_id) || '—',
							missing.length
								? { text: `${missing.length} ${missing.length === 1 ? 'detail' : 'details'} to fill in`, href: `/p/student-workers?who=${x.staff_id}` }
								: { text: 'Nothing', tone: 'ok' as const }
						],
						actions: [{
							label: 'Remove', name: `Remove ${x.name} from student workers`, action: 'remove', values: { who: x.staff_id },
							confirm: `Take ${x.name} off student workers? Their details are deleted; their shifts stay in Time tracking.`,
							tone: 'danger' as const
						}]
					});
				}
				blocks.push(
					{ type: 'table', caption: 'Student workers', people: [0], columns: ['Name', 'Type', 'Student ID', 'To fill in'], tags: [1], empty: 'Nobody yet. Add someone on staff below.', rows },
					{
						type: 'form', id: 'add', title: 'Add a student worker', action: 'add', submit: 'Add', tone: 'quiet',
						fields: [{ name: 'who', label: 'Who on staff', type: 'select', required: true, options: staff.map((s) => ({ value: s.id, label: s.name })) }]
					},
					{
						type: 'links', style: 'plain',
						items: [{ label: 'Hours and time cards', href: '/p/student-workers/hours' }, { label: 'Download every worker’s details (CSV)', href: '/p/student-workers/files/workers' }]
					}
				);
				return { title: 'Student workers', blocks };
			},
			actions: {
				save: async (ctx) => await saveDetails(ctx, intOf(ctx.form, 'who') ?? ctx.staffId),
				add: async (ctx) => await markWorker(ctx, intOf(ctx.form, 'who') ?? 0),
				async remove(ctx) {
					const who = intOf(ctx.form, 'who') ?? 0;
					const r = await ctx.db.run(`DELETE FROM ${W} WHERE staff_id = ?`, who);
					if (!r.changes) return { ok: false, message: 'They aren’t a student worker.' };
					await ctx.core.audit('student_worker_removed', 'staff', who);
					return { ok: true, message: 'Taken off student workers.' };
				}
			}
		},
		hours: {
			async load(ctx) {
				const lacking = await missingPlugins(ctx);
				if (lacking.length) return { title: 'Hours and time cards', blocks: [needsBlock(lacking)] };
				const admin = ctx.staffRole === 'admin';
				const { start, end } = weekOf(ctx);
				const wk = toDay(start, ctx.zone);
				const prev = toDay(dayAt(start, -7, 0, 0, ctx.zone), ctx.zone), next = toDay(end, ctx.zone);
				const asked = intOf(ctx.url.searchParams, 'who');
				const list = admin && !asked ? await workers(ctx) : [await workerOf(ctx, admin && asked ? asked : ctx.staffId)].filter((x): x is Worker => !!x);
				if (!list.length && !admin) return {
					title: 'Hours and time cards',
					blocks: [{ type: 'notice', tone: 'info', title: 'You aren’t set up as a student worker', text: 'Ask an administrator to add you.' }]
				};
				const q = (w: Worker) => `week=${wk}&who=${w.staff_id}`;
				const blocks: Block[] = [
					{
						type: 'links', style: 'choices', label: 'Week',
						items: [
							{ label: 'Week before', href: `/p/student-workers/hours?week=${prev}${asked ? `&who=${asked}` : ''}` },
							{ label: `Week of ${day(start, ctx.zone)}`, href: `/p/student-workers/hours?week=${wk}${asked ? `&who=${asked}` : ''}`, current: true },
							{ label: 'Week after', href: `/p/student-workers/hours?week=${next}${asked ? `&who=${asked}` : ''}` }
						]
					}
				];
				const rows = [];
				const flaggedRows = [];
				const perDay = Array.from({ length: 7 }, (_, i) => dayAt(start, i, 0, 0, ctx.zone));
				const minutes = perDay.map(() => 0);
				for (const w of list) {
					const week = await weekFor(ctx, w.staff_id, start, end);
					rows.push({
						cells: [
							w.name, hoursWords(week.minutes), decimalHours(week.minutes),
							week.flagged ? { text: `${week.flagged} flagged`, tone: 'warn' as const } : '—',
							{ text: 'Time card (PDF)', href: `/p/student-workers/files/timecard-pdf?${q(w)}` },
							{ text: 'CSV', href: `/p/student-workers/files/timecard?${q(w)}` }
						]
					});
					for (const s of week.shifts) if (s.r) minutes[perDay.findLastIndex((d) => d <= new Date(s.in_at))] += s.r.minutes;
					for (const s of week.shifts) if (s.state !== 'counted') flaggedRows.push({
						cells: [
							w.name, `${day(s.in_at, ctx.zone)} ${timeOnly(s.in_at, ctx.zone)}`,
							s.out_at && !s.forgot_at ? `${day(s.out_at, ctx.zone)} ${timeOnly(s.out_at, ctx.zone)}` : '—',
							{ text: STATE_WORDS[s.state as Exclude<typeof s.state, 'counted'>], tone: s.state === 'open' ? ('info' as const) : ('warn' as const) }
						]
					});
				}
				if (minutes.some((m) => m)) blocks.push({
					type: 'bars', over: 'time', title: 'Hours by day', unit: ['hour', 'hours'],
					items: perDay.map((d, i) => ({ label: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: ctx.zone }), say: day(d, ctx.zone), value: Math.round((minutes[i] / 60) * 100) / 100 }))
				});
				blocks.push({
					type: 'table', caption: `Hours, week of ${day(start, ctx.zone)}`,
					people: [0], columns: ['Name', 'Hours', 'Decimal', 'Flagged', 'Time card', 'Spreadsheet'], empty: 'No student workers yet.', rows
				});
				if (admin && list.length > 1) blocks.push({ type: 'links', items: [{ label: `Print all ${list.length} time cards (PDF)`, href: `/p/student-workers/files/timecards-pdf?week=${wk}` }] });
				if (flaggedRows.length) blocks.push({
					type: 'section', title: 'Not counted', note: 'Fixed in Time tracking, they count',
					blocks: [
						{ type: 'table', caption: 'Shifts not counted', people: [0], columns: ['Name', 'In', 'Out', 'Why'], rows: flaggedRows },
						...(admin ? [{ type: 'links' as const, style: 'plain' as const, items: [{ label: 'Fix shifts in Time tracking', href: '/p/time-tracking/hours' }] }] : [])
					]
				});
				blocks.push({ type: 'text', muted: true, text: 'In and out times are rounded to the nearest 15 minutes (7 minutes past goes down, 8 goes up).' });
				return { title: 'Hours and time cards', blocks };
			}
		}
	}
};
