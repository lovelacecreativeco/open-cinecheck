// Tasks: something to do, whose it is, the day it is due and the record it is about. Pure rules and the table.
import type { Saved as Answer } from '../../lib/types/answers.ts';
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { madeOf, recordThere } from '../about-records.ts';
import { isDay, mig, toDay } from '../kit.ts';
export type { Ctx };

export const ID = 'tasks';
export const T = 'p_tasks_tasks';
export const HOME = `/p/${ID}` as const;
/** The longest title and notes, and how many days a finished one is kept. */
export const TITLE = 160, NOTES = 2000, KEEP = 365;
/** How often one comes back. */
export const REPEATS = { '': 'Once', day: 'Every day', weekdays: 'Monday to Friday', week: 'Every week', month: 'Every month' } as const;
export type Repeat = keyof typeof REPEATS;

export const migrations = [mig('001_tasks', `CREATE TABLE ${T} (
	id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due_on TEXT, repeats TEXT NOT NULL DEFAULT '',
	staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL, about_kind TEXT NOT NULL DEFAULT '', about_id INTEGER,
	created_at TEXT NOT NULL, created_by INTEGER, done_at TEXT, done_by INTEGER, told TEXT, made TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ${T}_open ON ${T}(done_at, due_on);
CREATE INDEX ${T}_about ON ${T}(about_kind, about_id)`)];

export interface Task {
	id: number; title: string; notes: string; due_on: string | null; repeats: Repeat; staff_id: number | null; about_kind: string;
	about_id: number | null; created_at: string; created_by: number | null; done_at: string | null; done_by: number | null;
	told: string | null; who: string | null; maker: string | null; doer: string | null
}
const SELECT = `SELECT t.*, w.name AS who, m.name AS maker, d.name AS doer FROM ${T} t LEFT JOIN staff w ON w.id = t.staff_id
	LEFT JOIN staff m ON m.id = t.created_by LEFT JOIN staff d ON d.id = t.done_by`;
const tidy = (t: Task): Task => ({ ...t, id: Number(t.id), staff_id: t.staff_id === null ? null : Number(t.staff_id), about_id: t.about_id === null ? null : Number(t.about_id) });
/** Those that fit, the soonest due first; with no day last. */
export const tasksWhere = async (db: PluginDb, where: string, args: Array<string | number | null> = [], most = 1000): Promise<Task[]> =>
	(await db.all<Task>(`${SELECT} WHERE ${where} ORDER BY t.due_on IS NULL, t.due_on, t.id LIMIT ?`, ...args, most)).map(tidy);
export const taskOf = async (db: PluginDb, id: number): Promise<Task | undefined> => (await tasksWhere(db, 't.id = ?', [id], 1))[0];
/** What is still to do about one record. */
export const about = (db: PluginDb, kind: string, id: number) => tasksWhere(db, 't.done_at IS NULL AND t.about_kind = ? AND t.about_id = ?', [kind, id], 50);

/**
 * The next day one that repeats is due: after the day it was due and after today, so one that was let slip comes back
 * once and not for every day that went by. Pure. The 31st is the last day of a shorter month.
 * @param from The day it was due (YYYY-MM-DD), or the day it was done when it had none.
 */
export function nextDay(repeats: Repeat, from: string, today: string): string | null {
	if (!repeats) return null;
	const [y, m, d] = from.split('-').map(Number), iso = (t: Date) => t.toISOString().slice(0, 10);
	const step = (n: number) => {
		if (repeats === 'month') { const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)))); }
		return iso(new Date(Date.UTC(y, m - 1, d + n * (repeats === 'week' ? 7 : 1))));
	};
	for (let n = 1; n < 4000; n++) {
		const next = step(n), day = new Date(`${next}T12:00:00Z`).getUTCDay();
		if (next > today && !(repeats === 'weekdays' && (day === 0 || day === 6))) return next;
	}
	return null;
}

/** What a task says, as a form or a program sends it. */
export interface Said { title: string; notes: string; due_on: string | null; repeats: Repeat; staff_id: number | null; about_kind: string; about_id: number | null }
const no = (field: string, message: string) => ({ ok: false as const, field, message });

