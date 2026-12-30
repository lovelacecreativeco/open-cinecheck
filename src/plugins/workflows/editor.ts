// The editor's page: the drawing, the panel that is open, and every change as a form post. Where a person is (which
// step, which panel) stands in the address, so Back works, a link to a step works, and nothing here needs a script.
import type { Posted as Post } from '../../lib/types/plugin-context.ts';
import type { Operation, PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { intOf, refuse, str, when } from '../kit.ts';
import { drawn, plainly, triggerLine, type Names, type Went } from './draw.ts';
import { add, edit, every, find, move, nudge, placeKey, readPlace, remove, twin, type Arm, type Flow, type Place, type Step } from './flow.ts';
import { kindsOf, offersFor, reads, type EventNow, type Offers } from './offers.ts';
import { asked, byKind, fresh, stepsNow, titleOf, type Box, type StepDef } from './steps.ts';
import { callProblems } from './reach.ts';
import * as store from './store.ts';
import { sampleFor, tryOut, type Tried, type TriedAll } from './tryout.ts';
import { cronOf, nextTime, PAGE, readForm, recordChoices, several, triggerOf, TRIGGERS } from './triggers.ts';
import { COMPARE, nameOf, WAYS, type Conds } from './values.ts';
import { byHand, readAnswers, soon } from './starts.ts';

/** Where a page of the editor stands. */
export const editHref = (id: number, more: Record<string, string> = {}): string => `/p/workflows/edit?${new URLSearchParams({ id: String(id), ...more })}`;

/** A box with what is in it, ready to draw. */
export interface BoxView extends Box {
	value: string; parts?: Array<{ text: string; value?: true; lost?: true }>; people?: Array<{ value: string; label: string; on: boolean }>;
	groups?: Array<{ name: string; list: Array<{ value: string; label: string; on: boolean }> }>
}
export interface CondView { key: string; label: string; join: 'all' | 'any'; list: Array<{ left: string; op: string; right: string }>; removable: boolean; named: boolean }

/** Everything the pages ask the program once: its operations as steps, its events and emails, and the names on a drawing. */
export async function around(ctx: Pick<PageContext, 'db' | 'core'>) {
	const [ops, events, emails, staff, flows, currency, pages, others] = await Promise.all([
		ctx.core.operations?.() ?? [], ctx.core.events?.() ?? [], ctx.core.autoEmails(), ctx.core.staff(),
		ctx.db.all<{ id: number; name: string; status: string; starts: string; version_id: number | null; draft: string }>(
			`SELECT id, name, status, starts, version_id, CASE WHEN version_id IS NULL THEN draft ELSE '' END AS draft FROM ${store.F} ORDER BY name, id`
		),
		ctx.core.currency?.() ?? 'USD', ctx.core.recordPages?.() ?? [], ctx.core.pluginPages?.() ?? []
	]);
	const list = stepsNow(ops as Operation[]);
	const names: Names = {
		staff: new Map(staff.map((s) => [s.id, s.name])), flows: new Map(flows.map((f) => [Number(f.id), f.name])),
		events: events as EventNow[], emails: new Map(emails.map((e) => [e.id, e.label])),
		pages: new Map([
			...(pages as Array<{ kind: string; name: string }>).map((p) => [p.kind, `every ${p.name.replace(/^An? /, '')}’s page`] as const),
			...(others as Array<{ label: string; href: string }>).map((p) => [`${PAGE}${p.href}`, `the page ${p.label}`] as const)
		])
	};
	return {
		ops: ops as Operation[], events: events as Array<EventNow & { actions: string[] }>, emails, staff,
		flows: flows.map((f) => ({ id: Number(f.id), name: f.name, status: f.status, starts: f.version_id === null ? store.parse(f.draft).trigger.kind : f.starts })),
		currency: currency as string, pages: pages as Array<{ kind: string; name: string; href: string }>, others: others as Array<{ label: string; href: string }>, list, defs: byKind(list), names
	};
}
export type Around = Awaited<ReturnType<typeof around>>;
/** What each step can name, worked out once for each. */
export function offering(f: Flow, a: Around): (id: string) => Offers[] {
	const kept = new Map<string, Offers[]>();
	return (id) => { let got = kept.get(id); if (!got) kept.set(id, (got = offersFor(f, id, a.defs, a.ops, a.events))); return got; };
}

const plug = (label: string) => label.replace(/ \([^)]*plugin\)$/i, '').replace(/ \(Suppliers and subrentals\)$/, '');
/** Things to tick, under the part of the program they belong to. */
const grouped = (list: Array<{ value: string; label: string; group: string }>, on: string[]) => {
	const out = new Map<string, Array<{ value: string; label: string; on: boolean }>>();
	for (const x of list) out.set(x.group, [...(out.get(x.group) ?? []), { value: x.value, label: x.label, on: on.includes(x.value) }]);
	return [...out].map(([name, l]) => ({ name, list: l }));
};
function boxView(b: Box, set: Record<string, string>, f: Flow, step: string, offers: Offers[], a: Around, self: number): BoxView {
	const value = set[b.key] ?? '', out: BoxView = { ...b, value };
	if (value.includes('{{')) out.parts = reads(value, offers);
	if (b.type === 'staff') out.people = a.staff.map((s) => ({ value: String(s.id), label: s.name, on: several(value).includes(String(s.id)) }));
	if (b.type === 'path') {
		out.options = offers.flatMap((g) => g.offers.filter((o) => o.list).map((o) => ({ value: `{{${o.path}}}`, label: `${g.title}: ${o.label.toLowerCase()}` })));
		if (value && !out.options.some((o) => o.value === value)) out.options.push({ value, label: plainly(value, offers) });
	}
	if (b.type === 'flow') out.options = a.flows.filter((x) =>
		(x.id !== self && x.status !== 'archived' && x.starts === 'called')
			|| String(x.id) === out.value).map((x) => ({ value: String(x.id), label: `${x.name}${x.status === 'active' ? '' : ' (off)'}` }));
	if (b.type === 'step') {
		const it = find(f, step)!;
		out.options = [...it.around.flatMap((x) => x.list.slice(0, x.i)), ...it.list.slice(0, it.i)].map((s) => ({ value: s.id, label: titleOf(s, a.defs) }));
	}
	return out;
}
const condView = (arm: Pick<Arm, 'key' | 'label' | 'when'>, removable: boolean, named: boolean): CondView =>
	({ key: arm.key, label: arm.label ?? '', join: arm.when?.join ?? 'all', list: (arm.when?.list ?? []).map((c) => ({ left: c.left, op: c.op, right: c.right ?? '' })), removable, named });

