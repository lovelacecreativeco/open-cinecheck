// The pages beside the editor: the list, the runs, one run, the ready-made ones and starting one by hand. Anybody who
// may use workflows sees them. What the steps of a run were given and gave is only for those who may publish: a run
// acts as whoever published it, so it may hold what the reader's own role doesn't show.
import type { HookContext, PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { moreOf } from '../../lib/more.ts';
import { sortOf, sortRows } from '../../lib/list.ts';
import { intOf, refuse, str } from '../kit.ts';
import { drawn, triggerLine, type Went } from './draw.ts';
import { around, editHref, lasted, nextWords, offering, tidy, triedView, wayOf, type Around } from './editor.ts';
import { answer, cancel, eventOf, mayAnswer, retry, runRow, settle, stepRows, type RunRow, type RunStatus, type StepRow } from './engine.ts';
import { every, find } from './flow.ts';
import { unfinishedTrigger } from './triggers.ts';
import { asksOf, byHand, soon } from './starts.ts';
import { sampleFor, tryOut } from './tryout.ts';
import { recordOf, triggerOf, TRIGGERS } from './triggers.ts';
import type { Template } from './templates.ts';
import { closedEvents, startsClosed } from './reach.ts';
import * as store from './store.ts';
import { GROUPS, missingFor, PLUGIN_NAMES, TEMPLATES } from './templates.ts';

const { F, R, S, STAR } = store;
const adminOf = (ctx: PageContext) => ctx.staffRole === 'admin';
const back = (r: { ok: true } | { ok: false; message: string }, said: string) => (r.ok ? { ok: true, message: said } : refuse(r.message));

/** How a run stands, in words, and the color of its badge. */
export const RUN_WORDS: Record<RunStatus, { word: string; tone: string }> = {
	queued: { word: 'About to start', tone: 'info' }, running: { word: 'Under way', tone: 'info' }, waiting: { word: 'Waiting', tone: 'info' }, asked: {
		word: 'Waiting for an answer', tone: 'warn'
	}, done: { word: 'Completed', tone: 'ok' },
	failed: { word: 'Failed', tone: 'error' }, cancelled: { word: 'Stopped', tone: '' }, unsure: { word: 'Needs a look', tone: 'error' }, skipped: { word: 'Not started', tone: '' }
};
const STARTED: Record<string, string> = {
	event: 'By an event', schedule: 'On a schedule', hand: 'By hand', email: 'In place of an email', web: 'By another system',
	signal: 'By a signal', called: 'By another workflow'
};
const ICONS: Record<string, string> = { event: 'bolt', schedule: 'clock', hand: 'hand', email: 'mail', web: 'plug', signal: 'bell', called: 'flow' };

/** The questions that wait for this person. */
export async function questionsFor(ctx: Pick<HookContext, 'db' | 'core' | 'staffId'>, admin: boolean): Promise<Array<{
	run: number; step: number; name: string; title: string; more: string; at: string; until: string | null
}>> {
	const rows = await ctx.db.all<{ run: number; step: number; name: string; who: string; input: string; at: string; until: string | null; maker: number | null }>(
		`SELECT r.id AS run, s.id AS step, f.name, s.who, s.input, s.began_at AS at, r.wake_at AS until, v.published_by AS maker FROM ${R} r JOIN ${S} s ON s.run_id = r.id AND s.status = 'asked' JOIN ${F} f ON f.id = r.flow_id JOIN ${store.V} v ON v.id = r.version_id WHERE r.status = 'asked' AND f.status = 'active' ORDER BY s.id LIMIT 200`);
	const out = [];
	for (const r of rows) if (await mayAnswer(ctx, r.who, r.maker === null ? null : Number(r.maker), admin)) {
		const i = JSON.parse(r.input) as { title?: string; more?: string };
		out.push({ run: Number(r.run), step: Number(r.step), name: r.name, title: i.title ?? '', more: i.more ?? '', at: r.at, until: r.until });
	}
	return out;
}

/** Whatever a workflow needs that is here now, for `missingFor`. */
const hereNow = (a: Around) => ({ kinds: new Set(a.defs.keys()), events: new Set(a.events.map((e) => e.type)), plugins: PLUGIN_NAMES });
/** Tries a ready-made one as this person: it reads what they may see, and changes and sends nothing. */
const tryReady = async (ctx: PageContext, a: Around, t: Template) => tryOut(ctx, { id: 0, name: t.title }, t.flow, a.defs, a.ops, a.currency, await sampleFor(ctx, t.flow, a.ops));
/** Three to begin with: ready-made ones that need nothing filled in and that nobody took yet, with what each would do
 *  this minute. The ones that would do something stand first. */
async function starters(ctx: PageContext, a: Around): Promise<Array<{ id: string; title: string; now: string; does: boolean; icon: string }>> {
	const taken = new Set(a.flows.map((f) => f.name)), has = hereNow(a);
	const list = TEMPLATES.filter((t) => t.flow.trigger.kind === 'schedule' && !t.asks && !taken.has(t.title) && !missingFor(t.flow, has).length).slice(0, 8), out = [];
	for (const t of list) {
		const r = await tryReady(ctx, a, t), does = r.rows.some((x) => x.would);
		if (r.rows.some((x) => x.how === 'failed')) continue;
		out.push({ id: t.id, title: t.title, now: r.sum, does, icon: ICONS.schedule });
	}
	return out.sort((x, y) => Number(y.does) - Number(x.does)).slice(0, 3);
}

// ---------- the list ----------

const SHOWS = [['', 'All'], ['active', 'On'], ['paused', 'Off'], ['draft', 'Drafts'], ['archived', 'Archived']] as const;
export const listPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			show = SHOWS.some(([k]) => k === p.get('show')) ? p.get('show')! : '',
			q = (p.get('q') ?? '').trim().slice(0, 80),
			a = await around(ctx),
			since = new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString();
		const counts = Object.fromEntries((await ctx.db.all<{ status: string; n: number }>(
			`SELECT status, count(*) AS n FROM ${F} GROUP BY status`
		)).map((r) => [r.status, Number(r.n)])) as Record<string, number>;
		const rows = await ctx.db.all<store.FlowRow & { star: number }>(
			`SELECT f.*, (SELECT count(*) FROM ${STAR} s WHERE s.flow_id = f.id AND s.staff_id = ?) AS star FROM ${F} f WHERE ${show ? 'f.status = ?' : "f.status <> 'archived'"} ORDER BY star DESC, CASE f.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, lower(f.name), f.id`,
			ctx.staffId, ...(show ? [show] : [])
		);
		const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = rows.filter((r) => words.every((w) => `${r.name} ${r.about}`.toLowerCase().includes(w)));
		const { sort, by } = sortOf(p, ['name', 'state', 'last', 'runs']);
		const much = by === 'last' || by === 'runs' ? new Map((await ctx.db.all<{ flow_id: number; at: string; n: number }>(
			`SELECT flow_id, max(created_at) AS at, sum(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS n FROM ${R} WHERE status <> 'skipped' GROUP BY flow_id`, since
		)).map((r) => [Number(r.flow_id), { last: r.at, runs: Number(r.n) }])) : null;
		const STATES = ['active', 'paused', 'draft', 'archived'];
		const fits = sortRows(found, sort, (r) => (by === 'name' ? r.name : by === 'state' ? STATES.indexOf(r.status) : by === 'last' ? much!.get(Number(r.id))?.last : much!.get(Number(r.id))?.runs ?? 0));
		const more = moreOf(ctx.url, fits.length, 'more', undefined, ctx.rowsAtATime), shown = fits.slice(0, more.shown), ids = shown.map((r) => Number(r.id)), marks = ids.map(() => '?').join(', ');
		const ran = new Map<number, Record<string, number>>(), last = new Map<number, { status: RunStatus; at: string }>();
		if (ids.length) {
			for (const r of await ctx.db.all<{ flow_id: number; status: string; n: number }>(
				`SELECT flow_id, status, count(*) AS n FROM ${R} WHERE flow_id IN (${marks}) AND created_at >= ? AND status <> 'skipped' GROUP BY flow_id, status`,
				...ids, since
			)) ran.set(Number(r.flow_id), { ...ran.get(Number(r.flow_id)), [r.status]: Number(r.n) });
			for (const r of await ctx.db.all<{ flow_id: number; status: RunStatus; created_at: string }>(
				`SELECT flow_id, status, created_at FROM ${R} WHERE id IN (SELECT max(id) FROM ${R} WHERE flow_id IN (${marks}) AND status <> 'skipped' GROUP BY flow_id)`,
				...ids
			)) last.set(Number(r.flow_id), { status: r.status, at: r.created_at });
		}
		return {
			title: 'Workflows', gone: p.has('gone'), may: adminOf(ctx), starters: !show && !q && (counts.active ?? 0) < 3 ? await starters(ctx, a) : [], show, q, sort, more, any: rows.length > 0
				|| Object.values(counts).some((n) => n > 0), templates: TEMPLATES.length, asked: await questionsFor(ctx, adminOf(ctx)),
			tabs: SHOWS.map(([key, label]) => ({ key, label, count: key ? counts[key] ?? 0 : Object.entries(counts).reduce((n, [k, v]) => n + (k === 'archived' ? 0 : v), 0) })),
			flows: shown.map((r) => {
				const f = store.parse(r.draft), n = ran.get(Number(r.id)) ?? {}, l = last.get(Number(r.id));
				return {
					id: Number(r.id), name: r.name, about: r.about, status: r.status, star: !!Number(r.star),
					changed: !!Number(r.changed) && r.status === 'active', why: r.status === 'paused' ? r.paused_why : '',
					icon: ICONS[f.trigger.kind] ?? 'bolt', starts: f.trigger.kind ? triggerLine(f, a.names) : 'Nothing starts it yet',
					steps: every(f.steps).length, runs: Object.values(n).reduce((x, y) => x + y, 0), failed: n.failed ?? 0,
					last: l ? { ...RUN_WORDS[l.status], at: l.at } : null, hand: r.status === 'active' && r.starts === 'hand' && !recordOf(f.trigger.set.on)
				};
			})
		};
	},
	actions: {
		async star(ctx) { await store.star(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'on', 3) === 'yes'); return { ok: true }; },
		async pause(ctx) { return back(await store.pause(ctx, intOf(ctx.form, 'id') ?? 0), 'It is off.'); },
		async resume(ctx) { return back(await store.resume(ctx, intOf(ctx.form, 'id') ?? 0), 'It is on again.'); },
		async answer(ctx) {
			return back(
				await soon(
					ctx, intOf(ctx.form, 'run') ?? 0,
					answer(ctx, intOf(ctx.form, 'run') ?? 0, intOf(ctx.form, 'step') ?? 0, str(ctx.form, 'how', 3) === 'yes' ? 'yes' : 'no', str(ctx.form, 'note', 500), adminOf(ctx))
				),
				'Answered.'
			);
		}
	},
	adminActions: ['pause', 'resume']
};