async function wrong(ctx: Ctx, s: Said, was?: Task): Promise<Extract<Answer, { ok: false }> | null> {
	if (!s.title) return no('title', 'Say what is to be done.');
	if (s.due_on !== null && !isDay(s.due_on)) return no('due_on', 'Choose a day.');
	if (!Object.hasOwn(REPEATS, s.repeats)) return no('repeats', 'Choose how often.');
	if (s.repeats && !s.due_on) return no('due_on', 'One that comes back needs the day it is due first.');
	// Somebody who has left keeps what was theirs, until it is given on.
	if (s.staff_id !== null && s.staff_id !== was?.staff_id && !(await ctx.core.staff()).some((x) => x.id === s.staff_id)) return no('staff_id', 'Nobody on the staff has that number.');
	if (!s.about_kind && s.about_id && !was) return no('about', 'Say what kind of record that number is of.');
	if (s.about_kind) {
		const page = ((await ctx.core.recordPages?.()) ?? []).some((p) => p.kind === s.about_kind);
		if ((!page && s.about_kind !== was?.about_kind) || !s.about_id) return no('about', 'There is no page of that kind here.');
		if ((s.about_kind !== was?.about_kind || s.about_id !== was?.about_id) && !(await recordThere(ctx, s.about_kind, s.about_id))) return no('about', 'No record of that kind has that number.');
	}
	return null;
}
/** Under the bell of whoever got it, unless they gave it to themselves. */
const hand = async (ctx: Ctx, id: number, s: Said) => {
	if (s.staff_id !== null && s.staff_id !== ctx.staffId) await ctx.core.notify?.({
		staffIds: [s.staff_id], title: `For you: ${s.title}`.slice(0, 140), href: `${HOME}/task?id=${id}`, kind: `${ID}.given`
	});
};
const facts = (s: Pick<Said, 'staff_id' | 'about_kind' | 'about_id'>) =>
	({ ...(s.staff_id ? { staff: s.staff_id } : {}), ...(s.about_kind === 'booking' && s.about_id ? { booking: s.about_id } : {}) });