/** The branch a step took, by its key, from what it gave. */
export function wayOf(s: Step, output: unknown, input?: unknown): string | undefined {
	const o = { ...((input ?? {}) as object), ...((output ?? {}) as object) } as Record<string, unknown>;
	if (s.kind === 'if') return o.way === 'Yes' ? 'yes' : o.way === 'No' ? 'no' : undefined;
	if (s.kind === 'switch') return s.arms?.find((x) => (x.label || x.key) === o.way || (x.key === 'otherwise' && o.way === 'Otherwise'))?.key;
	if (s.kind === 'ask') return typeof o.answer === 'string' ? o.answer : undefined;
	return undefined;
}

/** What a step that only looked or chose did, in a line. */
function saysOf(x: Tried & { op?: string }): string {
	const o = x.output as Record<string, unknown> | null, i = { ...(x.input as object), ...o } as { way?: string; why?: unknown };
	if (typeof i.way === 'string') {
		const why = Array.isArray(i.why) && i.why.length ? `: ${i.why.join(' ')}` : '.';
		return i.way === 'Yes' || i.way === 'No' ? `${i.way}${why}` : i.way ? `Goes on under “${i.way}”${why}` : 'None of them fits, so it goes on after it.';
	}
	if (o && Array.isArray(o.data)) return `Found ${o.data.length} ${what(x.op, o.data.length)}`.trim()
		+ (o.data.length ? `: ${o.data.slice(0, 3).map((r) => nameOf(r)).filter((n) => n && n[0] !== '{').join(', ')}${o.data.length > 3 ? '…' : ''}` : '')
		+ '.';
	if (typeof o?.count === 'number') return `${o.count} in the list.`;
	const name = o && !Array.isArray(o) ? nameOf(o) : '';
	return name && !/^\{/.test(name) ? `Found ${name}.` : '';
}
/** What a search looks for, in words: `listOpenIncidents` gives “open incidents”, and “open incident” for one. */
const what = (op: string | undefined, n: number): string => {
	const words = /^list[A-Z]/.test(op ?? '') ? op!.slice(4).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : '';
	return n === 1 ? words.replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : words;
};
/** A try, ready to draw: the sentence, what would go out, and every step behind it. */
export function triedView(r: TriedAll, f: Flow, on: string, defs: Map<string, StepDef>) {
	const many = new Map<string, number>();
	return {
		starts: r.starts, why: r.why, sum: r.sum, on, end: r.end === 'It got to its end.' ? '' : r.end,
		rows: r.rows.map((x) => {
			const n = (x.output as { count?: unknown } | null)?.count, s = find(f, x.id), loop = s?.around.filter((a) => a.step.kind === 'each') ?? [];
			if (s?.step.kind === 'each' && typeof n === 'number') many.set(x.id, n);
			const of = loop.length === 1 && s?.around.every((a) => a.step.kind !== 'repeat') ? many.get(loop[0].step.id) : undefined;
			return {
				...x, turn: of ? `${x.turn} of ${of}` : x.turn, says: x.says || saysOf({ ...x, op: s ? defs.get(s.step.kind)?.op : undefined }),
				input: tidy(x.input), output: tidy(x.output)
			};
		})
	};
}
/** When it begins next, in words: “Next run Mon, Dec 28, 10:00 AM”, or what it waits for. */
export function nextWords(ctx: Pick<PageContext, 'now' | 'zone'>, f: Flow, names: Names, at?: string | null): string {
	if (f.trigger.kind !== 'schedule') return f.trigger.kind ? `It starts: ${triggerLine(f, names).replace(/^./, (x) => x.toLowerCase())}.` : '';
	const c = cronOf(f.trigger.set), next = at ?? (c.ok ? nextTime(c.cron, ctx.now, ctx.zone)?.toISOString() : null);
	return next ? `Next run ${when(next, ctx.zone)}.` : '';
}

/** The figures over an editor: the last 30 days of one workflow. */
export async function figures(ctx: Pick<PageContext, 'db' | 'now'>, id: number) {
	const since = new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString(), n = { done: 0, failed: 0, going: 0 };
	for (const r of await ctx.db.all<{ status: string; n: number }>(
		`SELECT status, count(*) AS n FROM ${store.R} WHERE flow_id = ? AND created_at >= ? AND status <> 'skipped' GROUP BY status`, id, since
	)) n[r.status === 'done' ? 'done' : r.status === 'failed' ? 'failed' : r.status === 'cancelled' ? 'done' : 'going'] += r.status === 'cancelled' ? 0 : Number(r.n);
	const took = (await ctx.db.all<{ created_at: string; ended_at: string }>(
		`SELECT created_at, ended_at FROM ${store.R} WHERE flow_id = ? AND status = 'done' AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 100`,
		id
	)).map((r) => +new Date(r.ended_at) - +new Date(r.created_at));
	return { ...n, time: took.length ? lasted(took.reduce((x, y) => x + y, 0) / took.length) : '' };
}
/** A stretch of time in a word or two. */
export const lasted = (ms: number): string =>
	(ms < 1000
		? 'under a second'
		: ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`);

type Panel = 'overview' | 'trigger' | 'step' | 'add' | 'kind' | 'changes' | 'versions' | 'settings' | 'try';
const PANELS: Panel[] = ['trigger', 'changes', 'versions', 'settings', 'try'];

/** The steps to choose from, under their headings, with the words that were looked for. */
function picker(a: Around, can: (op: string) => boolean, q: string) {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean), out = new Map<string, Array<Pick<StepDef, 'kind' | 'label' | 'does' | 'badge' | 'icon'> & { no?: true }>>();
	for (const d of a.list) {
		const hay = `${d.group} ${d.label} ${d.does}`.toLowerCase();
		if (!words.every((w) => hay.includes(w))) continue;
		out.set(
			d.group,
			[...(out.get(d.group) ?? []), { kind: d.kind, label: d.label, does: d.does.split(/(?<=\.)\s/)[0], badge: d.badge, icon: d.icon, ...(d.op && !can(d.op) ? { no: true as const } : {}) }]
		);
	}
	return [...out].map(([name, list]) => ({ name, list, own: a.list.some((d) => d.group === name && !d.op) }));
}
/** Every place a step can go, in words. */
function places(f: Flow, not: Step | null, a: Around): Array<{ value: string; label: string }> {
	const inside = new Set(not ? every([not]).map((s) => s.id) : []), out = [{ value: 'start', label: 'First of all' }];
	const walk = (list: Step[], deep: number) => {
		for (const s of list) {
			if (inside.has(s.id)) continue;
			const pad = '\u00a0\u00a0\u00a0'.repeat(deep), t = titleOf(s, a.defs);
			for (const arm of s.arms ?? []) {
				out.push({ value: placeKey({ at: 'in', id: s.id, arm: arm.key }), label: `${pad}In “${t}”, first under “${arm.label || arm.key}”` });
				walk(arm.steps, deep + 1);
			}
			out.push({ value: placeKey({ at: 'after', id: s.id }), label: `${pad}After “${t}”` });
		}
	};
	walk(f.steps, 0);
	return out;
}

async function load(ctx: PageContext): Promise<Record<string, unknown>> {
	const q = ctx.url.searchParams, id = intOf(q, 'id') ?? 0, row = await store.flowRow(ctx.db, id);
	if (!row) return { redirect: '/p/workflows?gone=1' };
	const a = await around(ctx), f = store.parse(row.draft), offers = offering(f, a), may = ctx.staffRole === 'admin', can = ctx.can ?? (() => may);
	const allowed = new Map(a.ops.map((o) => [o.op, o.allowed(can)])), mayOp = (op: string) => !!allowed.get(op);
	const left = [...(await store.startProblems(ctx.core, f, can)), ...store.problems(f, a.defs, mayOp), ...(await callProblems(ctx, f, a.defs, mayOp))], bad = new Map(left.map((x) => [x.id, x.why]));
	const live = await store.versionRow(ctx.db, row.version_id),
		rev = Number(row.rev),
		stamp = Number(row.stamp),
		said = async (n: number) => (await ctx.db.get<{ said: string }>(`SELECT said FROM ${store.E} WHERE flow_id = ? AND rev = ?`, id, n))?.said ?? null;
	const wanted = q.get('step') ?? '', place = q.get('add') ? readPlace(q.get('add')!) : null, here = wanted && wanted !== 'trigger' ? find(f, wanted) : null;
	const named = q.get('panel') as Panel;
	const panel: Panel = place ? 'add' : here && q.get('kind') ? 'kind' : here ? 'step' : wanted === 'trigger' ? 'trigger' : PANELS.includes(named) ? named : 'overview';
	const out: Record<string, unknown> = {
		title: row.name, up: {
			label: 'Workflows', href: '/p/workflows'
		}, id, name: row.name, about: row.about, status: row.status, tell: row.tell, pausedWhy: row.paused_why, changed: !!Number(row.changed), rev: stamp, may, mail: await ctx.core.emailReady(),
		live: live ? { number: Number(live.number), at: live.at, by: a.names.staff.get(Number(live.published_by)) ?? 'somebody who left' } : null,
		star: !!(await ctx.db.get(`SELECT 1 AS one FROM ${store.STAR} WHERE flow_id = ? AND staff_id = ?`, id, ctx.staffId)),
		bad: left.map((x) => ({ ...x, step: x.id })), panel, undo: rev > 0 && (await said(rev - 1)) !== null
			? await said(rev)
			: null, redo: await said(rev + 1), empty: !f.trigger.kind && !f.steps.length, ways: WAYS, compare: COMPARE
	};
	const on = row.status === 'active' && live ? store.parse(live.flow) : null;
	out.next = on ? nextWords(ctx, on, a.names, row.next_at) : nextWords(ctx, f, a.names); out.clock = f.trigger.kind === 'schedule'; out.press = crypto.randomUUID();
	const here_ = new Set((await ctx.core.installed?.()) ?? []);
	const lacks: Record<string, string> = {
		...(here_.has('notify') ? {} : { notify: 'The Notifications plugin isn’t installed, so nobody would see it.' }),
		...(here_.has('slack') || here_.has('teams') ? {} : { chat: 'Neither Slack nor Teams is installed.' }),
		...(out.mail ? {} : { email: 'Email isn’t set up yet (Settings, Email).' })
	};
	out.heed = every(f.steps).filter((s) => lacks[s.kind]).map((s) => ({ id: s.id, title: titleOf(s, a.defs), why: lacks[s.kind] }));
	let went: Map<string, { how: Went; times: number; way?: string }> | undefined;
	if (panel === 'overview') out.figures = await figures(ctx, id);
	if (panel === 'add' || panel === 'kind') {
		out.find = (q.get('q') ?? '').slice(0, 80);
		out.picker = picker(a, mayOp, String(out.find));
		out.place = place ? placeKey(place) : '';
		if (here) out.step = { id: here.step.id, title: titleOf(here.step, a.defs) };
	}
	if (panel === 'trigger') {
		const t = triggerOf(f.trigger.kind), set = f.trigger.set, sample = await sampleFor(ctx, f, a.ops);
		out.kinds = TRIGGERS.map(({ kind, label, does, icon }) => ({ kind, label, does, icon })); out.offers = offersFor(f, 'trigger', a.defs, a.ops, a.events, sample, ctx.zone);
		if (t) out.trigger = {
			kind: t.kind, label: t.label, does: t.does, icon: t.icon, only: condView({ key: 'only', when: f.trigger.only }, false, false),
			boxes: t.boxes.filter((b) => asked(b, set)).map((b) => {
				const v = boxView(b, set, f, '', [], a, id), on = several(set[b.key]);
				if (b.key === 'events') v.groups = grouped(
					a.events.filter((e) => !e.permission || can(e.permission) || several(set.events).includes(e.type)).map((e) =>
						({ value: e.type, label: plug(e.label), group: e.plugin ?? e.part ?? 'The program' })),
					on
				);
				if (b.key === 'emails') v.groups = grouped(
					a.emails.filter((e) => !e.id.startsWith('workflows.')).map((e) => ({ value: e.id, label: e.label, group: e.group || e.plugin_name || 'The program' })),
					on
				);
				if (b.key === 'on') {
					v.options = recordChoices(a.pages, a.others);
					if (set.on && !v.options.some((o) => o.value === set.on)) v.options.push({ value: set.on, label: 'A page that isn’t here now' });
				}
				return v;
			}),
			...(t.kind === 'web' ? { address: `${ctx.core.origin?.() ?? ctx.url.origin}/in/workflows/start?w=${id}`, secret: !!row.hook_hash } : {})
		};
	}
	if (panel === 'step' && here) {
		const s = here.step, d = a.defs.get(s.kind), sample = await sampleFor(ctx, f, a.ops);
		const cases = d?.asks === 'self' ? (s.arms ?? []).slice(0, 1) : d?.asks === 'arm' ? (s.arms ?? []).filter((x) => x.key !== 'otherwise') : [];
		out.offers = offersFor(f, s.id, a.defs, a.ops, a.events, sample, ctx.zone);
		out.step = {
			id: s.id, kind: s.kind, title: titleOf(s, a.defs), label: d?.label ?? s.kind, does: d?.does ?? '', badge: d?.badge ?? 'Action', icon: d?.icon ?? 'plug', group: d?.group ?? '', name: s.name ?? '', note: s.note ?? '', undoes: !!d?.undoes, outside: !!d?.outside, gone: !d,
			boxes: (d?.boxes ?? []).filter((b) => asked(b, s.set)).map((b) =>
				(b.key === 'secret'
					? { ...b, value: '', hint: s.set.secret ? 'One is kept. Type a new one to replace it, or a single - to take it away.' : b.hint }
					: boxView(b, s.set, f, s.id, out.offers as Offers[], a, id))),
			cases: cases.map((c) => condView(c, d?.asks === 'arm' && cases.length > 1, d?.asks === 'arm')), ask: s.kind === 'repeat'
				? 'Stop when'
				: s.kind === 'if' ? 'Is it so that' : '', more: d?.asks === 'arm' && cases.length < 11,
			up: here.i > 0, down: here.i < here.list.length - 1, places: places(f, s, a), inside: every([s]).length - 1, bad: bad.get(s.id) ?? []
		};
	}
	if (panel === 'changes') out.edits = (await store.edits(ctx.db, id)).map((e) =>
		({ said: e.said, at: e.at, by: a.names.staff.get(Number(e.staff_id)) ?? '', now: Number(e.rev) === rev, later: Number(e.rev) > rev }));
	if (panel === 'versions') out.versions = (await store.versions(ctx.db, id)).map((v) =>
		({
			id: Number(v.id), number: Number(v.number), at: v.at, by: a.names.staff.get(Number(v.published_by)) ?? 'somebody who left',
			note: v.note, live: Number(v.id) === Number(row.version_id) && row.status === 'active', steps: every(store.parse(v.flow).steps).length
		}));
	if (panel === 'overview' && q.get('on') === '1' && row.status === 'active') out.just = `It is on. ${nextWords(ctx, f, a.names, row.next_at)}`.trim();
	if (panel === 'try') {
		const kinds = kindsOf(f, a.events), kind = kinds[0] ?? '', form = readForm(f.trigger.set.form), asks = f.trigger.kind === 'hand' && form.ok ? form.asks : [], about = intOf(q, 'about');
		out.tryKind = kind; out.asks = asks; out.about = about; out.answers = Object.fromEntries(asks.map((x) => [x.key, q.get(`f.${x.key}`) ?? '']));
		if (q.has('go')) {
			const said = readAnswers(asks, (k) => q.get(`f.${k}`) ?? '', ctx.zone);
			if (!f.trigger.kind || !f.steps.length) out.tryNo = 'Choose what starts it and add a step first.';
			else if (!said.ok) out.tryNo = said.message;
			else {
				const data = await sampleFor(ctx, f, a.ops, kind && about ? { kind, id: about } : undefined);
				const trigger = data.trigger as Record<string, unknown>;
				if (kind && about && !trigger[kind]) out.tryNo = 'There is none with that number, or you may not see it.';
				else {
					if (asks.length) trigger.form = said.form;
					const r = await tryOut(ctx, { id, name: row.name }, f, a.defs, a.ops, a.currency, data);
					went = new Map();
					for (const x of r.rows) {
						const was = went.get(x.id), s = find(f, x.id)?.step;
						went.set(x.id, { how: x.how === 'would' ? 'would' : x.how, times: (was?.times ?? 0) + 1, way: (s && wayOf(s, x.output, x.input)) ?? was?.way });
					}
					out.tried = triedView(r, f, kind && trigger.id ? `${kind.replace(/_/g, ' ')} ${trigger.id}` : '', a.defs);
				}
			}
		}
	}
	out.drawing = drawn(f, a.defs, a.names, { offers, bad, went });
	return out;
}
/** A value as lines a person can read. */
export function tidy(v: unknown): Array<{ label: string; text: string }> {
	if (v === null || v === undefined || v === '') return [];
	if (typeof v !== 'object') return [{ label: '', text: String(v).slice(0, 4000) }];
	if (Array.isArray(v)) return [{ label: `${v.length} in the list`, text: JSON.stringify(v.slice(0, 20), null, 2).slice(0, 4000) }];
	return Object.entries(v).slice(0, 40).filter(([, x]) => x !== null && x !== '' && x !== undefined).map(([k, x]) =>
		({ label: k.replace(/_/g, ' '), text: (typeof x === 'object' ? JSON.stringify(x, null, 2) : String(x)).slice(0, 4000) }));
}

// ---------- changes ----------

const idOf = (ctx: Post) => intOf(ctx.form, 'id') ?? intOf(ctx.url.searchParams, 'id') ?? 0;
const revOf = (ctx: Post) => intOf(ctx.form, 'rev');
/** The conditions of one branch as the form has them. A row nobody typed in is left out. */
function readConds(form: FormData, key: string): Conds {
	const list: Conds['list'] = [];
	for (let i = 0; i < 20; i++) {
		const left = String(form.get(`c.${key}.${i}.left`) ?? '').trim().slice(0, 500),
			op = String(form.get(`c.${key}.${i}.op`) ?? 'is'),
			right = String(form.get(`c.${key}.${i}.right`) ?? '').trim().slice(0, 500);
		if (left || right) list.push({ left, op: COMPARE.some((c) => c.key === op) ? op : 'is', ...(right ? { right } : {}) });
	}
	return { join: form.get(`j.${key}`) === 'any' ? 'any' : 'all', list };
}
/** The boxes a form brought, over what was there: a box that wasn't on the form keeps what it had. */
function readBoxes(form: FormData, boxes: Box[], was: Record<string, string>): Record<string, string> {
	const set = { ...was };
	for (const b of boxes) {
		if (form.has(`m.${b.key}`)) { set[b.key] = [...new Set(form.getAll(`b.${b.key}`).map(String))].join(',').slice(0, 20_000); continue; }
		if (b.type === 'staff' && form.has(`b.${b.key}`)) {
			const who = String(form.get(`b.${b.key}`));
			set[b.key] = who === 'people' ? form.getAll(`p.${b.key}`).map(String).filter((x) => /^\d{1,9}$/.test(x)).join(',') : who;
			continue;
		}
		if (form.has(`b.${b.key}`)) set[b.key] = String(form.get(`b.${b.key}`)).replace(/\r\n/g, '\n').slice(0, 20_000);
	}
	return Object.fromEntries(Object.entries(set).filter(([, v]) => v !== ''));
}
const back = (
	id: number, r: { ok: true; step?: string } | { ok: false; message: string }, more: Record<string, string> = {}
) => (r.ok ? { redirect: editHref(id, { ...(r.step ? { step: r.step } : {}), ...more }) } : refuse(r.message));

const actions: NonNullable<PluginPage['actions']> = {
	/** What a step is called, its boxes and its conditions. */
	async save(ctx) {
		const id = idOf(ctx), step = str(ctx.form, 'step', 12), defs = byKind(await store.defsNow(ctx.core));
		let secret: string | null = null;
		const typed = String(ctx.form.get('b.secret') ?? '').trim();
		if (typed && typed !== '-') { secret = ctx.core.seal(typed.slice(0, 2000)); }
		const r = await store.change(ctx, id, revOf(ctx), 'Changed a step', (f) => {
			const it = find(f, step);
			if (!it) return { ok: false, message: 'That step isn’t here any more.' };
			const d = defs.get(it.step.kind), set = readBoxes(ctx.form, d?.boxes ?? [], it.step.set);
			if (d?.boxes.some((b) => b.key === 'secret')) { if (secret) set.secret = secret; else if (typed === '-' || !it.step.set.secret) delete set.secret; else set.secret = it.step.set.secret; }
			const arms = it.step.arms?.map((a) =>
				({ ...a, ...(ctx.form.has(`l.${a.key}`) ? { label: str(ctx.form, `l.${a.key}`, 80) || a.label } : {}), ...(ctx.form.has(`j.${a.key}`) ? { when: readConds(ctx.form, a.key) } : {}) }));
			return edit(f, step, {
				set, ...(ctx.form.has('name') ? { name: str(ctx.form, 'name', 120) || undefined } : {}),
				...(ctx.form.has('note') ? { note: str(ctx.form, 'note', 1000) || undefined } : {}), ...(arms ? { arms } : {})
			});
		}, secret ? [secret] : []);
		return r.ok ? { ok: true, message: 'Saved.', values: { rev: String(r.rev) } } : refuse(r.message);
	},
	/** What starts it: which kind, its boxes and “Only when”. */
	async trigger(ctx) {
		const id = idOf(ctx), kind = str(ctx.form, 'kind', 20), d = triggerOf(kind);
		if (!d) return refuse('Choose what starts it.');
		let fresh_ = false;
		const r = await store.change(ctx, id, revOf(ctx), 'Changed what starts it', (f) => {
			fresh_ = f.trigger.kind !== kind;
			const start = Object.fromEntries(d.boxes.filter((b) => b.start).map((b) => [b.key, b.start!])), only = readConds(ctx.form, 'only');
			return { ok: true, flow: { ...f, trigger: { kind, set: fresh_ ? start : readBoxes(ctx.form, d.boxes, f.trigger.set), ...(!fresh_ && only.list.length ? { only } : {}) } } };
		});
		return r.ok ? (fresh_ ? { redirect: editHref(id, { step: 'trigger' }) } : { ok: true, message: 'Saved.', values: { rev: String(r.rev) } }) : refuse(r.message);
	},
	async add(ctx) {
		const id = idOf(ctx), place = readPlace(str(ctx.form, 'place', 60)), d = byKind(await store.defsNow(ctx.core)).get(str(ctx.form, 'kind', 80));
		if (!d || !place) return refuse('Choose a step from the list.');
		return back(id, await store.change(ctx, id, null, `Added “${d.label}”`, (f) => add(f, place, fresh(d))));
	},
	/** Another kind of step in the same place, keeping its name. */
	async kind(ctx) {
		const id = idOf(ctx), step = str(ctx.form, 'step', 12), d = byKind(await store.defsNow(ctx.core)).get(str(ctx.form, 'kind', 80));
		if (!d) return refuse('Choose a step from the list.');
		return back(id, await store.change(ctx, id, null, `Changed a step to “${d.label}”`, (f) => {
			const it = find(f, step);
			if (it?.step.arms?.some((x) => x.steps.length)) return { ok: false, message: 'There are steps inside this one. Move them out first, or they would be lost.' };
			const n = fresh(d);
			return edit(f, step, { kind: n.kind, set: n.set, arms: n.arms });
		}));
	},
	async remove(ctx) { const id = idOf(ctx), step = str(ctx.form, 'step', 12); return back(id, await store.change(ctx, id, null, 'Took out a step', (f) => remove(f, step))); },
	async twin(ctx) { const id = idOf(ctx), step = str(ctx.form, 'step', 12); return back(id, await store.change(ctx, id, null, 'Copied a step', (f) => twin(f, step))); },
	/** Up, down, or to a place that was chosen. */
	async move(ctx) {
		const id = idOf(ctx), step = str(ctx.form, 'step', 12), way = str(ctx.form, 'way', 5), place: Place | null = readPlace(str(ctx.form, 'place', 60));
		if (!way && !place) return refuse('Choose where it goes.');
		return back(id, await store.change(ctx, id, null, 'Moved a step', (f) => (way ? nudge(f, step, way === 'up' ? -1 : 1) : move(f, step, place!))));
	},
	/** One more case in a Switch, or one taken away. */
	async arm(ctx) {
		const id = idOf(ctx), step = str(ctx.form, 'step', 12), gone = str(ctx.form, 'gone', 20);
		return back(id, await store.change(ctx, id, null, gone ? 'Took out a case' : 'Added a case', (f) => {
			const arms = find(f, step)?.step.arms;
			if (!arms) return { ok: false, message: 'That step isn’t here any more.' };
			if (gone) {
				if (arms.find((x) => x.key === gone)?.steps.length) return { ok: false, message: 'There are steps in this case. Move them out or take them out first.' };
				return edit(f, step, { arms: arms.filter((x) => x.key !== gone || gone === 'otherwise') });
			}
			if (arms.length >= 12) return { ok: false, message: 'A Switch has at most 11 cases.' };
			let n = arms.length; while (arms.some((x) => x.key === `c${n}`)) n++;
			const more = { key: `c${n}`, label: `Case ${arms.length}`, steps: [] };
			return edit(f, step, { arms: [...arms.filter((x) => x.key !== 'otherwise'), more, ...arms.filter((x) => x.key === 'otherwise')] });
		}));
	},
	async undo(ctx) { const id = idOf(ctx), r = await store.undo(ctx, id, -1); return r.ok ? { redirect: editHref(id) } : refuse(r.message); },
	async redo(ctx) { const id = idOf(ctx), r = await store.undo(ctx, id, 1); return r.ok ? { redirect: editHref(id) } : refuse(r.message); },
	async publish(ctx) {
		const id = idOf(ctx), r = await store.publish(ctx, id, ctx.can ?? (() => false), revOf(ctx), str(ctx.form, 'note', 300));
		if (!r.ok) return refuse(r.message);
		const row = (await store.flowRow(ctx.db, id))!, next = nextWords(ctx, store.parse(row.draft), (await around(ctx)).names, row.next_at);
		return { ok: true, on: true, message: `Version ${r.number} is on. ${next ? `${next} ` : ''}It acts as you.${r.said ? ` ${r.said}` : ''}` };
	},
	/** One more run right away, of a workflow that otherwise waits for its time. */
	async now(ctx) {
		const r = await byHand(ctx, idOf(ctx), { press: str(ctx.form, 'press', 60), admin: ctx.staffRole === 'admin', said: () => '' });
		if (!r.ok) return refuse(r.message);
		await soon(ctx, r.run, Promise.resolve({ ok: true }));
		return { redirect: `/p/workflows/run?id=${r.run}` };
	},
	async pause(ctx) { const r = await store.pause(ctx, idOf(ctx)); return r.ok ? { ok: true, message: 'It is off. Nothing starts, and what was under way waits.' } : refuse(r.message); },
	async resume(ctx) { const r = await store.resume(ctx, idOf(ctx)); return r.ok ? { ok: true, message: 'It is on again.' } : refuse(r.message); },
	async describe(ctx) {
		const tell = str(ctx.form, 'tell', 10),
			r = await store.describe(
				ctx, idOf(ctx),
				{
					...(ctx.form.has('name') ? { name: str(ctx.form, 'name', 100) } : {}),
					...(ctx.form.has('about') ? { about: str(ctx.form, 'about', 500) } : {}),
					...(['both', 'bell', 'email', 'none'].includes(tell) ? { tell: tell as store.Tell } : {})
				},
				(ctx.can ?? (() => false))('workflows.admin')
			);
		return r.ok ? { ok: true, message: 'Saved.' } : refuse(r.message, 'name');
	},
	async secret(ctx) {
		const r = await store.newSecret(ctx, idOf(ctx), ctx.can ?? (() => false));
		return r.ok ? { ok: true, message: 'Copy the secret now: it isn’t shown again.', values: { secret: r.secret } } : refuse(r.message);
	},
	/** Puts an earlier version in place of the draft. */
	async version(ctx) { const id = idOf(ctx), r = await store.takeVersion(ctx, id, intOf(ctx.form, 'version') ?? 0); return r.ok ? { redirect: editHref(id) } : refuse(r.message); },
	async archive(ctx) {
		const id = idOf(ctx), away = str(ctx.form, 'away', 3) !== 'no', r = await store.archive(ctx, id, away);
		return r.ok ? { redirect: away ? '/p/workflows?show=archived' : editHref(id) } : refuse(r.message);
	},
	async delete(ctx) { const r = await store.removeFlow(ctx, idOf(ctx)); return r.ok ? { redirect: '/p/workflows?show=archived' } : refuse(r.message); },
	async star(ctx) { await store.star(ctx, idOf(ctx), str(ctx.form, 'on', 3) === 'yes'); return { ok: true }; }
};

/** /p/workflows/edit. Anybody who may use workflows changes a draft; turning one on or off is for those who may publish. */
export const editPage: PluginPage = { load, actions, adminActions: ['publish', 'now', 'pause', 'resume', 'archive', 'delete', 'secret'] };
