// Dashboards: a page of figures, charts and lists that somebody put together, for themselves or for everybody on the staff.
// They are arranged by Home's rules (src/lib/widgets.ts) and each widget is asked for by whoever looks, so a shared dashboard
// never shows a person a number their role can't see. The ready-made ones can't be changed: a copy can.
import { capital } from '../../lib/text.ts';
import type { HookContext, MenuSub, PageContext, PluginDb, ReportAsk, StaffReports, WidgetBody, WidgetSize } from '../../lib/plugin-api.ts';
import { changeWords, SPANS, WAS, type Span } from '../../lib/figures.ts';
import { change, choiceOf, readLayout, type Change, type HomeLayout, type Offered, type Placed } from '../../lib/widgets.ts';
import { lower } from '../../lib/terms.ts';
import { goalNow, goalRows, type GoalNow } from './goals.ts';

export const B = 'p_dashboards_boards', OLD_CARDS = 'p_dashboards_cards', ST = 'p_dashboards_stars';
export const MAX_BOARDS = 50;
/** A dashboard as it is kept. `owner` is null for one that belongs to the program. */
export interface BoardRow { id: number; owner: number | null; name: string; about: string; shared: number; first: number; span: string; was: string; layout: string | null; cards_of: number | null }
/** A dashboard as a page shows it. `key` is its number, or the name of a ready-made one. */
export interface Board { key: string; name: string; about: string; kind: 'made' | 'mine' | 'shared'; shared: boolean; first: boolean; span: string; was: string; may: boolean; widgets: Placed[] }
/** A dashboard without what is on it, for a list. */
export type BoardHead = Omit<Board, 'widgets'>;
type Ctx = Pick<PageContext, 'db' | 'core' | 'staffId' | 'staffRole' | 'now' | 'can'>;

// ---- What can be put on one ----

/** `pricing.invoiced` inside a widget's key: `pricing--invoiced`. */
const packed = (k: string) => k.replace('.', '--');
const unpacked = (k: string) => k.replace('--', '.');
const lineChoices = [{ key: 'area', label: 'Area' }, { key: 'line', label: 'Line' }, { key: 'bars', label: 'Columns' }];
const partChoices = [{ key: 'bars', label: 'Bars' }, { key: 'rows', label: 'List' }];
const TITLE = { label: 'Its title (empty: the usual one)', max: 80 };
/** A widget that may be added, with the section and the figure it is found under. */
export type Kind = Offered & { section: string; of: string };

/**
 * Every widget somebody may put on a dashboard: each figure as a number, over time and by what it can be told apart by, each
 * list of the reports, the goals, notes and headings.
 * @param reports The reports as this person may see them.
 * @param goals The goals there are.
 */
export function kindsFor(reports: StaffReports, goals: GoalNow[]): Kind[] {
	const out: Kind[] = [], base = { group: 'reports' as const, words: TITLE };
	for (const f of reports.figures()) {
		const k = packed(f.key), x = { ...base, about: f.about, section: f.section_label, of: f.label };
		out.push({ ...x, key: `number.${k}`, title: f.label, icon: 'sum', sizes: ['quarter', 'sixth', 'third', 'half'] });
		if (!f.now) out.push({ ...x, key: `over.${k}`, title: `${f.label} over time`, icon: 'chart', sizes: ['half', 'third', 'full'], choices: lineChoices });
		for (const d of f.by) if (d.key !== 'booking') out.push({
			...x, key: `by.${k}--${d.key}`, title: `${f.label} by ${lower(d.label)}`, icon: 'list', sizes: ['half', 'third', 'full'],
			choices: partChoices
		});
	}
	for (const l of reports.lists()) {
		const [report, list] = [l.key.slice(0, l.key.lastIndexOf('.')), l.key.slice(l.key.lastIndexOf('.') + 1)];
		out.push({
			...base, key: `list.${packed(report)}--${list}`, title: l.title, about: l.about || 'A list from the reports.', icon: 'list',
			sizes: ['half', 'full', 'third'], section: 'Lists', of: l.title
		});
	}
	for (const g of goals) out.push({ ...base, key: `goal.${g.id}`, title: `Goal: ${g.label}`, about: g.words, icon: 'star', sizes: ['third', 'quarter', 'half'], section: 'Goals', of: g.label });
	out.push({
		key: 'core.note', title: 'A note', about: 'Words of your own: what these numbers are for.', group: 'general', icon: 'doc',
		sizes: ['third', 'quarter', 'half', 'full'], words: { label: 'What it says', max: 1000, lines: true }, section: 'Words', of: 'A note'
	});
	out.push({
		key: 'core.heading', title: 'A heading', about: 'A line across, to keep parts of the page together.', group: 'general', icon: 'list',
		sizes: ['full'], words: { label: 'The heading', max: 80 }, section: 'Words', of: 'A heading'
	});
	return out;
}