// ---------- a new one ----------

/** A name and what starts it. Nothing is kept before that, so looking here leaves no empty workflow behind. */
export const newPage: PluginPage = {
	load: async () => ({ title: 'New workflow', up: { label: 'Workflows', href: '/p/workflows' }, kinds: TRIGGERS.map(({ kind, label, does, icon }) => ({ kind, label, does, icon })) }),
	actions: {
		async make(ctx) {
			const name = str(ctx.form, 'name', 100), d = triggerOf(str(ctx.form, 'kind', 20));
			if (!d) return refuse('Choose what starts it.', undefined, { name });
			const set = Object.fromEntries(d.boxes.filter((b) => b.start).map((b) => [b.key, b.start!]));
			const r = await store.create(ctx, { name: name || 'New workflow', flow: { trigger: { kind: d.kind, set }, steps: [], next: 1 } });
			return r.ok ? { redirect: editHref(r.id, { step: 'trigger' }) } : refuse(r.message, 'name', { name });
		}
	}
};

// ---------- the runs ----------

const RUN_SHOWS: Array<[string, string, RunStatus[]]> = [
	['', 'All', ['queued', 'running', 'waiting', 'asked', 'done', 'failed', 'cancelled', 'unsure']],
	['going', 'Under way', ['queued', 'running', 'waiting', 'asked']], ['failed', 'Failed', ['failed', 'unsure']],
	['done', 'Completed', ['done']], ['stopped', 'Stopped', ['cancelled']], ['skipped', 'Not started', ['skipped']]
];
/** What the runs are sorted by, as the database has it. */
const RUN_SORTS: Record<string, string> = { name: 'lower(f.name)', state: 'r.status', about: "nullif(lower(coalesce(r.about, '')), '')", at: 'r.created_at' };
export const runsPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			w = intOf(p, 'w'),
			flow = w ? await store.flowRow(ctx.db, w) : undefined,
			by = RUN_SHOWS.find(([k]) => k === p.get('show')) ?? RUN_SHOWS[0],
			mine = p.get('mine') === '1';
		const where = `${flow ? 'r.flow_id = ?' : '1 = 1'}${mine ? ' AND r.started_by = ?' : ''}`, args = [...(flow ? [flow.id] : []), ...(mine ? [ctx.staffId] : [])];
		const counts = Object.fromEntries((await ctx.db.all<{ status: RunStatus; n: number }>(
			`SELECT r.status, count(*) AS n FROM ${R} r WHERE ${where} GROUP BY r.status`, ...args
		)).map((r) => [r.status, Number(r.n)])) as Partial<Record<RunStatus, number>>;
		const count = (list: RunStatus[]) => list.reduce((n, s) => n + (counts[s] ?? 0), 0),
			more = moreOf(ctx.url, count(by[2]), 'more', undefined, ctx.rowsAtATime),
			a = await around(ctx),
			closed = await closedEvents(ctx.core, ctx.can);
		const { sort, by: col } = sortOf(p, [...Object.keys(RUN_SORTS), 'took']), back = sort.startsWith('-') ? ' DESC' : '';
		const these = `FROM ${R} r JOIN ${F} f ON f.id = r.flow_id WHERE ${where} AND r.status IN (${by[2].map(() => '?').join(', ')})`;
		// How long one took is counted here, not by the database: the two databases count time differently.
		const longest = col === 'took'
			? sortRows(await ctx.db.all<Pick<RunRow, 'id' | 'created_at' | 'ended_at'>>(`SELECT r.id, r.created_at, r.ended_at ${these} ORDER BY r.id DESC`, ...args, ...by[2]), sort, (r) => +(r.ended_at ? new Date(r.ended_at) : ctx.now) - +new Date(r.created_at)).slice(0, more.shown).map((r) => Number(r.id))
			: null;
		const rows = longest
			? longest.length ? (await ctx.db.all<RunRow & { name: string }>(`SELECT r.*, f.name FROM ${R} r JOIN ${F} f ON f.id = r.flow_id WHERE r.id IN (${longest.map(() => '?').join(', ')})`, ...longest)).sort((a, z) => longest.indexOf(Number(a.id)) - longest.indexOf(Number(z.id))) : []
			: await ctx.db.all<RunRow & { name: string }>(
				`SELECT r.*, f.name ${these} ORDER BY ${col ? `${RUN_SORTS[col]} IS NULL, ${RUN_SORTS[col]}${back}, ` : ''}r.id DESC LIMIT ?`, ...args, ...by[2], more.shown
			);
		return {
			title: flow ? `Runs of ${flow.name}` : 'Runs', up: { label: 'Workflows', href: '/p/workflows' }, flow: flow ? { id: Number(flow.id), name: flow.name } : null, next: flow?.status === 'active'
				? nextWords(ctx, store.parse((await store.versionRow(ctx.db, flow.version_id))!.flow), a.names, flow.next_at)
				: flow ? 'It is off, so nothing starts.' : '', show: by[0], mine, sort, more,
			tabs: RUN_SHOWS.map(([key, label, list]) => ({ key, label, count: count(list) })).filter((t) => t.count || ['', 'going', 'failed', 'done'].includes(t.key)),
			runs: rows.map((r) =>
				({
					id: Number(r.id), flow: Number(r.flow_id), name: r.name, ...RUN_WORDS[r.status], started: STARTED[r.starts] ?? '',
					about: aboutOf(r, a.pages, closed), by: r.started_by ? a.names.staff.get(Number(r.started_by)) ?? '' : '', at: r.created_at,
					took: tookOf(r, ctx.now), error: r.error, wake: r.status === 'waiting' ? r.wake_at : null
				}))
		};
	}
};
/** What a run is about, with a link when that kind of record has a page now. Nothing when what started it isn't for this person. */
const aboutOf = (r: RunRow, pages: Array<{ kind: string; href: string }>, closed: Set<string>): { text: string; href: string } | null => {
	if (!r.about_kind || !r.about_id || closed.has(eventOf(r))) return null;
	const page = pages.find((x) => x.kind === r.about_kind);
	return { text: r.about || `${r.about_kind.replace(/^crm_/, '').replace(/_/g, ' ')} #${r.about_id}`, href: page ? `${page.href}${r.about_id}` : '' };
};
const tookOf = (r: Pick<RunRow, 'created_at' | 'ended_at'>, now: Date) => lasted(Math.max(0, +(r.ended_at ? new Date(r.ended_at) : now) - +new Date(r.created_at)));

