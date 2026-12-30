// Counting something again and again: a plan says what, where and how often. On its day it is due: on Home, under the
// bell, as an event and by email when that is on. Closing an audit started from it moves it to its next day.
import type { AutoEmail, Block, FieldBlock, HookContext, PageContext, PluginDb, PluginPage } from '../../lib/plugin-api.ts';
import { day, intOf, kept, refuse, str, toDay, toWall } from '../kit.ts';

export const P = 'p_audits_plans';
const A = 'p_audits_runs';
/** How often, and that in months or days. */
export const EVERY = {
	week: ['Every week', 0, 7], two_weeks: ['Every two weeks', 0, 14], month: ['Every month', 1, 0], quarter: ['Every three months', 3, 0],
	half: ['Every six months', 6, 0], year: ['Every year', 12, 0]
} as const;
export type Every = keyof typeof EVERY;
export interface Plan { id: number; scope: string; scope_id: number | null; scope_name: string; location_id: number | null; every: Every; first_on: string; next_on: string }
export const planSql = (id: string) => `CREATE TABLE ${P} (
	${id},
	scope TEXT NOT NULL CHECK (scope IN ('model', 'kit', 'category', 'all')),
	scope_id INTEGER,
	scope_name TEXT NOT NULL,
	location_id INTEGER,
	every TEXT NOT NULL,
	first_on TEXT NOT NULL,
	next_on TEXT NOT NULL,
	created_at TEXT NOT NULL,
	created_by INTEGER
);
ALTER TABLE ${A} ADD COLUMN plan_id INTEGER;`;

/** The first day after `after` that is `first` plus some whole number of steps. The 31st is the last day of a shorter
 *  month, and the 31st again in the next long one. */
export function nextAfter(first: string, every: Every, after: string): string {
	const [, months, days] = EVERY[every], [y, m, d] = first.split('-').map(Number);
	// Start near `after`: a plan from long ago doesn't walk through every week since.
	const gap = (Date.parse(after) - Date.parse(first)) / 86_400_000;
	for (let k = Math.max(0, Math.floor(gap / (days || months * 31)) - 1); ; k++) {
		const last = new Date(Date.UTC(y, m + months * k, 0)).getUTCDate();
		const at = new Date(days ? Date.UTC(y, m - 1, d + days * k) : Date.UTC(y, m - 1 + months * k, Math.min(d, last))).toISOString().slice(0, 10);
		if (at > after) return at;
	}
}

export const plans = (db: PluginDb) =>
	db.all<Plan & { open_id: number | null }>(`SELECT p.*, (SELECT max(r.id) FROM ${A} r WHERE r.plan_id = p.id AND r.status = 'open') AS open_id FROM ${P} p ORDER BY p.next_on, p.id`);
/** Plans whose day has come and that nobody is counting yet. */
export const dueNow = async (ctx: Pick<HookContext, 'db' | 'now' | 'zone'>) => (await plans(ctx.db)).filter((p) => !p.open_id && p.next_on <= toDay(ctx.now, ctx.zone));

/** An audit started from a plan was closed: its next day. One closed a little early counts for the day it was for. */
export async function counted(ctx: Pick<HookContext, 'db' | 'now' | 'zone'>, planId: number | null): Promise<void> {
	const p = planId ? await ctx.db.get<Plan>(`SELECT * FROM ${P} WHERE id = ?`, planId) : undefined;
	if (!p) return;
	const today = toDay(ctx.now, ctx.zone);
	await ctx.db.run(`UPDATE ${P} SET next_on = ? WHERE id = ?`, nextAfter(p.first_on, p.every, today > p.next_on ? today : p.next_on), p.id);
}

/** Says once that a plan is due, from seven in the morning on its day. */
export async function sayDue(ctx: HookContext): Promise<void> {
	if (toWall(ctx.now, ctx.zone).slice(11, 13) < '07') return;
	for (const p of await dueNow(ctx)) {
		const to = await ctx.db.all<{ email: string }>(`SELECT email FROM staff WHERE role = 'admin' AND removed_at IS NULL ORDER BY id LIMIT 20`);
		const r = await ctx.core.autoEmail('audits.due', {
			to: to.map((x) => x.email), once: `${p.id}:${p.next_on}`, about: { entity: 'audit_plan', id: p.id }, data: { what: p.scope_name, day: p.next_on },
			values: { what: p.scope_name, day: day(`${p.next_on}T12:00:00Z`, 'UTC'), link: ctx.core.origin() ? `${ctx.core.origin()}/admin/p/audits` : '' }
		});
		if (r.first) await ctx.core.notify?.({ role: 'admin', title: `Time to count: ${p.scope_name}`.slice(0, 140), href: '/p/audits', kind: 'audits.due' });
	}
}
export const dueEmail: AutoEmail = {
	key: 'due', on: false, label: 'Time to count', when: 'A regular audit’s day has come', to: 'Every administrator', without: 'It is on Home and on the Audits page.',
	subject: 'Time to count: {{what}}', body: '{{what}} is to be counted on {{day}}.\n\nStart it here: {{link}}\n\n{{business}}',
	placeholders: [{ key: 'what', label: 'what is counted' }, { key: 'day', label: 'its day' }, { key: 'link', label: 'the Audits page' }]
};