/** What a widget says, and where the whole of it is. */
type Says = WidgetBody & { title?: string };

/**
 * What one widget shows, worked out for whoever asks.
 * @param reports The reports as this person may see them.
 * @param key The widget's key.
 * @param o How it is drawn (`choice`), how many rows fit, the days, and the same days as an address.
 * @returns Null when they have no such widget.
 */
export async function bodyOf(ctx: Pick<Ctx, 'db'>, reports: StaffReports, key: string, o: { choice: string | null; rows: number; ask: ReportAsk; query?: string }): Promise<Says | null> {
	const dot = key.indexOf('.'), kind = key.slice(0, dot), rest = key.slice(dot + 1), currency = reports.currency;
	const link = (report: string | null, figure?: string) => {
		if (!report) return undefined;
		const q = new URLSearchParams(o.query ?? '');
		q.delete('figure');
		q.delete('board');
		q.set('name', report);
		if (figure) q.set('figure', figure);
		return `/p/dashboards/report?${q}`;
	};
	const all = (href: string | undefined, label: string) => (href ? { links: [{ label, href }] } : {});
	if (kind === 'goal') {
		const row = (await goalRows(ctx.db)).find((g) => String(g.id) === rest), g = row && (await goalNow(reports, row));
		if (!g) return null;
		return {
			number: { value: g.shown, hint: g.words, tone: g.state === 'reached' ? 'ok' : g.state === 'over' ? 'error' : g.state === 'behind' ? 'warn' : undefined },
			chart: { items: [{ label: g.period, value: Math.max(0, g.share * 100), shown: `${Math.round(g.share * 100)}% of ${g.target_shown}` }], whole: 100 },
			...all('/p/dashboards/tracking', 'All goals')
		};
	}
	if (kind === 'list') {
		const cut = rest.lastIndexOf('--'), got = await reports.list(`${unpacked(rest.slice(0, cut))}.${rest.slice(cut + 2)}`, { ...o.ask, top: o.rows });
		if (!got) return null;
		const l = got.list, home = reports.lists().find((x) => x.key === l.key);
		return {
			title: `${l.title}${l.count ? ` (${l.count.toLocaleString('en-US')})` : ''}`,
			rows: l.rows.map((r) => {
				const end = r.length > 1 ? r[r.length - 1] : null;
				return { text: r[0].text, href: r[0].href, note: r.slice(1, -1).map((c) => c.text).filter(Boolean).join(', ') || undefined, value: end?.text || undefined };
			}),
			empty: l.empty, ...(l.count > l.rows.length ? all(link(home?.report ?? null), 'See them all') : {})
		};
	}
	const parts = rest.split('--'), figure = `${parts[0]}.${parts[1]}`, known = reports.figures().find((f) => f.key === figure);
	if (!known) return null;
	const money = { unit: known.unit, average: known.average, currency };
	if (kind === 'by') {
		const got = await reports.part(figure, parts[2] ?? '', { ...o.ask, top: o.choice === 'rows' ? o.rows : Math.min(o.rows, 8) });
		if (!got) return null;
		const { rows, more } = got.part,
			title = `${known.label} by ${lower(got.part.by_label)}`,
			foot = more ? { links: [{ label: `${more.count.toLocaleString('en-US')} more`, href: link(known.report, figure) ?? '/p/dashboards/all' }] } : all(link(known.report, figure), 'See the report');
		const items = rows.filter((r) => r.value !== null);
		if (!items.length) return { title, empty: 'Nothing in these days.' };
		if (o.choice === 'rows' || items.some((r) => r.value! < 0)) return { title, rows: items.map((r) => ({ text: r.label, href: r.href ?? undefined, value: r.shown })), ...foot };
		return { title, chart: { items: items.map((r) => ({ label: r.label, value: r.value, shown: r.shown, ...(r.href ? { href: r.href } : {}) })), figure: money }, ...foot };
	}
	const { figures: [f], days } = await reports.read([figure], o.ask);
	if (!f) return null;
	const held = days.was && f.change !== null
		? `${f.change === 0 ? 'The same as' : `${changeWords(f.change)} ${f.change > 0 ? 'more than' : 'less than'}`} ${days.was.words}`
		: days.was && f.was === 0 && f.value ? `None in ${days.was.words}` : '';
	if (kind === 'number') return {
		title: f.label,
		number: { value: f.shown, hint: f.now ? 'Now' : `${capital(days.words)}${held ? `. ${capital(held)}` : ''}`, href: link(known.report, f.now ? undefined : figure) }
	};
	if (kind !== 'over') return null;
	return {
		title: f.label, text: undefined,
		chart: {
			over: 'time', view: o.choice === 'bars' || o.choice === 'line' ? o.choice : 'area', figure: money,
			items: days.stretches.map((s, i) => ({ label: s.label, say: s.say, value: f.series[i] })),
			...(days.was
				? { was: {
					name: capital(days.was.words), now: capital(days.words),
					items: days.was.stretches.slice(0, days.stretches.length).map((s, i) => ({ say: s.say, value: f.was_series[i] ?? null }))
				} }
				: {})
		},
		...all(link(known.report, figure), `${f.shown} in all: see the report`)
	};
}

