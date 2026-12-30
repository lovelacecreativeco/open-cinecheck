// The Dashboards and Tracking pages: what each load hands its page, and what each button does.
import type { Posted as Form } from '../../lib/types/plugin-context.ts';
import type { PageContext } from '../../lib/plugin-api.ts';
import { SPANS, WAS } from '../../lib/figures.ts';
import type { Change } from '../../lib/widgets.ts';
import { intOf, str, when } from '../kit.ts';
import { alertRows, alertWords, dropAlert, HOW, setAlert, toggleAlert } from './alerts.ts';
import { readAsking, spanGroups } from './asking.ts';
import { arrangeBoard, boardBy, boardList, boardsToChange, changeBoard, firstBoard, goalsOf, kindsFor, newBoard, openFirst, placedOn, removeBoard } from './boards.ts';
import { widgetNow } from './files.ts';
import { dropGoal, OVER, setGoal } from './goals.ts';
import { BARRED, mine, namedDays } from './reports.ts';
import { FREQS, hourWords, idsFrom, scheduleWords, WEEKDAYS } from './rules.ts';
import { addSend, daysWords, offeredSends, R, removeSend, SC, sendNow, toggleSend, type ScheduleRow } from './sends.ts';

const isAdmin = (ctx: PageContext) => ctx.can?.('dashboards.admin') ?? ctx.staffRole === 'admin';
const barred = { ok: false, message: 'Your role can’t see reports.' };

/** One dashboard, or with `?edit` the tools to arrange it. */
export async function boardPage(ctx: PageContext) {
	const reports = await mine(ctx), q = ctx.url.searchParams;
	if (!reports) return { title: 'Dashboards', ...BARRED };
	const list = await boardList(ctx, reports),
		first = await firstBoard(ctx),
		wanted = (q.get('board') ?? '').slice(0, 40),
		found = wanted ? await boardBy(ctx, wanted) : null,
		board = found ?? (await boardBy(ctx, first)) ?? (await boardBy(ctx, 'overview'))!;
	const named = await namedDays(ctx.core), old = q.get('days'), usable = new URLSearchParams(q);
	if (old && !q.has('span')) usable.set('span', old);
	const asking = readAsking(usable, named, board),
		goals = await goalsOf(ctx, reports),
		kinds = kindsFor(reports, goals),
		edit = board.may && ['1', 'add'].includes(q.get('edit') ?? '') ? q.get('edit')! : '';
	const widgets = placedOn(board, kinds), all = q.get('charts') === 'all';
	if (all) for (const w of widgets) if (!w.key.startsWith('core.')) Object.assign(
		w,
		await (async () => { const n = await widgetNow(ctx, reports, w, asking.ask, asking.query); return { body: n.body, failed: n.failed }; })()
	);
	const { widgets: _, ...head } = board;
	return {
		title: board.name, barred: false, gone: !!wanted && !found, board: head, first, list, widgets, asking, spans: spanGroups(named), days: (await reports.read([], asking.ask)).days, edit, admin: isAdmin(ctx), usual: {
			spans: Object.entries(SPANS).map(([value, label]) => ({ value, label })),
			was: Object.entries(WAS).map(([value, label]) => ({ value, label }))
		},
		kinds: edit === 'add' ? kinds.map((k) => ({ key: k.key, title: k.title, about: k.about, icon: k.icon, section: k.section, of: k.of, sizes: k.sizes })) : []
	};
}
const back = (key: string, more = '') => ({ redirect: `/p/dashboards?board=${key}${more}` });
export const boardActions = {
	async new(ctx: Form) {
		const r = await newBoard(ctx, { name: str(ctx.form, 'name', 80), from: str(ctx.form, 'from', 40) || undefined });
		return r.ok ? back(r.id, ctx.form.get('from') ? '&edit=1' : '&edit=add') : r;
	},
	async arrange(ctx: Form) {
		const reports = await mine(ctx);
		if (!reports) return barred;
		const f = Object.fromEntries([...ctx.form].flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))), board = str(ctx.form, 'board', 40) || (ctx.url.searchParams.get('board') ?? '');
		const r = await arrangeBoard(ctx, reports, board, { ...f, before: f.before || null } as unknown as Change);
		return r.ok ? { ok: true, message: '', id: r.id } : r;
	},
	async save(ctx: Form) {
		const f = ctx.form;
		return changeBoard(ctx, str(f, 'board', 40), {
			name: str(f, 'name', 80), about: str(f, 'about', 300), span: str(f, 'span', 20), was: str(f, 'was', 10),
			shared: f.get('shared') === 'yes', ...(isAdmin(ctx) ? { first: f.get('first') === 'yes' } : {})
		});
	},
	async remove(ctx: Form) { const r = await removeBoard(ctx, str(ctx.form, 'board', 40)); return r.ok ? { redirect: '/p/dashboards' } : r; },
	open: (ctx: Form) => openFirst(ctx, ctx.form.get('on') === 'no' ? '' : str(ctx.form, 'board', 40)),
	/** From a report's page: one figure onto a dashboard, a new one when none is chosen. */
	async put(ctx: Form) {
		const reports = await mine(ctx);
		if (!reports) return barred;
		let board = str(ctx.form, 'board', 40);
		if (board === 'new' || !board) { const made = await newBoard(ctx, { name: 'My dashboard' }); if (!made.ok) return made; board = made.id; }
		const key = str(ctx.form, 'key', 160), r = await arrangeBoard(ctx, reports, board, { do: 'add', key });
		return r.ok
			? {
				ok: true, message: `It is on ${(await boardsToChange(ctx)).find((b) => String(b.id) === board)?.name ?? 'the dashboard'} now.`,
				to: { label: 'Open the dashboard', href: `/p/dashboards?board=${board}` }
			}
			: r;
	},
	/** From a report's page: one figure onto this person's Home. */
	async home(ctx: Form) {
		const home = await ctx.core.home?.(ctx.staffId), figure = str(ctx.form, 'figure', 90).replace('.', '--');
		const r = home ? await home.arrange({ do: 'add', key: `dashboards.${figure}`, size: 'half' }) : { ok: false as const, message: 'Home isn’t there.' };
		return r.ok ? { ok: true, message: 'It is on your Home now.', to: { label: 'Open Home', href: '/admin' } } : r;
	}
};

