// The reports, worked out (opencinecheck.com/docs/plugins/dashboards): every installed plugin's figures, dimensions and reports together with the
// program's own, what one member of staff may see of them, and one report, figure or list by something over some days.
// The pages, the API, dashboards, targets, alerts and workflows all ask here, so a number is the same everywhere.
import { capital } from '../text.ts';
import { can } from '../permissions.ts';
import { at as real } from '../addresses.ts';
import { fillTerms, groupLabel, lower } from '../terms.ts';
import { parseDay, toDay, wall, parts as clock } from '../wall.ts';
import { addDays, addMonths, buckets, changed, dayCount, dayIn, EVERY, isGood, series, spanDays, SPANS, split, total, usualEvery, WAS, written, type DayRow, type Every, type Span, type Was } from '../figures.ts';
import { REPORT_SECTIONS, type Dimension, type Figure, type FigureNow, type FigureUnit, type HookContext, type Report, type ReportAsk, type ReportDays, type ReportList, type ReportNow, type ReportPart, type ReportSection, type StaffReports } from '../plugin-api.ts';
import type { Store } from './db.ts';
import { DIMENSIONS, FIGURES, REPORTS } from './core-figures.ts';
import { enabledPlugins, hookContext } from './plugins.ts';
import { lookerFor } from './widgets.ts';

const KEY = /^[a-z][a-z0-9_]{0,40}$/;
/** Text and money a list may hold at most, so one report can't fill the memory. */
const MOST_ROWS = 5000;
/** The days a report counts at most: ten years. */
const MOST_DAYS = 3660;
type Held<T> = { it: T; ctx: HookContext; owner: string; key: string };
type Range = { from: Date; to: Date };
/** Days as they were asked for: as moments, and as the first and last day. */
interface Days { now: Range; was: Range | null; about: ReportDays; wasStretches: ReturnType<typeof buckets>; every: Every }

/** `key` as its full name: one without a dot is the plugin's own. */
const full = (owner: string, key: string) => (key.includes('.') ? key : `${owner}.${key}`);
/** The first letter as a sentence wants it. */

/**
 * Which days a report counts, and which it is held against. Days that aren't over are held against the same number of
 * days, up to the same time of day: half a month beside a whole one always looks like a drop.
 * @param ask What was asked for. Anything unreadable is the last 30 days.
 * @param now The time.
 * @param zone The program's time zone.
 * @returns The days as moments and in words.
 */
export function daysOf(ask: ReportAsk, now: Date, zone: string): Days {
	const today = toDay(now, zone), isDay = (v: unknown): v is string => typeof v === 'string' && !!parseDay(v, zone);
	const typed = isDay(ask.from) && isDay(ask.to) && ask.from <= ask.to && dayCount(ask.from, ask.to) <= MOST_DAYS;
	const span = (Object.hasOwn(SPANS, String(ask.span)) ? ask.span : '30') as Span;
	const whole = typed ? { from: ask.from!, to: ask.to! } : spanDays(span, today);
	const last = whole.to > today ? today : whole.to, none = whole.from > today, open = last === today, from = whole.from;
	const p = clock(now, zone), sameTime = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(wall(y, m, dd, p.h, p.mi, zone).getTime() + (now.getTime() % 60_000)); };
	const end = (d: string) => (open ? sameTime(d) : parseDay(addDays(d, 1), zone)!);
	const n = none ? 0 : dayCount(from, last), wanted = (Object.hasOwn(WAS, String(ask.was)) ? ask.was : 'before') as Was;
	let was: Omit<NonNullable<ReportDays['was']>, 'stretches'> | null = null;
	const short = (a: string, b: string) => {
		const w = (d: string, y: boolean) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
		const y = b.slice(0, 4) !== today.slice(0, 4) || a.slice(0, 4) !== b.slice(0, 4);
		return a === b ? w(a, y) : `${w(a, y && a.slice(0, 4) !== b.slice(0, 4))} to ${w(b, y)}`;
	};
	if (!none && wanted !== 'none') {
		const named = ask.wasDays;
		if (wanted === 'before' && named && isDay(named.from) && isDay(named.to) && named.to < from) {
			const to = open && n < dayCount(named.from, named.to) ? addDays(named.from, n - 1) : named.to;
			was = { from: named.from, to, words: to === named.to ? named.name : `the first ${n} days of ${named.name}` };
		} else if (wanted === 'year') was = { from: addMonths(from, -12), to: addMonths(last, -12), words: 'the same days last year' };
		else if (!typed && !/^\d+$/.test(span)) {
			const k = span.endsWith('month') ? 1 : span.endsWith('quarter') ? 3 : 12, wf = addMonths(from, -k), top = addDays(from, -1), to = span.startsWith('last') ? top : addDays(wf, n - 1);
			was = { from: wf, to: to > top ? top : to, words: '' };
			was.words = short(was.from, was.to);
		} else was = { from: addDays(from, -n), to: addDays(from, -1), words: n === 1 ? 'the day before' : `the ${n} days before` };
	}
	const usual = usualEvery(from, last);
	let every = (Object.hasOwn(EVERY, String(ask.every)) ? ask.every : usual) as Every;
	if (every === 'day' && n > 400) every = 'week';
	const dates = short(from, whole.to), words = typed && ask.name ? ask.name.slice(0, 80) : !typed && /^\d+$/.test(span) ? SPANS[span].toLowerCase() : dates;
	const f = parseDay(from, zone)!;
	const wasStretches = was ? buckets(was.from, was.to, every) : [];
	return {
		now: none ? { from: f, to: f } : { from: f, to: open ? now : end(last) }, was: was ? { from: parseDay(was.from, zone)!, to: end(was.to) } : null, every,
		wasStretches,
		about: {
			from, to: whole.to, words, dates,
			was: was && { ...was, stretches: wasStretches.map((b) => ({ from: b.from, to: b.to, say: b.say })) }, every,
			stretches: none ? [] : buckets(from, last, every)
		}
	};
}