// ---- The ready-made ones ----

const w = (key: string, size: WidgetSize, choice?: string): Omit<Placed, 'id'> => ({ key, size, ...(choice ? { choice } : {}) });
const fourth = (...keys: string[]) => keys.map((k) => w(`number.${k}`, 'quarter'));
/** What each ready-made dashboard holds. A widget whose plugin isn't installed is left out, and one with nothing left too. */
export const MADE: Array<{ key: string; name: string; about: string; needs: string; span?: Span; widgets: Array<Omit<Placed, 'id'>> }> = [
	{
		key: 'overview', name: 'Overview', about: 'How busy it is, what is out, and what is late.', needs: 'core.picked_up',
		widgets: [
			...fourth('core--picked_up', 'core--out_now', 'core--overdue', 'core--income'), w('over.core--picked_up', 'half'),
			w('by.core--pieces_out--model', 'half'), w('by.core--picked_up--weekday', 'half'), w('list.core--idle--idle', 'half')
		]
	},
	{
		key: 'operations', name: 'Day to day', about: 'What went out and came back, how far ahead people book, and what was late.',
		needs: 'core.booked',
		widgets: [
			...fourth('core--booked', 'core--returned', 'core--late', 'core--coming'), w('over.core--pieces_out', 'half', 'bars'),
			w('over.core--late', 'half'), w('by.core--pieces_out--hour', 'half'), w('by.core--pieces_out--staff', 'half'),
			...fourth('core--lead_days', 'core--length_days', 'core--cancelled', 'core--no_show')
		]
	},
	{
		key: 'money', name: 'Money', about: 'Invoiced, collected and still owed, and what is left after the costs.', needs: 'pricing.invoiced',
		span: 'this_year',
		widgets: [
			...fourth('pricing--invoiced', 'pricing--collected', 'pricing--owed', 'pricing--past_due'),
			w('over.pricing--invoiced', 'half', 'bars'), w('over.core--profit', 'half', 'bars'), w('by.pricing--invoiced--company', 'half'),
			w('by.pricing--gear_income--category', 'half'), w('list.pricing--owed--open', 'full')
		]
	},
	{
		key: 'sales', name: 'Sales', about: 'Quotes: what was offered, what was taken, and what still waits for an answer.',
		needs: 'pricing.quoted', span: '90',
		widgets: [
			...fourth('pricing--quoted', 'pricing--accepted', 'pricing--yes_rate', 'pricing--waiting'), w('over.pricing--quoted', 'half', 'bars'),
			w('over.pricing--accepted', 'half', 'bars'), w('by.pricing--accepted--company', 'half'),
			w('by.storefront--orders--order_state', 'half')
		]
	},
	{
		key: 'gear', name: 'Inventory', about: 'What is used, what stands idle, and what is broken.', needs: 'core.pieces', span: '90',
		widgets: [
			...fourth('core--pieces', 'core--worth', 'core--time_out', 'maintenance--waiting'), w('by.core--time_out--category', 'half'),
			w('by.core--worth--category', 'half'), w('by.core--pieces_out--model', 'half'), w('list.core--idle--idle', 'half'),
			w('by.incidents--opened--incident_kind', 'half'), w('by.waitlist--asked--model', 'half')
		]
	},
	{
		key: 'people', name: 'People', about: 'Who comes, who came back, and who stopped coming.', needs: 'core.active_people', span: '90',
		widgets: [
			...fourth('core--active_people', 'core--new_people', 'core--came_back', 'holds--on_hold'), w('over.core--active_people', 'half'),
			w('by.core--picked_up--group', 'half'), w('by.core--late--borrower', 'half'), w('list.core--quiet--quiet', 'half')
		]
	},
	{
		key: 'team', name: 'Team', about: 'Hours, and who handed out and took back what.', needs: 'time-tracking.hours',
		widgets: [
			...fourth('time-tracking--hours', 'time-tracking--shifts', 'core--pieces_out', 'core--pieces_back'),
			w('over.time-tracking--hours', 'half', 'bars'), w('by.core--pieces_out--staff', 'half'), w('by.core--pieces_back--staff', 'half')
		]
	}
];
const numbered = (list: Array<Omit<Placed, 'id'>>): Placed[] => list.map((x, i) => ({ id: `w${i + 1}`, ...x }));