const HOW: Record<StepRow['status'], Went> = { begun: 'begun', asked: 'asked', done: 'done', failed: 'failed' };
export const runPage: PluginPage = {
	async load(ctx) {
		const id = intOf(ctx.url.searchParams, 'id') ?? 0, run = await runRow(ctx.db, id), flow = run && (await store.flowRow(ctx.db, Number(run.flow_id)));
		if (!run || !flow) return { redirect: '/p/workflows/runs?gone=1' };
		const v = (await store.versionRow(ctx.db, Number(run.version_id)))!, f = store.parse(v.flow), a = await around(ctx), rows = await stepRows(ctx.db, id);
		const closed = await closedEvents(ctx.core, ctx.can), may = adminOf(ctx) && !closed.has(eventOf(run));
		const went = new Map<string, { how: Went; times: number; way?: string }>([['trigger', { how: 'done', times: 1 }]]), at = ctx.url.searchParams.get('step') ?? '';
		const read = (t: string): unknown => { try { return JSON.parse(t); } catch { return null; } };
		for (const r of rows) {
			const was = went.get(r.step_id), s = find(f, r.step_id)?.step;
			went.set(r.step_id, { how: HOW[r.status], times: (was?.times ?? 0) + 1, way: (s && wayOf(s, read(r.output), read(r.input))) ?? was?.way });
		}
		const here = (JSON.parse(run.spot) as { at: string | null }).at;
		if (here && run.status === 'waiting' && !went.has(here)) went.set(here, { how: 'waiting', times: 1 });
		else if (here && run.status === 'waiting') went.get(here)!.how = 'waiting';
		const open = rows.find((r) => r.status === 'asked'), asks = open && run.status === 'asked' ? (read(open.input) as { title?: string; more?: string }) : null;
		const more = moreOf(ctx.url, rows.length, 'more', undefined, ctx.rowsAtATime), data = read(run.data) as { trigger?: Record<string, unknown> } | null;
		return {
			title: `Run ${id} of ${flow.name}`, up: { label: 'Runs', href: `/p/workflows/runs?w=${flow.id}` }, id, flow: {
				id: Number(flow.id), name: flow.name, on: flow.status === 'active'
			}, version: Number(v.number), newest: Number(flow.version_id) === Number(v.id), as: a.names.staff.get(Number(v.published_by)) ?? 'somebody who left', may,
			status: run.status, ...RUN_WORDS[run.status], started: STARTED[run.starts] ?? '', by: run.started_by
				? a.names.staff.get(Number(run.started_by)) ?? ''
				: '', about: aboutOf(run, a.pages, closed), at: run.created_at, ended: run.ended_at, took: tookOf(run, ctx.now), wake: run.wake_at, error: run.error, parent: run.parent_run
					? Number(run.parent_run)
					: null,
			stopped: (JSON.parse(run.spot) as { at: string | null }).at === null, failedAt: run.failed_step && find(f, run.failed_step)
				? { id: run.failed_step, title: rows.filter((r) => r.step_id === run.failed_step).at(-1)?.title ?? '' }
				: null,
			question: open && asks ? { step: open.id, title: asks.title ?? '', more: asks.more ?? '', mine: await mayAnswer(ctx, open.who, v.published_by, may) } : null,
			chosen: at, trigger: may ? tidy(data?.trigger) : [], drawing: drawn(f, a.defs, a.names, { offers: offering(f, a), went }), more,
			steps: rows.slice(0, more.shown).map((r) =>
				({
					id: Number(r.id), step: r.step_id, title: r.title, turn: r.turn, how: HOW[r.status], at: r.began_at,
					took: r.ended_at ? tookOf({ created_at: r.began_at, ended_at: r.ended_at }, ctx.now) : '', error: r.error,
					input: may ? tidy(read(r.input)) : [], output: may ? tidy(read(r.output)) : []
				})),
			made: (await ctx.db.all<{ id: number; name: string; status: RunStatus }>(
				`SELECT r.id, f.name, r.status FROM ${R} r JOIN ${F} f ON f.id = r.flow_id WHERE r.parent_run = ? ORDER BY r.id LIMIT 50`, id
			)).map((r) => ({ id: Number(r.id), name: r.name, ...RUN_WORDS[r.status] }))
		};
	},
	actions: {
		async answer(ctx) {
			return back(
				await soon(
					ctx, intOf(ctx.form, 'run') ?? 0,
					answer(ctx, intOf(ctx.form, 'run') ?? 0, intOf(ctx.form, 'step') ?? 0, str(ctx.form, 'how', 3) === 'yes' ? 'yes' : 'no', str(ctx.form, 'note', 500), adminOf(ctx))
				),
				'Answered.'
			);
		},
		async cancel(ctx) { return back(await cancel(ctx, intOf(ctx.form, 'run') ?? 0), 'Stopped. What it did before stays done.'); },
		async retry(ctx) { return back(await soon(ctx, intOf(ctx.form, 'run') ?? 0, retry(ctx, intOf(ctx.form, 'run') ?? 0)), 'It went on from the step that failed.'); },
		async settle(ctx) {
			const got = str(ctx.form, 'got', 3) === 'yes';
			return back(await soon(ctx, intOf(ctx.form, 'run') ?? 0, settle(ctx, intOf(ctx.form, 'run') ?? 0, got)), got ? 'It went on after that step.' : 'The call is made again.');
		}
	},
	adminActions: ['cancel', 'retry', 'settle']
};

