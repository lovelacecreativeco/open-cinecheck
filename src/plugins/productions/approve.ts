// A production’s request: its number, who may decide it, its questions, sending it, approving it and taking that back.
import { randomInt } from 'node:crypto';
import type { HookContext, PageContext } from '../../lib/plugin-api.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { intOf, kept, parseDay, refuse, str } from '../kit.ts';
import { flagsOf, KINDS, readAnswers, type Answers, type Flag, type Kind, type Question } from './form.ts';

export const P = 'p_productions_items';
export const L = 'p_productions_links';
export const Q = 'p_productions_questions';
export const A = 'p_productions_approvals';
export const M = 'p_productions_meta';

export interface Prod {
	id: number; title: string; borrower_id: number; borrower: string; starts_on: string | null; ends_on: string | null; about: string;
	status: string; number: string | null; note: string; created_by: number | null; created_at: string; answers?: string; form?: string;
	scenes?: string; flags?: string; class_id?: number | null; class_name?: string; crew?: string
}
export interface Scene { name: string; answers: Answers }
export interface Crew { id?: number; name: string }
export type Ctx = Pick<PageContext, 'db' | 'core' | 'staffId' | 'now' | 'settings' | 'staffRole' | 'can'>;

export const json = <T>(v: string | undefined | null, fallback: T): T => {
	try {
		const x = JSON.parse(v || '');
		return x && typeof x === 'object' ? (x as T) : fallback;
	} catch {
		return fallback;
	}
};

/** A new number: the prefix, the year and four random digits ("P-26-4817"). Never in sequence; unique by index. */
export async function newNumber(db: PageContext['db'], prefix: string, now: Date): Promise<string> {
	const p = (prefix || 'P').replace(/[^A-Za-z0-9]/g, '').slice(0, 6) || 'P';
	for (let i = 0; i < 50; i++) {
		const n = `${p}-${String(now.getUTCFullYear()).slice(2)}-${String(randomInt(0, 10000)).padStart(4, '0')}`;
		if (!(await db.get(`SELECT 1 AS x FROM ${P} WHERE number = ?`, n))) return n;
	}
	throw new Error('No production number free: change the prefix.');
}

/** Who decides on a production, read from the setting and (with Class rosters) its class's instructor. `staff` is
 *  the one staff account that may decide besides administrators, or null for anyone who approves productions. */
export async function approverRule(
	ctx: Pick<PageContext, 'db' | 'core' | 'settings'>, p: Pick<Prod, 'class_id' | 'class_name' | 'flags'> & { created_by?: number | null }
): Promise<{ who: string; staff: number | null; needs: number; note?: string; alone?: boolean }> {
	const r = await ruleOf(ctx, p);
	if (!p.created_by) return r;
	// The sender never approves their own while someone else can. In a program where nobody else can (one teacher,
	// who enters every production for their students), the sender may, after the same review; and two approvals
	// can't be asked of fewer people than there are.
	const perm = '%"productions.approve"%';
	const others = Number(
		(await ctx.db.get<{ n: number }>(
			`SELECT count(*) AS n FROM staff s LEFT JOIN roles r ON r.id = s.role_id AND r.removed_at IS NULL
			 WHERE s.removed_at IS NULL AND s.id <> ? AND (s.role = 'admin' OR s.id = ? OR ((? = 1 OR ? = 2) AND r.permissions LIKE ?))`,
			p.created_by, r.staff ?? 0, r.staff === null ? 1 : 0, r.needs, perm
		))?.n ?? 0
	);
	if (others === 0) return { ...r, needs: 1, alone: true, who: `${r.who.replace(/, and one more approver$/, '')} (nobody else can approve, so the sender can)` };
	// The sender is never one of them, so two approvals need two people besides the sender.
	if (r.needs > others) return {
		...r, needs: others, who: r.who.replace(/, and one more approver$/, ''),
		note: [r.note, 'A flagged production asks for two approvals, but only one person besides the sender can approve, so one is enough.'].filter(Boolean).join(' ')
	};
	return r;
}