const dayOf = (d: string) => day(`${d}T12:00:00Z`, 'UTC');
const startIt = (p: Plan) => ({ label: 'Start it', action: 'startPlan', values: { id: p.id }, name: `Start it: ${p.scope_name}` });
/** On the Audits page: what is to be counted now. Nothing when nothing is. */
export async function dueBlocks(ctx: PageContext): Promise<Block[]> {
	const due = await dueNow(ctx);
	return due.length
		? [{
			type: 'table', caption: 'Time to count', columns: ['What', 'Its day', 'How often'],
			rows: due.map((p) => ({ cells: [p.scope_name, { text: dayOf(p.next_on), tone: 'warn' }, EVERY[p.every][0]], actions: [startIt(p)] }))
		}]
		: [];
}
/** The page of what is counted regularly. `what` are the same boxes as Start an audit. */
export async function planBlocks(ctx: PageContext, what: FieldBlock[]): Promise<Block[]> {
	const list = await plans(ctx.db), today = toDay(ctx.now, ctx.zone);
	return [
		{ type: 'links', style: 'plain', items: [{ label: 'All audits', href: '/p/audits' }] },
		{ type: 'table', caption: 'Counted regularly', columns: ['What', 'How often', 'Next'], empty: 'Nothing yet.', rows: list.map((p) => ({
			cells: [
				p.scope_name, EVERY[p.every][0],
				p.open_id ? { text: 'Being counted', href: `/p/audits/run?id=${p.open_id}` } : p.next_on <= today ? { text: `Due ${dayOf(p.next_on)}`, tone: 'warn' as const } : dayOf(p.next_on)
			],
			actions: [
				...(p.open_id ? [] : [startIt(p)]),
				{ label: 'Stop', action: 'stopPlan', values: { id: p.id }, name: `Stop: ${p.scope_name}`, confirm: `Stop counting ${p.scope_name} regularly? What was counted stays.` }
			]
		})) },
		{ type: 'form', id: 'plan', title: 'Count something regularly', action: 'plan', submit: 'Add it', fields: [
			...what,
			{ name: 'every', label: 'How often', type: 'select', required: true, value: 'month', options: Object.entries(EVERY).map(([value, [label]]) => ({ value, label })) },
			{ name: 'first', label: 'First on', type: 'date', required: true, value: today }
		] }
	];
}

export type Chosen = { ok: true; scope: string; scopeId: number | null; label: string; loc: number | null } | { ok: false; message: string; errors: Record<string, string> };
/** What the page's buttons do. `choose` reads what to count and where, as Start an audit does; `begin` starts one. */
export const planActions = (
	choose: (ctx: PageContext & { form: FormData }) => Promise<Chosen>,
	begin: (ctx: PageContext, c: Extract<Chosen, { ok: true }>, plan: number | null) => Promise<number>
): NonNullable<PluginPage['actions']> => ({
	async plan(ctx) {
		const values = kept(ctx.form, ['scope', 'location', 'every', 'first']), c = await choose(ctx);
		if (!c.ok) return { ...c, values };
		const every = str(ctx.form, 'every', 20) as Every, first = str(ctx.form, 'first', 10);
		if (!Object.hasOwn(EVERY, every)) return refuse('Choose how often.', 'every', values);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(first) || Number.isNaN(Date.parse(first)) || first < toDay(ctx.now, ctx.zone)) return refuse('Choose today or a day ahead.', 'first', values);
		const r = await ctx.db.run(
			`INSERT INTO ${P} (scope, scope_id, scope_name, location_id, every, first_on, next_on, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.scope, c.scopeId, c.label, c.loc, every, first, first, ctx.now.toISOString(), ctx.staffId
		);
		await ctx.core.audit('audit_plan_added', 'audit_plan', Number(r.lastInsertRowid), { what: c.label, every });
		return { ok: true, message: `${c.label}: ${EVERY[every][0].toLowerCase()}, first on ${dayOf(first)}.` };
	},
	async startPlan(ctx) {
		const p = (await plans(ctx.db)).find((x) => x.id === (intOf(ctx.form, 'id') ?? 0));
		if (!p) return { ok: false, message: 'That isn’t counted regularly any more.' };
		if (p.open_id) return { redirect: `/p/audits/run?id=${p.open_id}` };
		return { redirect: `/p/audits/run?id=${await begin(ctx, { ok: true, scope: p.scope, scopeId: p.scope_id, label: p.scope_name, loc: p.location_id }, p.id)}` };
	},
	async stopPlan(ctx) {
		const id = intOf(ctx.form, 'id') ?? 0, r = await ctx.db.run(`DELETE FROM ${P} WHERE id = ?`, id);
		if (r.changes) await ctx.core.audit('audit_plan_stopped', 'audit_plan', id, {});
		return r.changes ? { ok: true, message: 'Stopped. Nothing reminds you of it now.' } : { ok: false, message: 'That isn’t counted regularly any more.' };
	}
});