// ---------- ready to use ----------

export const templatesPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			a = await around(ctx),
			group = GROUPS.find((g) => g === p.get('group')) ?? '',
			q = (p.get('q') ?? '').trim().slice(0, 80),
			words = q.toLowerCase().split(/\s+/).filter(Boolean);
		const closed = await closedEvents(ctx.core, ctx.can), offered = TEMPLATES.filter((t) => !startsClosed(t.flow, closed));
		const has = hereNow(a), see = offered.find((t) => t.id === p.get('see'));
		const list = offered.filter((t) => (!group || t.group === group) && words.every((w) => `${t.title} ${t.does} ${t.group}`.toLowerCase().includes(w)));
		const card = (t: (typeof TEMPLATES)[number]) =>
			({
				id: t.id, group: t.group, title: t.title, does: t.does, asks: t.asks ?? '', starts: triggerLine(t.flow, a.names),
				icon: ICONS[t.flow.trigger.kind] ?? 'bolt', steps: every(t.flow.steps).length, missing: missingFor(t.flow, has)
			});
		return {
			title: 'Ready to use', up: { label: 'Workflows', href: '/p/workflows' }, group, q, groups: GROUPS.map((g) =>
				({ name: g, count: offered.filter((t) => t.group === g).length })), total: offered.length, list: list.map(card),
			see: see
				? {
					...card(see), tried: p.has('try') && !missingFor(see.flow, has).length ? triedView(await tryReady(ctx, a, see), see.flow, '', a.defs) : null,
					next: nextWords(ctx, see.flow, a.names),
					ready: adminOf(ctx) && !(await store.problemsOf(ctx, see.flow, ctx.can ?? (() => false))).length,
					list: every(see.flow.steps).map((s) => s.name || a.defs.get(s.kind)?.label || s.kind), drawing: drawn(see.flow, a.defs, a.names, { offers: offering(see.flow, a) })
				}
				: null
		};
	},
	actions: {
		/** A copy of a ready-made one, as a draft. */
		async use(ctx) {
			const t = TEMPLATES.find((x) => x.id === str(ctx.form, 'template', 40));
			if (!t || startsClosed(t.flow, await closedEvents(ctx.core, ctx.can))) return refuse('That one isn’t here.');
			const r = await store.create(ctx, { name: t.title, about: t.does, flow: structuredClone(t.flow) });
			if (!r.ok) return refuse(r.message);
			if (str(ctx.form, 'on', 3) === 'yes' && adminOf(ctx)) {
				const row = (await store.flowRow(ctx.db, r.id))!, on = await store.publish(ctx, r.id, ctx.can ?? (() => false), Number(row.stamp));
				return on.ok ? { redirect: `${editHref(r.id)}&on=1` } : refuse(on.message);
			}
			const why = unfinishedTrigger(t.flow.trigger), left = await store.problemsOf(ctx, t.flow, ctx.can ?? (() => false));
			const first = left.find((x) => x.id && x.id !== 'trigger');
			return { redirect: editHref(r.id, why.length ? { step: 'trigger' } : first ? { step: first.id } : {}) };
		}
	}
};