async function ruleOf(
	ctx: Pick<PageContext, 'db' | 'core' | 'settings'>, p: Pick<Prod, 'class_id' | 'class_name' | 'flags'>
): Promise<{ who: string; staff: number | null; needs: number; note?: string; alone?: boolean }> {
	const flagged = json<Flag[]>(p.flags, []).length > 0;
	const needs = flagged && ctx.settings.twoForFlagged === true ? 2 : 1;
	const any = 'Administrators and anyone whose role has Approve productions';
	if (ctx.settings.approvers !== 'instructor') return { who: any, staff: null, needs };
	if (!p.class_id) return { who: any, staff: null, needs, note: 'It names no class, so anyone who approves productions decides.' };
	const classes = await ctx.core.use?.<Array<{ id: number; name: string; instructor: string }>>('rosters', 'classes');
	if (!classes) return { who: any, staff: null, needs, note: 'Class rosters is off, so anyone who approves productions decides.' };
	const c = classes.find((x) => x.id === p.class_id);
	if (!c?.instructor) return { who: any, staff: null, needs, note: `${p.class_name || 'Its class'} has no instructor on file, so anyone who approves productions decides.` };
	const s = await ctx.db.get<{ id: number; name: string }>(
		`SELECT id, name FROM staff WHERE removed_at IS NULL AND (lower(name) = lower(?) OR lower(email) = lower(?)) ORDER BY id LIMIT 1`,
		c.instructor, c.instructor
	);
	if (!s) return { who: any, staff: null, needs, note: `No staff account is named ${c.instructor} (the instructor of ${c.name}), so anyone who approves productions decides.` };
	return { who: `${s.name}, the instructor of ${c.name}${needs === 2 ? ', and one more approver' : ''}`, staff: s.id, needs };
}

/** May this person decide on this production? Administrators always; with the instructor rule, the instructor (and,
 *  for a second approval, anyone who approves); otherwise anyone who approves productions. */
export async function mayDecide(ctx: Ctx, p: Prod, rule?: Awaited<ReturnType<typeof approverRule>>): Promise<boolean> {
	if (ctx.staffRole === 'admin') return true;
	const r = rule ?? (await approverRule(ctx, p));
	if (r.staff === null) return mayApprove(ctx);
	if (r.staff === ctx.staffId) return true;
	if (r.needs === 2 && mayApprove(ctx)) {
		const given = await ctx.db.all<{ staff_id: number }>(`SELECT staff_id FROM ${A} WHERE production_id = ?`, p.id);
		return given.some((g) => g.staff_id === r.staff);
	}
	return false;
}