/**
 * The reports as one member of staff may see them.
 * @param staffId Whose rights, or null for a program's key that was given all of them.
 * @param now The time, for a test or a report of an earlier moment.
 * @param key For a program's key: whether it was given a right that a plugin keeps to administrators. Without it, it wasn't.
 * @returns Null when they left, or their role can't see reports.
 */
export async function staffReports(staffId: number | null, s?: Store, now?: Date, key?: (permission: string) => boolean): Promise<StaffReports | null> {
	const who = staffId === null ? { all: true, perms: [] } : await lookerFor(staffId, s);
	if (!who || !can(who, 'reports')) return null;
	const base = { ...(await hookContext(s, {}, staffId)), ...(now ? { now } : {}) }, terms = base.terms ?? {}, plugins = await enabledPlugins(s);
	// What nobody has until an administrator gives it, a key hasn't either: “every report” isn't a yes to that.
	const closed = new Set(staffId === null ? plugins.flatMap(({ plugin }) => (plugin.permissions ?? []).filter((d) => d?.admin).map((d) => d.key)) : []);
	const may = (p?: string) => !p || (can(who, p) && (!closed.has(p) || !!key?.(p)));
	const group = groupLabel(terms), currency = (await base.core.currency?.()) ?? 'USD';
	// The program's words, small in the middle of a line and with a capital at its start.
	const say = (t: string) => capital(t.replace(/\{(\w+)\}/g, (m, k: string) => lower(k === 'group' ? group : fillTerms(m, terms))));
	const kept = new Set<string>(), figures = new Map<string, Held<Figure>>(), dims = new Map<string, Held<Dimension>>(), reports = new Map<string, Held<Report>>();
	const take = (owner: string, ctx: HookContext, p: { figures?: Figure[]; dimensions?: Dimension[]; reports?: Report[] }) => {
		const own = owner === 'core' ? undefined : `${owner}.use`;
		for (const d of p.dimensions ?? []) if (KEY.test(d.key) && !dims.has(d.key) && may(d.permission)) dims.set(d.key, { it: d, ctx, owner, key: d.key });
		for (const f of p.figures ?? []) if (KEY.test(f.key)) {
			const key = `${owner}.${f.key}`;
			if (may(f.permission ?? own)) figures.set(key, { it: f, ctx, owner, key }); else kept.add(key);
			if (f.counts) counted.push([key, f.counts === 'income' ? 1 : -1]);
		}
		for (const r of p.reports ?? []) if (KEY.test(r.key) && may(own)) reports.set(`${owner}.${r.key}`, { it: r, ctx, owner, key: `${owner}.${r.key}` });
	};
	const counted: Array<[string, number]> = [];
	take('core', base, { figures: FIGURES, dimensions: DIMENSIONS, reports: REPORTS });
	for (const { plugin, settings } of plugins) if (plugin.figures || plugin.dimensions || plugin.reports) take(plugin.id, { ...base, settings }, plugin);

	// Profit is whatever is installed that says it is income or a cost. With no income there is nothing to call one.
	const earns = counted.some(([, t]) => t > 0);
	for (const [key, sum] of [['income', counted.filter(([, t]) => t > 0)], ['costs', counted.flatMap(([k, t]): Array<[string, number]> => (t < 0 ? [[k, 1]] : []))], ['profit', counted]] as const) {
		const f = figures.get(`core.${key}`);
		if (f && earns && sum.length) f.it = { ...f.it, sum: [...sum] };
		else figures.delete(`core.${key}`);
	}
	/** The figures one is made of, with how many times each counts. Nothing at all when this person may not see one of them: a
	 *  profit without the costs they can't see would be a wrong number, not a smaller one. */
	const madeOf = (key: string, times = 1, deep = 0): Array<{ f: Held<Figure>; times: number }> => {
		const f = figures.get(key);
		if (!f || deep > 4) return [];
		if (!f.it.sum) return [{ f, times }];
		const under = f.it.sum.map(([k, t]) => ({ k: full(f.owner, k), t }));
		if (under.some((x) => kept.has(x.k))) return [];
		const made = under.map((x) => ({ had: figures.has(x.k), of: madeOf(x.k, times * x.t, deep + 1) }));
		return made.some((x) => x.had && !x.of.length) ? [] : made.flatMap((x) => x.of);
	};
	/** The way from what a figure says to a dimension: `['model', 'category']`. Null when there is none. */
	const wayTo = (f: Held<Figure>, by: string): string[] | null => {
		let ways: string[][] = [[by]];
		for (let deep = 0; ways.length && deep < 6; deep++) {
			const next: string[][] = [];
			for (const w of ways) {
				const d = dims.get(w[0]);
				if (!d) continue;
				if (f.it.by?.includes(w[0])) return w;
				for (const t of [d.it.through ?? []].flat()) if (!w.includes(t)) next.push([t, ...w]);
			}
			ways = next;
		}
		return null;
	};
	const allOf = (key: string) => { const over = figures.get(key)?.it.over; return over ? [...madeOf(key), ...madeOf(full(figures.get(key)!.owner, over))] : madeOf(key); };
	const canBy = (key: string, by: string) => { const parts = allOf(key); return parts.length > 0 && parts.every((p) => wayTo(p.f, by)); };
	const byOf = (key: string) => [...dims.keys()].filter((d) => canBy(key, d));
	// A figure with nothing under it (all it is made of is gone) isn't there.
	const isThere = (key: string) => { const f = figures.get(key); return madeOf(key).length > 0 && (!f?.it.over || madeOf(full(f.owner, f.it.over)).length > 0); };

	const day = dayIn(base.zone), wday = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
	const hours = new Map<string, number>();
	const hourOf = (t: string) => {
		const k = `${t.slice(0, 14)}${Math.floor(Number(t.slice(14, 16)) / 15)}`;
		let h = hours.get(k);
		if (h === undefined) hours.set(k, (h = clock(new Date(t), base.zone).h));
		return h;
	};
	const had = new Map<string, Promise<DayRow[]>>(), leads = new Map<string, Record<string, string | number | null | undefined>>();
	/** A figure's rows over some days, each with the dimensions that are wanted. */
	async function rowsOf(key: string, r: Range, by: string[]): Promise<DayRow[]> {
		const held = figures.get(key)!;
		if (held.it.needs && !(await sumOf(full(held.owner, held.it.needs), r, [])).some((x) => x.value)) return [];
		if (held.it.over) return [...(await sumOf(key, r, by)).map((x) => ({ ...x, of: 0 })), ...(await rowsOf(full(held.owner, held.it.over), r, by)).map((x) => ({ ...x, of: x.value, value: 0 }))];
		return sumOf(key, r, by);
	}
	async function sumOf(key: string, r: Range, by: string[]): Promise<DayRow[]> {
		const out: DayRow[] = [];
		for (const { f, times } of madeOf(key)) {
			const ways = by.map((b) => wayTo(f, b)!), first = [...new Set(ways.map((w) => w[0]).filter((x) => x !== 'weekday' && x !== 'hour'))].sort();
			// What it may know straight away too: a model on a row of counted stock, which has no item.
			const wanted = [...new Set([...first, ...ways.flat()])];
			const memo = `${f.key} ${+r.from} ${+r.to} ${wanted.join()}`;
			if (!had.has(memo)) had.set(
				memo,
				f.it.load!({ ...f.ctx, now: base.now, from: r.from, to: r.to, by: wanted }).then((rows) => rows.map((x) => ({ ...x, value: Number(x.value), day: x.at ? day(x.at) : null })))
			);
			const rows = await had.get(memo)!;
			let made = times === 1 ? rows : rows.map((x) => ({ ...x, value: x.value * times }));
			for (const way of ways) {
				const last = way[way.length - 1];
				if (last === 'weekday' || last === 'hour') {
					made = made.map((x) => ({ ...x, in: { ...x.in, [last]: !x.at ? null : last === 'weekday' ? wday(x.day!) : x.at.length > 10 ? hourOf(x.at) : null } }));
					continue;
				}
				for (let i = 1; i < way.length; i++) {
					const [from, to] = [way[i - 1], way[i]],
						d = dims.get(to)!,
						need = [...new Set(made.flatMap((x) => (x.in?.[to] === undefined && x.in?.[from] !== undefined && x.in[from] !== null ? [String(x.in[from])] : [])))];
					const step = `${from} ${to}`, known = leads.get(step) ?? {}, ask = need.filter((k) => !Object.hasOwn(known, k));
					if (ask.length && d.it.lead) { const got = await d.it.lead(d.ctx, ask, from); for (const k of ask) known[k] = got[k] ?? null; }
					leads.set(step, known);
					made = made.map((x) => (x.in?.[to] !== undefined ? x : { ...x, in: { ...x.in, [to]: x.in?.[from] === undefined || x.in[from] === null ? null : known[String(x.in[from])] } }));
				}
			}
			out.push(...made);
		}
		return out;
	}
	const onlyOf = (ask: ReportAsk) => Object.entries(ask.only ?? {}).filter(([k, v]) => dims.has(k) && typeof v === 'string' && v !== '').slice(0, 6);
	/** The rows, narrowed to what was chosen. Null when the figure can't be told apart that way. */
	async function narrowed(key: string, r: Range, by: string[], only: Array<[string, string]>, but?: string): Promise<DayRow[] | null> {
		const use = only.filter(([k]) => k !== but);
		if (use.some(([k]) => !canBy(key, k))) return null;
		const rows = await rowsOf(key, r, [...new Set([...by, ...use.map(([k]) => k)])]);
		return use.length ? rows.filter((x) => use.every(([k, v]) => String(x.in?.[k] ?? '') === (v === '-' ? '' : v))) : rows;
	}
	const unitOf = (f: Figure): FigureUnit => f.unit ?? 'number';
	const text = (f: Figure, v: number | null) => written(v, f, currency);
	async function figureNow(key: string, d: Days, only: Array<[string, string]>): Promise<FigureNow | null> {
		const h = figures.get(key);
		if (!h || !isThere(key)) return null;
		const f = h.it, rows = await narrowed(key, d.now, [], only);
		if (!rows) return null;
		const before = d.was && !f.now ? await narrowed(key, d.was, [], only) : null, value = total(rows, f), was = before ? total(before, f) : null, by = changed(value, was);
		return {
			key, label: say(f.label), about: say(f.about), unit: unitOf(f), now: !!f.now, section: f.section, value, shown: text(f, value), was, was_shown: before ? text(f, was) : null, change: by, good: isGood(f, by),
			series: f.now ? [] : series(rows, d.about.stretches, f), was_series: before ? series(before, d.wasStretches, f).slice(0, d.about.stretches.length) : [], by: byOf(key)
		};
	}
	async function named(by: string, keys: string[]): Promise<Record<string, { label: string; href?: string }>> {
		const d = dims.get(by)!;
		return keys.length ? d.it.names(d.ctx, keys) : {};
	}
	const dimLabel = (by: string) => say(dims.get(by)!.it.label);
	const IN_ORDER = new Set(['weekday', 'hour']);
	async function partNow(key: string, by: string, title: string, d: Days, only: Array<[string, string]>, top: number): Promise<ReportPart | null> {
		const h = figures.get(key);
		if (!h || !dims.has(by) || !canBy(key, by)) return null;
		const f = h.it, rows = await narrowed(key, d.now, [by], only);
		if (!rows) return null;
		const before = d.was && !f.now ? await narrowed(key, d.was, [by], only) : null;
		let all = split(rows, before, by, f).filter((p) => p.value !== null);
		if (IN_ORDER.has(by)) all = all.filter((p) => p.key !== null).sort((a, b) => Number(a.key) - Number(b.key));
		const shown = all.slice(0, IN_ORDER.has(by) ? 24 : top), rest = all.slice(shown.length), names = await named(by, shown.flatMap((p) => p.key ?? []));
		const sum = f.average || f.unit === 'percent' ? null : rest.reduce((t, p) => t + (p.value ?? 0), 0);
		return {
			title, figure: key, unit: unitOf(f), by, by_label: dimLabel(by),
			rows: shown.map((p) => {
				const n = p.key === null ? null : names[p.key], c = changed(p.value, p.was);
				return {
					key: p.key, label: p.key === null ? `No ${lower(dimLabel(by))}` : (n?.label || `#${p.key}`), href: n?.href ? real(n.href) : null,
					value: p.value, shown: text(f, p.value), share: p.share, was: p.was, was_shown: before ? text(f, p.was) : null, change: c,
					good: isGood(f, c)
				};
			}),
			more: rest.length ? { count: rest.length, value: sum, shown: sum === null ? null : text(f, sum) } : null
		};
	}
	const inSection = (r: Held<Report>) => (Object.hasOwn(REPORT_SECTIONS, r.it.section) ? r.it.section : 'bookings');
	/** What other plugins put under a report. */
	const added = (key: string) => [...reports.values()].filter((r) => r.it.of === key);
	const figuresOf = (r: Held<Report>) => [...new Set([r, ...added(r.key)].flatMap((x) => x.it.figures.map((k) => full(x.owner, k))))].filter(isThere);
	/** A report is there when its first figure is: one about profit with only the income left would mislead. */
	const shows = (r: Held<Report>) => !r.it.of && !!r.it.figures[0] && isThere(full(r.owner, r.it.figures[0]));
	const sectionLabel = (k: ReportSection) => say(REPORT_SECTIONS[k].label);
	async function listNow(l: ReportList, h: Held<Report>, d: Days, most: number) {
		const all = (await l.load({ ...h.ctx, now: base.now, from: d.now.from, to: d.now.to, by: [] })).slice(0, MOST_ROWS);
		const cell = (c: string | number | { text: string; href?: string } | { cents: number }) =>
			(typeof c === 'number'
				? { text: c.toLocaleString('en-US'), figure: true as const }
				: typeof c === 'string'
					? { text: c }
					: 'cents' in c ? { text: written(c.cents, { unit: 'money' }, currency), figure: true as const } : { text: c.text, ...(c.href ? { href: real(c.href) } : {}) });
		return {
			key: `${h.key}.${l.key}`, title: say(l.title), about: l.about ? say(l.about) : '', columns: l.columns.map(say), empty: say(l.empty),
			rows: all.slice(0, most).map((r) => r.map(cell)), count: all.length
		};
	}
	/** Each list there is, with the report it stands in. */
	const listsNow = () =>
		[...reports.values()].flatMap((h) => {
			const home = h.it.of ? reports.get(h.it.of) : h;
			return home && shows(home) ? (h.it.lists ?? []).filter((l) => may(l.permission)).map((l) => ({ h, l, home, key: `${h.key}.${l.key}` })) : [];
		});
	/** The first report a figure is in. */
	const reportOf = (key: string) => [...reports.values()].find((r) => shows(r) && figuresOf(r).includes(key))?.key ?? null;
	const topOf = (ask: ReportAsk) => Math.max(1, Math.min(1000, Math.floor(Number(ask.top)) || 10));

	return {
		currency,
		write: (key, v) => { const f = figures.get(key); return written(v, f ? f.it : {}, currency); },
		sections: () =>
			(Object.keys(REPORT_SECTIONS) as ReportSection[]).map((key) =>
				({
					key, label: sectionLabel(key), icon: REPORT_SECTIONS[key].icon,
					reports: [...reports.values()].filter((r) => inSection(r) === key && shows(r)).map((r) => ({ key: r.key, title: say(r.it.title), about: say(r.it.about), words: r.it.words ?? '' }))
				})).filter((x) => x.reports.length),
		figures: () =>
			[...figures.values()].filter((h) => isThere(h.key)).map((h) =>
				({
					key: h.key, label: say(h.it.label), about: say(h.it.about), section: h.it.section, section_label: sectionLabel(h.it.section),
					unit: unitOf(h.it), average: !!h.it.average, now: !!h.it.now, good: h.it.good ?? null,
					by: byOf(h.key).map((k) => ({ key: k, label: dimLabel(k) })), report: reportOf(h.key)
				})),
		lists: () => listsNow().map((x) => ({ key: x.key, title: say(x.l.title), about: x.l.about ? say(x.l.about) : '', section: inSection(x.home), report: x.home.key })),
		async report(key, ask = {}) {
			const r = reports.get(key);
			if (!r || !shows(r)) return null;
			const d = daysOf(ask, base.now, base.zone), only = onlyOf(ask), top = topOf(ask), all = [r, ...added(key)];
			const got: FigureNow[] = [];
			for (const k of figuresOf(r)) { const f = await figureNow(k, d, only); if (f) got.push(f); }
			const wanted = got.find((f) => f.key === ask.figure && !f.now) ?? got.find((f) => !f.now);
			const parts: ReportPart[] = [], ways = new Map<string, string>();
			for (const h of all) for (const p of h.it.parts ?? []) {
				const k = full(h.owner, p.figure);
				if (!isThere(k) || !canBy(k, p.by)) continue;
				if (!IN_ORDER.has(p.by) && !ways.has(p.by)) ways.set(p.by, k);
				const made = await partNow(k, p.by, say(p.title), d, only, top);
				if (made) parts.push(made);
			}
			const lists: ReportNow['lists'] = [];
			for (const h of all) for (const l of h.it.lists ?? []) if (may(l.permission)) lists.push(await listNow(l, h, d, Math.max(top, 10)));
			const left: string[] = [];
			for (const h of all) { const words = await h.it.unfinished?.({ ...h.ctx, now: base.now, from: d.now.from, to: d.now.to, by: [] }); if (words) left.push(words); }
			const filters: ReportNow['filters'] = [];
			for (const [by, k] of ways) {
				const keys = split((await narrowed(k, d.now, [by], only, by)) ?? [], null, by, figures.get(k)!.it).slice(0, 200).flatMap((p) => p.key ?? []),
					chosen = only.find(([x]) => x === by)?.[1] ?? null;
				if (chosen && chosen !== '-' && !keys.includes(chosen)) keys.push(chosen);
				const names = await named(by, keys);
				filters.push({
					by, label: dimLabel(by), chosen,
					options: keys.map((x) => ({ key: x, label: names[x]?.label || `#${x}` })).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))
				});
			}
			return {
				key, title: say(r.it.title), about: say(r.it.about), section: inSection(r), section_label: sectionLabel(inSection(r)),
				at: base.now.toISOString(), days: d.about, figures: got, drawn: wanted?.key ?? null, parts, lists,
				unfinished: left.length ? say(left.join(' ')) : null, filters
			};
		},
		async read(keys, ask = {}) {
			const d = daysOf(ask, base.now, base.zone), only = onlyOf(ask), out: FigureNow[] = [];
			for (const k of [...new Set(keys)].slice(0, 60)) { const f = await figureNow(k, d, only); if (f) out.push(f); }
			return { days: d.about, figures: out };
		},
		async list(key, ask = {}) {
			const x = listsNow().find((l) => l.key === key), d = daysOf(ask, base.now, base.zone);
			return x ? { days: d.about, list: await listNow(x.l, x.h, d, topOf(ask)) } : null;
		},
		async part(figure, by, ask = {}) {
			const h = figures.get(figure), d = daysOf(ask, base.now, base.zone);
			if (!h || !dims.has(by)) return null;
			const p = await partNow(figure, by, `${say(h.it.label)}: ${lower(dimLabel(by))}`, d, onlyOf(ask), topOf(ask));
			return p && { days: d.about, part: p };
		}
	};
}