/** Goals, alerts, and what is sent by itself. */
export async function trackingPage(ctx: PageContext) {
	const reports = await mine(ctx);
	if (!reports) return { title: 'Tracking', ...BARRED };
	const admin = isAdmin(ctx),
		staff = await ctx.core.staff(),
		name = (id: number) => staff.find((s) => s.id === id)?.name ?? 'someone no longer on staff',
		known = reports.figures(),
		can = new Set(known.map((f) => f.key));
	const sends = admin ? await ctx.db.all<ScheduleRow>(`SELECT * FROM ${SC} ORDER BY id`) : [],
		groups = admin ? await offeredSends(ctx) : [],
		labels = new Map(groups.flatMap((g) => g.options.map((o) => [o.value, o.label] as const)));
	const runs = admin
		? await ctx.db.all<{ schedule_id: number; slot: string; at: string; status: string; sent: number; title: string | null }>(
			`SELECT r.schedule_id, r.slot, r.at, r.status, r.sent, s.title FROM ${R} r LEFT JOIN ${SC} s ON s.id = r.schedule_id ORDER BY r.id DESC LIMIT 20`
		)
		: [];
	const alerts = (await alertRows(ctx.db)).filter((a) => admin || a.created_by === ctx.staffId || idsFrom(a.recipients).includes(ctx.staffId));
	return {
		title: 'Tracking', barred: false, admin, me: ctx.staffId, email: !!(await ctx.core.emailReady()), chosen: (ctx.url.searchParams.get('figure') ?? '').slice(0, 90),
		figures: known.map((f) =>
			({
				key: f.key, label: f.label, section: f.section_label, unit: f.unit, now: f.now
			})), over: Object.entries(OVER).map(([value, label]) => ({ value, label })), how: Object.entries(HOW).map(([value, label]) => ({ value, label })), spans: Object.entries(SPANS).map(([value, label]) => ({ value, label })), against: [
				{ value: 'before', label: WAS.before }, { value: 'year', label: WAS.year }
			],
		staff: staff.map((s) => ({ id: s.id, name: s.name })), goals: await goalsOf(ctx, reports),
		alerts: alerts.map((a) =>
			({
				id: a.id, words: can.has(a.figure) ? alertWords(a, reports) : 'A figure you can’t see',
				value: can.has(a.figure) ? reports.write(a.figure, a.value) : '', state: !a.active ? 'paused' : a.state, note: a.note,
				since: a.since ? when(a.since, ctx.zone) : '', checked: a.checked_at ? when(a.checked_at, ctx.zone) : '',
				to: idsFrom(a.recipients).map(name).join(', '), may: admin || a.created_by === ctx.staffId
			})),
		sends: sends.map((s) =>
			({
				id: Number(s.id), what: labels.get(s.report) ?? `${s.title} (not here any more)`,
				when: scheduleWords({ ...s, hour: Number(s.hour), weekday: Number(s.weekday), monthday: Number(s.monthday) }), days: daysWords(s),
				format: s.format === 'pdf' ? 'PDF' : 'CSV', to: idsFrom(s.recipients).map(name).join(', '), on: !!Number(s.active)
			})),
		groups, freqs: Object.entries(FREQS).map(([value, label]) => ({ value, label })), weekdays: WEEKDAYS.map((label, i) => ({ value: String(i + 1), label })), hours: Array.from(
			{ length: 24 }, (_, h) => ({ value: String(h), label: hourWords(h) })
		),
		runs: runs.map((r) => ({ at: when(r.at, ctx.zone), what: r.title ?? 'One that was deleted', now: r.slot.startsWith('now:'), sent: Number(r.sent), status: r.status }))
	};
}
const adminOnly = <T>(ctx: PageContext, f: () => T): T | { ok: false; message: string } => (isAdmin(ctx) ? f() : { ok: false, message: 'Only an administrator can do that.' });
/** An alert belongs to whoever set it; an administrator may change any. */
async function ownAlert(ctx: PageContext, id: number | null) { const a = (await alertRows(ctx.db)).find((x) => x.id === id); return isAdmin(ctx) || a?.created_by === ctx.staffId ? id : null; }
const typed = (ctx: Form, what: string, r: { ok: boolean; message: string; field?: string }) =>
	(r.ok
		? { ok: true, message: r.message }
		: { ok: false, message: r.message, what, errors: r.field ? { [r.field]: r.message } : {}, values: Object.fromEntries([...ctx.form].filter(([, v]) => typeof v === 'string')) });