/** The cards people had on the first Dashboard page, as the widgets that say the same now. */
const FROM_CARD: Record<string, Omit<Placed, 'id'>> = {
	bookings: w('number.core--booked', 'quarter'), checkouts: w('number.core--picked_up', 'quarter'), over_time: w('over.core--picked_up', 'half'), items_out: w('number.core--out_now', 'quarter'), overdue: w('number.core--overdue', 'quarter'), returned: w('number.core--pieces_back', 'quarter'),
	top_models: w('by.core--pieces_out--model', 'half'), by_weekday: w('by.core--picked_up--weekday', 'half'), never_out: w('list.core--idle--idle', 'half'), time_out: w('by.core--time_out--category', 'half'), worth: w('by.core--worth--category', 'half'),
	lab_visits: w('number.lab-checkin--visits', 'quarter'), lab_now: w('number.lab-checkin--inside', 'quarter'), hours: w(
		'number.time-tracking--hours', 'quarter'
	), rooms: w('number.rooms--booked', 'quarter'), productions: w('number.productions--sent', 'quarter')
};

// ---- Keeping them ----

const parse = (t: string | null): unknown => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
async function widgetsOf(db: PluginDb, r: BoardRow): Promise<Placed[]> {
	if (r.layout === null && r.cards_of !== null) return numbered((await db.all<{ card: string }>(
		`SELECT card FROM ${OLD_CARDS} WHERE owner = ? ORDER BY sort, card`, r.cards_of
	)).flatMap((c) => FROM_CARD[c.card.replace(/^insights:/, '')] ?? []));
	return readLayout(parse(r.layout))?.widgets ?? [];
}
const admin = (ctx: Ctx) => ctx.can?.('dashboards.admin') ?? ctx.staffRole === 'admin';
/** One's own, and for an administrator the shared ones. */
const mayChange = (ctx: Ctx, r: BoardRow) => r.owner === ctx.staffId || (admin(ctx) && (!!Number(r.shared) || r.owner === null));
const seen = (ctx: Ctx, r: BoardRow) => r.owner === ctx.staffId || !!Number(r.shared) || (r.owner === null && admin(ctx));
const rowsFor = async (ctx: Ctx) => (await ctx.db.all<BoardRow>(`SELECT id, owner, name, about, shared, first, span, was, layout, cards_of FROM ${B} ORDER BY name, id`)).filter((r) => seen(ctx, r));
const headOf = (ctx: Ctx, r: BoardRow): BoardHead =>
	({
		key: String(r.id), name: r.name, about: r.about, kind: r.owner === ctx.staffId ? 'mine' : 'shared', shared: !!Number(r.shared),
		first: !!Number(r.first), span: r.span, was: r.was, may: mayChange(ctx, r)
	});