// ---------- by hand ----------

export const startPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, id = intOf(p, 'id') ?? 0, flow = await store.flowRow(ctx.db, id), v = await store.versionRow(ctx.db, flow?.version_id ?? null);
		if (!flow || !v || flow.status !== 'active' || flow.starts !== 'hand') return { redirect: '/p/workflows?gone=1' };
		const asked = p.get('kind') ?? '',
			about = intOf(p, 'about'),
			page = (await ctx.core.recordPages?.())?.find((x) => x.kind === asked),
			kind = page?.kind ?? '',
			to = page && about ? `${page.href}${about}` : undefined;
		return {
			title: flow.name,
			up: to ? { label: `${page!.name.replace(/^An? /, '').replace(/^./, (x) => x.toUpperCase())} #${about}`, href: to } : { label: 'Workflows', href: '/p/workflows' },
			id, name: flow.name, about: flow.about, asks: asksOf(v.flow), kind, record: about, press: crypto.randomUUID(),
			wrong: !!recordOf(store.parse(v.flow).trigger.set.on) && !about
		};
	},
	actions: {
		async start(ctx) {
			const said = (k: string) => String(ctx.form.get(`f.${k}`) ?? ''), values: Record<string, string> = {};
			for (const [k, v] of ctx.form) if (k.startsWith('f.')) values[k.slice(2)] = String(v).slice(0, 2000);
			const r = await byHand(ctx, intOf(ctx.form, 'id') ?? 0, { press: str(ctx.form, 'press', 60), kind: str(ctx.form, 'kind', 40), about: intOf(ctx.form, 'about'), admin: adminOf(ctx), said });
			if (r.ok) await soon(ctx, r.run, Promise.resolve({ ok: true }));
			return r.ok ? { redirect: `/p/workflows/run?id=${r.run}` } : refuse(r.message, r.field, values);
		}
	}
};