/** Writes one down. */
export async function addTask(ctx: Ctx, s: Said): Promise<Answer> {
	const bad = await wrong(ctx, s);
	if (bad) return bad;
	const id = Number((await ctx.db.run(
		`INSERT INTO ${T} (title, notes, due_on, repeats, staff_id, about_kind, about_id, created_at, created_by, made) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		s.title, s.notes, s.due_on, s.repeats, s.staff_id, s.about_kind, s.about_kind ? s.about_id : null, ctx.now.toISOString(), ctx.staffId,
		s.about_id ? await madeOf(ctx.db, s.about_kind, s.about_id) : ''
	)).lastInsertRowid);
	await ctx.core.audit('task_added', 'task', id, facts(s));
	await hand(ctx, id, s);
	return { ok: true, id };
}
/** Changes one. Saying the same again changes nothing and is not written down. */
export async function changeTask(ctx: Ctx, id: number, s: Said): Promise<Answer> {
	const was = await taskOf(ctx.db, id);
	if (!was) return no('', 'That task isn’t here any more.');
	const bad = await wrong(ctx, s, was);
	if (bad) return bad;
	if (!s.about_kind) s.about_id = null;
	const keys = ['title', 'notes', 'due_on', 'repeats', 'staff_id', 'about_kind', 'about_id'] as const;
	if (keys.every((k) => (was[k] ?? null) === (s[k] ?? null))) return { ok: true, id };
	await ctx.db.run(
		`UPDATE ${T} SET title = ?, notes = ?, due_on = ?, repeats = ?, staff_id = ?, about_kind = ?, about_id = ?, made = ? WHERE id = ?`,
		s.title, s.notes, s.due_on, s.repeats, s.staff_id, s.about_kind, s.about_id, s.about_id ? await madeOf(ctx.db, s.about_kind, s.about_id) : '', id
	);
	await ctx.core.audit('task_changed', 'task', id, facts(s));
	if (s.staff_id !== was.staff_id) await hand(ctx, id, s);
	return { ok: true, id };
}
/** Ticks one done, once. One that repeats leaves the next in its place: `next` is that one. */
export async function finishTask(ctx: Ctx, id: number): Promise<{ ok: true; next: Task | null } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const t = await taskOf(ctx.db, id);
		if (!t) return { ok: false as const, message: 'That task isn’t here any more.' };
		const r = await ctx.db.run(`UPDATE ${T} SET done_at = ?, done_by = ? WHERE id = ? AND done_at IS NULL`, ctx.now.toISOString(), ctx.staffId, id);
		if (!r.changes) return { ok: false as const, message: 'That one is done already.' };
		await ctx.core.audit('task_done', 'task', id, facts(t));
		const today = toDay(ctx.now, ctx.zone), due = nextDay(t.repeats, t.due_on ?? today, today);
		if (!due) return { ok: true as const, next: null };
		const next = Number((await ctx.db.run(
			`INSERT INTO ${T} (title, notes, due_on, repeats, staff_id, about_kind, about_id, created_at, created_by, made) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT made FROM ${T} WHERE id = ?))`,
			t.title, t.notes, due, t.repeats, t.staff_id, t.about_kind, t.about_id, ctx.now.toISOString(), t.created_by, t.id
		)).lastInsertRowid);
		return { ok: true as const, next: (await taskOf(ctx.db, next))! };
	});
}
/** Opens one again. The next of one that repeats stays: it is a day of its own. */
export async function reopenTask(ctx: Ctx, id: number): Promise<{ ok: true } | { ok: false; message: string }> {
	const r = await ctx.db.run(`UPDATE ${T} SET done_at = NULL, done_by = NULL WHERE id = ? AND done_at IS NOT NULL`, id);
	if (!r.changes) return { ok: false, message: 'That one isn’t done.' };
	await ctx.core.audit('task_reopened', 'task', id, {});
	return { ok: true };
}
/** Takes one away for good: whoever wrote it, whose it is, or an administrator. A key may, by its scope. */
export async function removeTask(ctx: Ctx, id: number): Promise<{ ok: true } | { ok: false; message: string }> {
	const t = await taskOf(ctx.db, id);
	if (!t) return { ok: false, message: 'That task isn’t here any more.' };
	const theirs = ctx.staffId === null || t.created_by === ctx.staffId || t.staff_id === ctx.staffId;
	if (!theirs && !(await ctx.core.staff()).some((s) => s.id === ctx.staffId && s.role === 'admin')) return {
		ok: false, message: 'Only whoever wrote it, whose it is, or an administrator removes it. You can tick it done.'
	};
	await ctx.db.run(`DELETE FROM ${T} WHERE id = ?`, id);
	await ctx.core.audit('task_removed', 'task', id, facts(t));
	return { ok: true };
}

/**
 * The day has come: the event, the bell and, if switched on, an email, once for each day a task is due. Asked each minute;
 * one that is written down late in the day is said at once.
 * @returns How many were said.
 */
export async function sayDue(ctx: HookContext): Promise<number> {
	const today = toDay(ctx.now, ctx.zone), staff = await ctx.core.staff();
	let said = 0;
	for (const t of await tasksWhere(ctx.db, 't.done_at IS NULL AND t.due_on <= ? AND (t.told IS NULL OR t.told <> t.due_on)', [today], 200)) {
		const who = staff.find((s) => s.id === t.staff_id), mail = who ? await ctx.db.get<{ email: string }>('SELECT email FROM staff WHERE id = ?', who.id) : undefined;
		const r = await ctx.core.autoEmail(`${ID}.due`, {
			to: mail?.email ? [mail.email] : [], once: `${t.id}:${t.due_on}`, kind: 'task_due', about: { entity: 'task', id: t.id },
			data: facts(t), values: { name: who?.name ?? '', task: t.title, notes: t.notes }
		});
		if (r.did === 'refused' || r.did === 'unknown') continue;
		if (who) await ctx.core.notify?.({ staffIds: [who.id], title: `Due today: ${t.title}`.slice(0, 140), href: `${HOME}/task?id=${t.id}`, kind: `${ID}.due` });
		await ctx.db.run(`UPDATE ${T} SET told = due_on WHERE id = ?`, t.id);
		said++;
	}
	return said;
}