const madeHead = (m: (typeof MADE)[number]): BoardHead => ({ key: m.key, name: m.name, about: m.about, kind: 'made', shared: true, first: false, span: m.span ?? '30', was: 'before', may: false });

/** The dashboards this person may open: their own, the shared ones, and the ready-made ones that have something to show. */
export async function boardList(ctx: Ctx, reports: StaffReports): Promise<BoardHead[]> {
	const there = new Set(reports.figures().map((f) => f.key)), own = await rowsFor(ctx);
	return [...own.filter((r) => r.owner === ctx.staffId), ...own.filter((r) => r.owner !== ctx.staffId)].map((r) => headOf(ctx, r)).concat(MADE.filter((m) => there.has(m.needs)).map(madeHead));
}
/** The dashboards for the menu, their own first. */
export async function menuBoards(ctx: HookContext): Promise<MenuSub[]> {
	const reports = ctx.staffId === null ? null : await ctx.core.reports?.(ctx.staffId);
	return reports
		? (await boardList(
			{ db: ctx.db, core: ctx.core, now: ctx.now, staffId: ctx.staffId!, staffRole: 'staff' }, reports
		)).slice(0, 12).map((b) => ({ label: b.name, href: `/p/dashboards?board=${b.key}` as const }))
		: [];
}
/** One dashboard, or null when there is none by that name for this person. */
export async function boardBy(ctx: Ctx, key: string): Promise<Board | null> {
	const made = MADE.find((m) => m.key === key);
	if (made) return { ...madeHead(made), widgets: numbered(made.widgets) };
	const row = /^\d{1,9}$/.test(key) ? (await rowsFor(ctx)).find((r) => r.id === Number(key)) : undefined;
	return row ? { ...headOf(ctx, row), widgets: await widgetsOf(ctx.db, row) } : null;
}
/** Which one opens first: the one this person chose, else the one an administrator chose for everybody, else the overview. */
export async function firstBoard(ctx: Ctx): Promise<string> {
	const mine = await ctx.db.get<{ report: string }>(`SELECT report FROM ${ST} WHERE staff_id = ? AND report LIKE 'board:%'`, ctx.staffId),
		rows = await rowsFor(ctx),
		chosen = mine?.report.slice(6) ?? '';
	if (MADE.some((m) => m.key === chosen) || rows.some((r) => String(r.id) === chosen)) return chosen;
	return String(rows.find((r) => Number(r.first))?.id ?? 'overview');
}
/** The dashboards this person may change, for “Add to a dashboard”. */
export const boardsToChange = async (ctx: Ctx) => (await rowsFor(ctx)).filter((r) => mayChange(ctx, r)).map((r) => ({ id: r.id, name: r.name, shared: !!Number(r.shared) }));