export const trackingActions = {
	goal: (ctx: Form) =>
		adminOnly(ctx, async () => {
			const r = await mine(ctx);
			return r
				? typed(
					ctx, 'goal',
					await setGoal(ctx, r, { figure: str(ctx.form, 'figure', 90), every: str(ctx.form, 'every', 10), target: str(ctx.form, 'target', 30), most: ctx.form.get('most') === 'yes' })
				)
				: barred;
		}),
	dropGoal: (ctx: Form) => adminOnly(ctx, () => dropGoal(ctx, intOf(ctx.form, 'id'))),
	async alert(ctx: Form) {
		const r = await mine(ctx), staff = (await ctx.core.staff()).map((s) => s.id);
		// Only an administrator sends alerts to other people; anybody may have one for themselves.
		return r
			? typed(
				ctx, 'alert',
				await setAlert(
					ctx, r,
					{
						figure: str(ctx.form, 'figure', 90), span: str(ctx.form, 'span', 20), how: str(ctx.form, 'how', 10),
						than: str(ctx.form, 'than', 30), was: str(ctx.form, 'was', 10),
						to: isAdmin(ctx) ? staff.filter((id) => ctx.form.get(`to_${id}`) === 'yes') : [ctx.staffId]
					},
					staff
				)
			)
			: barred;
	},
	async toggleAlert(ctx: Form) { return toggleAlert(ctx, await ownAlert(ctx, intOf(ctx.form, 'id')), ctx.form.get('on') === 'yes'); },
	async dropAlert(ctx: Form) { return dropAlert(ctx, await ownAlert(ctx, intOf(ctx.form, 'id'))); },
	add: (ctx: Form) => adminOnly(ctx, () => addSend(ctx)),
	sendNow: (ctx: Form) => adminOnly(ctx, () => sendNow(ctx, intOf(ctx.form, 'id'))),
	toggle: (ctx: Form) => adminOnly(ctx, () => toggleSend(ctx, intOf(ctx.form, 'id'))),
	remove: (ctx: Form) => adminOnly(ctx, () => removeSend(ctx, intOf(ctx.form, 'id')))
};