export async function approveProduction(ctx: Ctx, id: number, own = false, opts: { reviewed?: boolean } = {}): Promise<{ ok: boolean; message: string; number?: string }> {
	return await ctx.core.transaction(async () => {
		const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
		if (!p) return { ok: false, message: ctx.staffRole === 'admin' || mayApprove(ctx) ? 'That production isn’t waiting for approval.' : 'Only someone who approves productions can do that.' };
		// Who may decide comes before what state it is in: someone who can't approve learns nothing about it.
		const rule = await approverRule(ctx, p);
		if (!(await mayDecide(ctx, p, rule))) return {
			ok: false,
			message: rule.staff !== null ? `Only ${rule.who.split(',')[0]} or an administrator decides on this one.` : 'Only someone who approves productions can do that.'
		};
		if (p.status !== 'submitted') return { ok: false, message: 'That production isn’t waiting for approval.' };
		if (p.created_by === ctx.staffId && !own && !rule.alone) return { ok: false, message: 'Someone else has to approve a production you sent.' };
		const flags = json<Flag[]>(p.flags, []);
		if (flags.length && !own && !opts.reviewed) return {
			ok: false,
			message: flags.length === 1 ? 'Tick that you reviewed the flagged answer.' : 'Tick each flagged answer once you have reviewed it.'
		};
		await ctx.db.run(`INSERT INTO ${A} (production_id, staff_id, at) VALUES (?, ?, ?) ON CONFLICT (production_id, staff_id) DO NOTHING`, id, ctx.staffId, ctx.now.toISOString());
		const given = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${A} WHERE production_id = ?`, id))?.n ?? 0);
		if (given < rule.needs) {
			await ctx.core.audit('production_approval_given', 'production', id, {});
			return { ok: true, message: `Your approval is in. It needs ${rule.needs - given} more, from someone else.` };
		}
		const number = p.number ?? (await newNumber(ctx.db, String(ctx.settings.prefix ?? 'P'), ctx.now));
		await ctx.db.run(
			`UPDATE ${P} SET status = 'approved', number = ?, note = '', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'submitted'`,
			number, ctx.staffId, ctx.now.toISOString(), id
		);
		await ctx.core.audit('production_approved', 'production', id, {});
		if (!own) await tell(ctx, { ...p, number }, 'approved');
		return { ok: true, message: `Approved. Its number is ${number}.`, number };
	});
}

/** The approved production linked to a booking, if any. */
export const linkedTo = (db: HookContext['db'], bookingId: number) =>
	db.get<{ id: number; title: string; number: string | null; status: string; ends_on: string | null }>(
		`SELECT p.id, p.title, p.number, p.status, p.ends_on FROM ${L} l JOIN ${P} p ON p.id = l.production_id WHERE l.booking_id = ?`,
		bookingId
	);

/** The sender withdraws a production while it waits; an administrator may too. */
export async function withdrawProduction(ctx: Pick<PageContext, 'db' | 'staffId' | 'staffRole' | 'now'>, id: number): Promise<Record<string, unknown>> {
	const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
	if (!p || !['submitted', 'returned'].includes(p.status)) return { ok: false, message: 'Only a production that is waiting or sent back can be withdrawn.' };
	if (ctx.staffRole !== 'admin' && p.created_by !== ctx.staffId) return { ok: false, message: 'Only the person who sent it, or an administrator, can withdraw it.' };
	const r = await ctx.db.run(`UPDATE ${P} SET status = 'withdrawn', decided_by = ?, decided_at = ? WHERE id = ? AND status IN ('submitted', 'returned')`, ctx.staffId, ctx.now.toISOString(), id);
	return r.changes ? { ok: true, message: 'Withdrawn.' } : { ok: false, message: 'That production changed a moment ago.' };
}

/** An administrator takes back an approval, with a reason. It keeps its number, shown as
 *  withdrawn, and no longer counts as approved for anything (linking, checkout). */
export async function takeBackApproval(ctx: Pick<PageContext, 'db' | 'staffId' | 'staffRole' | 'now' | 'can'>, id: number, reason: string): Promise<Record<string, unknown>> {
	if (!mayApprove(ctx)) return { ok: false, message: 'Only someone who approves productions can do that.' };
	if (!reason.trim()) return refuse('Say why the approval is taken back.', 'reason');
	const r = await ctx.db.run(
		`UPDATE ${P} SET status = 'withdrawn', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'approved'`, reason.trim(),
		ctx.staffId, ctx.now.toISOString(), id
	);
	return r.changes ? { ok: true, message: 'Approval taken back. Its number no longer opens a checkout.' } : { ok: false, message: 'That production isn’t approved.' };
}

/** The short questions an older version kept in a setting (one per line, a trailing * for required): read once into
 *  the question list, so a program that had them keeps them. */
export function questionsOf(settings: Record<string, unknown>): Array<{ label: string; required: boolean }> {
	const out: Array<{ label: string; required: boolean }> = [];
	for (const raw of String(settings.questions ?? '').split(/\r?\n/)) {
		const line = raw.replace(/\s+/g, ' ').trim();
		if (!line) continue;
		const required = line.endsWith('*');
		const label = line.replace(/\s*\*$/, '').slice(0, 120);
		if (label && out.length < 12) out.push({ label, required });
	}
	return out;
}

interface QRow {
	id: number; section: string; position: number; label: string; kind: string; choices: string; required: number; hint: string;
	follow_of: number | null; follow_when: string; flag_when: string; flag_note: string
}
const toQuestion = (r: QRow): Question =>
	({
		id: Number(r.id), section: r.section === 'scene' ? 'scene' : 'production', position: Number(r.position), label: r.label,
		kind: ((KINDS as readonly string[]).includes(r.kind) ? r.kind : 'text') as Kind, choices: r.choices ? r.choices.split('\n') : [],
		required: !!Number(r.required), hint: r.hint, followOf: r.follow_of === null ? null : Number(r.follow_of), followWhen: r.follow_when,
		flagWhen: r.flag_when, flagNote: r.flag_note
	});

/** The form's questions now. The first time, the older setting's lines come in as short-answer questions. */
export async function questionList(ctx: Pick<PageContext, 'db' | 'settings' | 'now'>): Promise<Question[]> {
	const rows = await ctx.db.all<QRow>(`SELECT * FROM ${Q} ORDER BY section, position, id`);
	if (!rows.length && !(await ctx.db.get(`SELECT 1 AS x FROM ${M} WHERE key = 'imported'`))) {
		const old = questionsOf(ctx.settings);
		for (const [i, q] of old.entries()) await ctx.db.run(
			`INSERT INTO ${Q} (section, position, label, kind, required, created_at) VALUES ('production', ?, ?, 'text', ?, ?)`, i + 1, q.label,
			q.required ? 1 : 0, ctx.now.toISOString()
		);
		await ctx.db.run(`INSERT INTO ${M} (key, value) VALUES ('imported', '1') ON CONFLICT (key) DO NOTHING`);
		if (old.length) return (await ctx.db.all<QRow>(`SELECT * FROM ${Q} ORDER BY section, position, id`)).map(toQuestion);
	}
	return rows.map(toQuestion);
}

export async function addQuestion(ctx: Pick<PageContext, 'db' | 'now'>, q: Omit<Question, 'id' | 'position'>): Promise<number> {
	const pos = Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(max(position), 0) AS n FROM ${Q} WHERE section = ?`, q.section))?.n ?? 0) + 1;
	// A question id is never given out twice (SQLite would reuse the highest one once it is removed): answers are kept
	// by question id, so a reused one would move an old answer to a new question.
	const seen = Number((await ctx.db.get<{ value: string }>(`SELECT value FROM ${M} WHERE key = 'last_question'`))?.value ?? 0);
	const top = Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(max(id), 0) AS n FROM ${Q}`))?.n ?? 0);
	const id = Math.max(seen, top) + 1;
	await ctx.db.run(`INSERT INTO ${M} (key, value) VALUES ('last_question', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, String(id));
	await ctx.db.run(
		`INSERT INTO ${Q} (id, section, position, label, kind, choices, required, hint, follow_of, follow_when, flag_when, flag_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, q.section, pos, q.label, q.kind, q.choices.join('\n'), q.required ? 1 : 0, q.hint, q.followOf, q.followWhen, q.flagWhen, q.flagNote,
		ctx.now.toISOString()
	);
	return id;
}

export const answersOf = (p: Partial<Prod> | undefined): Record<string, string> => {
	try {
		const a = JSON.parse(p?.answers || '{}');
		return a && typeof a === 'object' ? a : {};
	} catch {
		return {};
	}
};
/** May this person approve? Administrators always; anyone whose role has “Approve productions” too. */
export const mayApprove = (ctx: { staffRole: 'admin' | 'staff'; can?: (p: string) => boolean }) => ctx.staffRole === 'admin' || ctx.can?.('productions.approve') === true;

/** Email the addresses in the “Who is told” setting, and (with its setting) the person who sent it. Never stops the
 *  action: a failed email is only left in the email log. */
export async function tell(ctx: Pick<PageContext, 'db' | 'core' | 'settings'>, p: Prod, what: 'sent' | 'approved' | 'returned', note = '') {
	const addresses = what === 'sent' ? String(ctx.settings.notify ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(isEmailAddress).slice(0, 10) : [];
	if (what !== 'sent' && p.created_by) {
		const who = await ctx.db.get<{ email: string }>(`SELECT email FROM staff WHERE id = ?`, p.created_by);
		if (who?.email) addresses.push(who.email);
	}
	// With the instructor rule, the class's instructor hears it was sent.
	if (what === 'sent') {
		const r = await approverRule(ctx, p);
		const who = r.staff !== null ? await ctx.db.get<{ email: string }>(`SELECT email FROM staff WHERE id = ?`, r.staff) : undefined;
		if (who?.email) addresses.push(who.email.toLowerCase());
	}
	await ctx.core.autoEmail(`productions.${what}`, { to: addresses, kind: `production_${what}`, about: { entity: 'production', id: p.id }, values: { title: p.title, number: p.number ?? '', note } });
}

/** The classes Class rosters knows, or null while it is off. */
export const classesOf = async (ctx: Pick<PageContext, 'core'>) => (await ctx.core.use?.<Array<{ id: number; name: string; instructor: string; term: string }>>('rosters', 'classes')) ?? null;

export async function readProd(ctx: PageContext & { form: FormData }, qs?: Question[]) {
	const f = ctx.form;
	const questions = qs ?? (await questionList(ctx));
	const read = readAnswers(questions, 'production', f);
	const values = { ...kept(f, ['title', 'borrower', 'class', 'starts_on', 'ends_on', 'about']), ...read.raw };
	const title = str(f, 'title', 120);
	if (!title) return { problem: refuse('Give it a title.', 'title', values) };
	const borrowerId = intOf(f, 'borrower');
	if (!borrowerId || !(await ctx.core.borrowers()).some((b) => b.id === borrowerId)) return { problem: refuse('Choose who’s in charge.', 'borrower', values) };
	const classId = intOf(f, 'class');
	let className = '';
	if (classId) {
		const c = (await classesOf(ctx))?.find((x) => x.id === classId);
		if (!c) return { problem: refuse('Choose one of the classes, or No class.', 'class', values) };
		className = c.name;
	}
	const s = str(f, 'starts_on', 10), e = str(f, 'ends_on', 10);
	if (s && !parseDay(s, ctx.zone)) return { problem: refuse('Enter a first day, or leave it blank.', 'starts_on', values) };
	if (e && !parseDay(e, ctx.zone)) return { problem: refuse('Enter a last day, or leave it blank.', 'ends_on', values) };
	if (s && e && e < s) return { problem: refuse('The last day is before the first day.', 'ends_on', values) };
	if (ctx.settings.needDates === true && !s) return { problem: refuse('Enter the first day.', 'starts_on', values) };
	if (ctx.settings.needDates === true && !e) return { problem: refuse('Enter the last day.', 'ends_on', values) };
	const about = str(f, 'about', 2000);
	if (ctx.settings.needAbout === true && !about) return { problem: refuse('Say what it is in a line or two.', 'about', values) };
	if (read.problems.length) return { problem: refuse(read.problems[0].message, read.problems[0].field, values) };
	return { v: { title, borrowerId, classId: classId || null, className, starts_on: s || null, ends_on: e || null, about, answers: read.answers } };
}
export type ProdValues = NonNullable<Awaited<ReturnType<typeof readProd>>['v']>;

/** Every flag on a production: its own answers, then each scene's. */
const allFlags = (qs: Question[], answers: Answers, scenes: Scene[]): Flag[] =>
	[...flagsOf(qs, 'production', answers), ...scenes.flatMap((sc, i) => flagsOf(qs, 'scene', sc.answers, `Scene ${i + 1}, ${sc.name}`))];

/** Send a production: its answers, scenes and flags kept with the questions it was asked, so a later change to the
 *  form never changes what was answered. An approver's own unflagged production is approved at once. */
export async function sendProduction(ctx: PageContext, v: ProdValues, scenes: Scene[], crew: Crew[], asked?: Question[]): Promise<Record<string, unknown>> {
	const qs = asked ?? (await questionList(ctx));
	const flags = allFlags(qs, v.answers, scenes);
	const id = Number((await ctx.db.run(
		`INSERT INTO ${P} (title, borrower_id, starts_on, ends_on, about, answers, form, scenes, flags, class_id, class_name, crew, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?)`,
		v.title, v.borrowerId, v.starts_on, v.ends_on, v.about, JSON.stringify(v.answers), JSON.stringify(qs), JSON.stringify(scenes),
		JSON.stringify(flags), v.classId, v.className, JSON.stringify(crew), ctx.staffId, ctx.now.toISOString()
	)).lastInsertRowid);
	await ctx.core.audit('production_submitted', 'production', id, { flags: flags.length, scenes: scenes.length });
	if (mayApprove(ctx) && ctx.settings.ownApproved !== false && !flags.length) {
		const r = await approveProduction(ctx, id, true);
		if (r.number) return { redirect: `/p/productions/view?id=${id}&approved=1` };
	}
	const made = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
	if (made) await tell(ctx, made, 'sent');
	return { redirect: `/p/productions/view?id=${id}&sent=1` };
}