type Done = { ok: true; id: string; message: string } | { ok: false; message: string };
const gone: Done = { ok: false, message: 'That dashboard isn’t here any more.' };
const forChange = async (ctx: Ctx, key: string) => { const r = (await rowsFor(ctx)).find((x) => String(x.id) === key); return r && mayChange(ctx, r) ? r : null; };
const keep = (ctx: Ctx, id: number, widgets: Placed[]) =>
	ctx.db.run(`UPDATE ${B} SET layout = ?, cards_of = NULL, changed_at = ? WHERE id = ?`, JSON.stringify({ widgets }), ctx.now.toISOString(), id);

/**
 * Makes a dashboard of this person's own: an empty one, or a copy.
 * @param o Its `name`, and the key of one to copy in `from`.
 * @returns Its number, or why not.
 */
export async function newBoard(ctx: Ctx, o: { name: string; from?: string }): Promise<Done> {
	const from = o.from ? await boardBy(ctx, o.from) : null;
	if (o.from && !from) return gone;
	const name = (o.name.trim() || (from ? `${from.name} (mine)` : 'My dashboard')).slice(0, 80);
	return ctx.core.transaction(async (): Promise<Done> => {
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${B} WHERE owner = ?`, ctx.staffId))?.n ?? 0);
		if (n >= MAX_BOARDS) return { ok: false, message: `${MAX_BOARDS} dashboards of your own at most. Delete one first.` };
		const at = ctx.now.toISOString(),
			id = Number((await ctx.db.run(
				`INSERT INTO ${B} (owner, name, about, shared, first, span, was, layout, cards_of, created_at, changed_at) VALUES (?, ?, ?, 0, 0, ?, ?, ?, NULL, ?, ?)`,
				ctx.staffId, name, from?.about ?? '', from?.span ?? '30', from?.was ?? 'before', JSON.stringify({ widgets: from?.widgets ?? [] }),
				at, at
			)).lastInsertRowid);
		await ctx.core.audit('dashboard_added', 'dashboard', id, { name });
		return { ok: true, id: String(id), message: `${name} is yours: only you see it until you share it.` };
	});
}

/**
 * Changes what a dashboard is called, what it starts from, and who sees it.
 * @param key Its number.
 * @param o What to change; what is left out stays.
 */
export async function changeBoard(ctx: Ctx, key: string, o: { name?: string; about?: string; span?: string; was?: string; shared?: boolean; first?: boolean }): Promise<Done> {
	const r = await forChange(ctx, key);
	if (!r) return gone;
	if (o.name !== undefined && !o.name.trim()) return { ok: false, message: 'Give it a name.' };
	if (o.span !== undefined && !Object.hasOwn(SPANS, o.span)) return { ok: false, message: 'Choose the days it starts from.' };
	if (o.was !== undefined && !Object.hasOwn(WAS, o.was)) return { ok: false, message: 'Choose what it is held against.' };
	if (o.first && !admin(ctx)) return { ok: false, message: 'Only an administrator chooses what everybody opens first.' };
	const shared = o.first ? true : o.shared ?? !!Number(r.shared), first = o.first ?? (shared && !!Number(r.first)), name = (o.name ?? r.name).trim().slice(0, 80);
	await ctx.core.transaction(async () => {
		if (first && !Number(r.first)) await ctx.db.run(`UPDATE ${B} SET first = 0`);
		await ctx.db.run(
			`UPDATE ${B} SET name = ?, about = ?, span = ?, was = ?, shared = ?, first = ?, changed_at = ? WHERE id = ?`, name,
			(o.about ?? r.about).trim().slice(0, 300), o.span ?? r.span, o.was ?? r.was, shared ? 1 : 0, first ? 1 : 0, ctx.now.toISOString(),
			r.id
		);
		if (shared !== !!Number(r.shared)) await ctx.core.audit(shared ? 'dashboard_shared' : 'dashboard_unshared', 'dashboard', r.id, { name });
	});
	return { ok: true, id: key, message: 'Saved.' };
}
/** Deletes a dashboard. The numbers on it belong to the reports and stay. */
export async function removeBoard(ctx: Ctx, key: string): Promise<Done> {
	const r = await forChange(ctx, key);
	if (!r) return gone;
	await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${B} WHERE id = ?`, r.id);
		await ctx.db.run(`DELETE FROM ${ST} WHERE report = ?`, `board:${r.id}`);
		await ctx.core.audit('dashboard_removed', 'dashboard', r.id, { name: r.name });
	});
	return { ok: true, id: '', message: `${r.name} is deleted.` };
}
/** Makes one the first this person sees under Dashboards; an empty key goes back to the usual one. */
export async function openFirst(ctx: Ctx, key: string): Promise<Done> {
	const b = key ? await boardBy(ctx, key) : null;
	if (key && !b) return gone;
	await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${ST} WHERE staff_id = ? AND report LIKE 'board:%'`, ctx.staffId);
		if (b) await ctx.db.run(`INSERT INTO ${ST} (staff_id, report) VALUES (?, ?)`, ctx.staffId, `board:${key}`);
	});
	return { ok: true, id: key, message: b ? `${b.name} opens first now.` : 'The usual one opens first again.' };
}
/**
 * One step of arranging a dashboard, by the same rules as Home. Two people at once don't lose each other's step.
 * @param key Its number.
 * @param c The step.
 */
export async function arrangeBoard(ctx: Ctx, reports: StaffReports, key: string, c: Change): Promise<Done> {
	const kinds = kindsFor(reports, await goalsOf(ctx, reports));
	return ctx.core.transaction(async (): Promise<Done> => {
		const r = await forChange(ctx, key);
		if (!r) return gone;
		// What this person may not see stays where it is and isn't theirs to move.
		const layout: HomeLayout = { widgets: await widgetsOf(ctx.db, r), shortcuts: null }, done = change(layout, kinds, c, 'this dashboard');
		if (!done.ok) return done;
		await keep(ctx, r.id, done.layout.widgets);
		return { ok: true, id: done.id, message: '' };
	});
}
/** The goals there are, worked out. */
export async function goalsOf(ctx: Pick<Ctx, 'db'>, reports: StaffReports): Promise<GoalNow[]> {
	const out: GoalNow[] = [];
	for (const g of await goalRows(ctx.db)) { const n = await goalNow(reports, g); if (n) out.push(n); }
	return out;
}
/** A dashboard's widgets as the page draws them: what this person can't see, or isn't installed, is left out. */
export function placedOn(b: Pick<Board, 'widgets'>, kinds: Kind[]) {
	const by = new Map(kinds.map((k) => [k.key, k]));
	return b.widgets.flatMap((x) => {
		const k = by.get(x.key);
		if (!k) return [];
		const own = x.key === 'core.note' || x.key === 'core.heading';
		return [{
			id: x.id, key: x.key, at: `w-${x.id}-body`, title: !own && x.text ? x.text : k.title, about: k.about, icon: k.icon,
			size: k.sizes.includes(x.size) ? x.size : k.sizes[0], sizes: k.sizes, choice: choiceOf(k, x), choices: k.choices ?? [],
			words: k.words ?? null, text: x.text ?? '', own: !own && x.text ? x.text : undefined, body: null as WidgetBody | null, failed: false
		}];
	});
}
