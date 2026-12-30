// Insights: count cards for Home, and the same as a CSV on a schedule, from a fixed list. It has no page of its own
// (it was the Dashboard under a second name); the Dashboard is where cards are seen and arranged. Counts only: never a
// person's name. Cards for labs, hours, rooms and productions appear only while those plugins are installed. Its
// tables from when it had a page of its own (each person's cards) stay, unused, as applied migrations do.
import type { HookContext, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { csvCell, day, mig, spans, toDay } from '../kit.ts';
import { formatMoney } from '../../lib/money.ts';
import { periodOf, type Period } from '../report-days.ts';
import { homeWidgets } from './home.ts';

const C = 'p_insights_cards';
type Ctx = Pick<PageContext, 'db' | 'now' | 'zone' | 'terms' | 'core'>;
interface Range { from: Date; to: Date }
export type Value =
	| { kind: 'stat'; label: string; value: number | string; hint?: string; /** The same count for the days before, and what to call them. */ before?: { value: number; words: string } }
	| {
		kind: 'bars'; title: string;
		items: Array<{ label: string; value: number; say?: string; /** Written after the bar in place of the number ("$1,200.00"). */ shown?: string }>;
		unit?: string | [string, string]; over?: 'time'; whole?: number; hint?: string
	}
	| { kind: 'list'; title: string; columns: string[]; rows: Array<Array<string | number | { text: string; href: string }>>; empty: string; hint?: string };
interface Card {
	key: string; chart?: true; now?: true; title: (t: Record<string, string>) => string; needs?: string;
	value(ctx: Ctx, r: Range): Promise<Value>
}

const low = (w: string | undefined, d: string) => (w ?? d).toLowerCase();
const n = (x: unknown) => Number(x ?? 0);
const iso = (d: Date) => d.toISOString();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CARDS: Card[] = [
	{ key: 'bookings', title: (t) => `${t.bookings ?? 'Bookings'} booked`, async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM bookings WHERE created_at >= ? AND created_at < ? AND status <> 'cancelled'`, iso(r.from), iso(r.to));
		return { kind: 'stat', label: `${ctx.terms.bookings ?? 'Bookings'} booked`, value: n(x?.n), hint: 'Made in these days, not counting cancelled ones' };
	} },
	{ key: 'checkouts', title: (t) => `${t.bookings ?? 'Bookings'} that went out`, async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(
			`SELECT count(DISTINCT booking_id) AS n FROM (SELECT booking_id FROM assignments WHERE out_at >= ? AND out_at < ? UNION SELECT booking_id FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?) AS x`,
			iso(r.from), iso(r.to), iso(r.from), iso(r.to)
		);
		return { kind: 'stat', label: `${ctx.terms.bookings ?? 'Bookings'} that went out`, value: n(x?.n), hint: 'Something was handed over in these days' };
	} },
	{ key: 'over_time', chart: true, title: (t) => `${t.bookings ?? 'Bookings'} that went out, over time`, async value(ctx, r) {
		// Each one counts once, when its first gear went out in these days.
		const rows = await ctx.db.all<{ out_at: string }>(
			`SELECT min(out_at) AS out_at FROM (SELECT booking_id, out_at FROM assignments WHERE out_at >= ? AND out_at < ? UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?) AS x GROUP BY booking_id`,
			iso(r.from), iso(r.to), iso(r.from), iso(r.to)
		);
		const when = rows.map((x) => new Date(x.out_at).getTime());
		return {
			kind: 'bars', over: 'time', title: `${ctx.terms.bookings ?? 'Bookings'} that went out, over time`,
			unit: [low(ctx.terms.booking, 'booking'), low(ctx.terms.bookings, 'bookings')],
			items: spans(r.from, r.to, ctx.zone).map((s) => ({ label: s.label, say: s.say, value: when.filter((w) => w >= s.from.getTime() && w < s.to.getTime()).length }))
		};
	} },
	{ key: 'items_out', now: true, title: () => 'Items out now', async value(ctx) {
		const x = await ctx.db.get<{ n: number }>(
			`SELECT (SELECT count(*) FROM assignments WHERE in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves) AS n`
		);
		return { kind: 'stat', label: 'Items out now', value: n(x?.n) };
	} },
	{ key: 'overdue', now: true, title: (t) => `Overdue ${low(t.bookings, 'bookings')}`, async value(ctx) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM bookings WHERE status = 'out' AND dropped_at IS NULL AND return_at < ?`, iso(ctx.now));
		return { kind: 'stat', label: `Overdue ${low(ctx.terms.bookings, 'bookings')}`, value: n(x?.n) };
	} },
	{ key: 'returned', title: () => 'Items checked in', async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(
			`SELECT (SELECT count(*) FROM assignments WHERE in_at >= ? AND in_at < ?) + (SELECT coalesce(sum(qty), 0) FROM bulk_moves WHERE kind = 'back' AND at >= ? AND at < ?) AS n`,
			iso(r.from), iso(r.to), iso(r.from), iso(r.to)
		);
		return { kind: 'stat', label: 'Items checked in', value: n(x?.n) };
	} },
	{ key: 'top_models', chart: true, title: (t) => `Most borrowed ${low(t.gear, 'gear')}`, async value(ctx, r) {
		const rows = await ctx.db.all<{ label: string; n: number }>(
			`SELECT m.name AS label, sum(x.n) AS n FROM (SELECT i.model_id, 1 AS n FROM assignments a JOIN items i ON i.id = a.item_id WHERE a.out_at >= ? AND a.out_at < ?
			   UNION ALL SELECT model_id, qty FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?) AS x JOIN models m ON m.id = x.model_id
			 GROUP BY m.id, m.name ORDER BY sum(x.n) DESC, lower(m.name) LIMIT 8`,
			iso(r.from), iso(r.to), iso(r.from), iso(r.to)
		);
		return { kind: 'bars', title: `Most borrowed ${low(ctx.terms.gear, 'gear')}`, items: rows.map((x) => ({ label: x.label, value: n(x.n) })), unit: ['time', 'times'] };
	} },
	{ key: 'by_weekday', chart: true, title: () => 'Checkouts by day of the week', async value(ctx, r) {
		const rows = await ctx.db.all<{ out_at: string }>(
			`SELECT min(out_at) AS out_at FROM (SELECT booking_id, out_at FROM assignments WHERE out_at >= ? AND out_at < ? UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?) AS x GROUP BY booking_id`,
			iso(r.from), iso(r.to), iso(r.from), iso(r.to)
		);
		const counts = [0, 0, 0, 0, 0, 0, 0];
		for (const x of rows) {
			const d = new Date(x.out_at).toLocaleDateString('en-US', { weekday: 'short', timeZone: ctx.zone });
			const i = WEEKDAYS.indexOf(d);
			if (i >= 0) counts[i]++;
		}
		return { kind: 'bars', over: 'time', title: 'Checkouts by day of the week', items: [1, 2, 3, 4, 5, 6, 0].map((i) => ({ label: WEEKDAYS[i], value: counts[i] })) };
	} },
	{ key: 'never_out', chart: true, title: (t) => `${t.gear ?? 'Gear'} nobody took out`, async value(ctx, r) {
		// Pieces here now that were here when the days began: something bought last week isn't unused.
		const pieces = await ctx.db.all<{ id: number; model_id: number }>(`SELECT id, model_id FROM items WHERE status = 'in_service' AND created_at < ?`, iso(r.from));
		const stock = await ctx.db.all<{ id: number; on_hand: number }>(`SELECT id, on_hand FROM models WHERE tracking = 'bulk' AND on_hand > 0 AND created_at < ?`, iso(r.from));
		const models = new Map((await ctx.db.all<{ id: number; name: string; category: string | null }>(
			`SELECT m.id, m.name, c.name AS category FROM models m LEFT JOIN categories c ON c.id = m.category_id`
		)).map((m) => [Number(m.id), m]));
		// Went out in these days, or was still out from before.
		const used = new Set((await ctx.db.all<{ model_id: number }>(
			`SELECT DISTINCT i.model_id FROM assignments a JOIN items i ON i.id = a.item_id WHERE a.out_at < ? AND (a.in_at IS NULL OR a.in_at > ?) UNION SELECT DISTINCT model_id FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?`,
			iso(r.to), iso(r.from), iso(r.from), iso(r.to)
		)).map((x) => Number(x.model_id)));
		const last = new Map((await ctx.db.all<{ model_id: number; at: string }>(
			`SELECT x.model_id, max(x.at) AS at FROM (SELECT i.model_id, a.out_at AS at FROM assignments a JOIN items i ON i.id = a.item_id UNION ALL SELECT model_id, at FROM bulk_moves WHERE kind = 'out') AS x GROUP BY x.model_id`
		)).map((x) => [Number(x.model_id), x.at]));
		const idle = new Map<number, { n: number; ids: number[] }>();
		for (const p of pieces) if (!used.has(Number(p.model_id))) {
			const had = idle.get(Number(p.model_id)) ?? { n: 0, ids: [] };
			had.n++;
			had.ids.push(Number(p.id));
			idle.set(Number(p.model_id), had);
		}
		for (const m of stock) if (!used.has(Number(m.id))) idle.set(Number(m.id), { n: Number(m.on_hand), ids: [] });
		const worth = await worthOf(ctx, [...idle.values()].flatMap((x) => x.ids), stock.map((m) => Number(m.id)).filter((id) => idle.has(id)));
		const rows = [...idle].map(([id, x]) =>
			({ m: models.get(id)!, id, n: x.n, last: last.get(id), cents: x.ids.length ? x.ids.reduce((t, i) => t + (worth.items[i] ?? 0), 0) : (worth.models[id] ?? 0) * x.n }));
		rows.sort((a, b) => b.cents - a.cents || b.n - a.n || a.m.name.localeCompare(b.m.name));
		return {
			kind: 'list', title: `${ctx.terms.gear ?? 'Gear'} nobody took out`, columns: ['Model', 'Category', 'Here', 'Last out', ...(worth.known ? ['Worth'] : [])],
			rows: rows.map((x) =>
				[
					{ text: x.m.name, href: `/models/${x.id}` }, x.m.category ?? 'None', x.n, x.last ? day(x.last, ctx.zone) : 'Never',
					...(worth.known ? [x.cents ? formatMoney(x.cents, worth.currency) : 'Not set'] : [])
				]),
			empty: pieces.length || stock.length
				? 'Everything went out at least once.'
				: `No ${low(ctx.terms.gear, 'gear')} was here before these days began.`, hint: 'What was here before these days began, and is ready to go out now.'
		};
	} },
	{ key: 'time_out', chart: true, title: () => 'Share of the time out, by category', async value(ctx, r) {
		const pieces = await ctx.db.all<{ id: number; created_at: string; category: string | null }>(
			`SELECT i.id, i.created_at, c.name AS category FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN categories c ON c.id = m.category_id WHERE i.status IN ('in_service', 'maintenance') AND i.created_at < ?`,
			iso(r.to)
		);
		const out = new Map<number, number>();
		for (const a of await ctx.db.all<{ item_id: number; out_at: string; in_at: string | null }>(
			`SELECT item_id, out_at, in_at FROM assignments WHERE out_at < ? AND (in_at IS NULL OR in_at > ?)`, iso(r.to), iso(r.from)
		)) {
			const ms = Math.min(a.in_at ? new Date(a.in_at).getTime() : Infinity, r.to.getTime()) - Math.max(new Date(a.out_at).getTime(), r.from.getTime());
			out.set(Number(a.item_id), (out.get(Number(a.item_id)) ?? 0) + Math.max(0, ms));
		}
		const sums = new Map<string, { n: number; out: number; all: number }>();
		for (const p of pieces) {
			const all = r.to.getTime() - Math.max(new Date(p.created_at).getTime(), r.from.getTime()), k = p.category ?? 'No category', had = sums.get(k) ?? { n: 0, out: 0, all: 0 };
			sums.set(k, { n: had.n + 1, all: had.all + all, out: had.out + Math.min(all, out.get(Number(p.id)) ?? 0) });
		}
		const items = [...sums].filter(([, x]) => x.all > 0).map(([label, x]) =>
			({ label, value: Math.round((x.out / x.all) * 1000) / 10 })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
		return {
			kind: 'bars', title: 'Share of the time out, by category', whole: 100, items: items.map((x) => ({ ...x, shown: `${x.value}%` })),
			hint: 'Of all the hours each piece was here, nights and weekends too, how many it was with somebody. Counted stock isn’t in it.'
		};
	} },
	{ key: 'worth', chart: true, now: true, title: (t) => `What the ${low(t.gear, 'gear')} is worth, by category`, async value(ctx) {
		const pieces = await ctx.db.all<{ id: number; category: string | null }>(
			`SELECT i.id, c.name AS category FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN categories c ON c.id = m.category_id WHERE i.status IN ('in_service', 'maintenance')`
		);
		const stock = await ctx.db.all<{ id: number; n: number; category: string | null }>(
			`SELECT m.id, m.on_hand AS n, c.name AS category FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE m.tracking = 'bulk' AND m.on_hand > 0`
		);
		const worth = await worthOf(ctx, pieces.map((p) => Number(p.id)), stock.map((m) => Number(m.id)));
		const sums = new Map<string, number>();
		let none = 0;
		const add = (category: string | null, cents: number | undefined, n: number) => {
			if (cents === undefined) none += n; else sums.set(category ?? 'No category', (sums.get(category ?? 'No category') ?? 0) + cents * n);
		};
		for (const p of pieces) add(p.category, worth.items[Number(p.id)], 1);
		for (const m of stock) add(m.category, worth.models[Number(m.id)], Number(m.n));
		const items = [...sums].map(([label, cents]) =>
			({ label, value: Math.round(cents) / 100, shown: formatMoney(cents, worth.currency) })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
		const all = [...sums.values()].reduce((t, c) => t + c, 0);
		return {
			kind: 'bars', title: `What the ${low(ctx.terms.gear, 'gear')} is worth, by category`, items,
			hint: !worth.known
				? 'Nothing has a value yet. Fill in Value on a model’s page: what replacing one costs.'
				: `${formatMoney(all, worth.currency)} in all, at replacement value. Lost and retired pieces aren’t in it.${none ? ` ${none.toLocaleString('en-US')} ${none === 1 ? 'piece has' : 'pieces have'} no value set.` : ''}`
		};
	} },
	{ key: 'lab_visits', needs: 'lab-checkin', title: () => 'Lab visits', async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_lab_checkin_visits WHERE in_at >= ? AND in_at < ?`, iso(r.from), iso(r.to));
		return { kind: 'stat', label: 'Lab visits', value: n(x?.n) };
	} },
	{ key: 'lab_now', now: true, needs: 'lab-checkin', title: () => 'In a lab now', async value(ctx) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_lab_checkin_visits WHERE out_at IS NULL`);
		return { kind: 'stat', label: 'In a lab now', value: n(x?.n) };
	} },
	{ key: 'hours', needs: 'time-tracking', title: () => 'Staff hours worked', async value(ctx, r) {
		const rows = await ctx.db.all<{ in_at: string; out_at: string }>(
			`SELECT in_at, out_at FROM p_time_tracking_shifts WHERE out_at IS NOT NULL AND removed_at IS NULL AND in_at < ? AND out_at > ?`,
			iso(r.to), iso(r.from)
		);
		const ms = rows.reduce((t, s) => t + Math.max(0, Math.min(new Date(s.out_at).getTime(), r.to.getTime()) - Math.max(new Date(s.in_at).getTime(), r.from.getTime())), 0);
		return {
			kind: 'stat', label: 'Staff hours worked', value: Math.round(ms / 360_000) / 10, hint: 'Closed shifts, not removed ones'
		}; // `needs` time-tracking: installed means its migrations ran, so removed_at exists
	} },
	{ key: 'rooms', needs: 'rooms', title: () => 'Room bookings', async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_rooms_requests WHERE status = 'approved' AND start_at >= ? AND start_at < ?`, iso(r.from), iso(r.to));
		return { kind: 'stat', label: 'Room bookings', value: n(x?.n), hint: 'Approved, starting in these days' };
	} },
	{ key: 'productions', needs: 'productions', title: () => 'Productions approved', async value(ctx, r) {
		const x = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_productions_items WHERE status = 'approved' AND decided_at >= ? AND decided_at < ?`, iso(r.from), iso(r.to));
		return { kind: 'stat', label: 'Productions approved', value: n(x?.n) };
	} }
];

/** What these pieces and counted models are worth, and in which currency. The core answers 2,000 at a time. */
async function worthOf(ctx: Pick<PageContext, 'core'>, items: number[], models: number[]) {
	const all = async (ids: number[], ask: (part: number[]) => Promise<{ values: Record<number, number> }>) => {
		const out: Record<number, number> = {};
		for (let i = 0; i < ids.length; i += 1000) Object.assign(out, (await ask(ids.slice(i, i + 1000))).values);
		return out;
	};
	const a = await all(items, (x) => ctx.core.itemValues(x)), b = await all(models, (x) => ctx.core.modelValues(x));
	const rates = await ctx.core.use<{ currency: string }>('pricing', 'rates', {}).catch(() => null);
	return { items: a, models: b, known: !!(Object.keys(a).length || Object.keys(b).length), currency: rates?.currency ?? 'USD' };
}

const offered = async (ctx: Pick<PageContext, 'core'>) => {
	const on = new Set(await ctx.core.installed());
	return CARDS.filter((c) => !c.needs || on.has(c.needs));
};

// Services for other plugins (Reports and dashboards): the same cards, counts only.
const termsOf = (a: Record<string, unknown>): Record<string, string> => {
	const t = a.terms && typeof a.terms === 'object' ? (a.terms as Record<string, unknown>) : {};
	return Object.fromEntries(Object.entries(t).filter(([k, v]) => /^[a-z]{1,20}$/.test(k) && typeof v === 'string').map(([k, v]) => [k, (v as string).slice(0, 60)]));
};
const argsOf = (args: unknown) => (args && typeof args === 'object' ? (args as Record<string, unknown>) : {});
/** The days another plugin asks about: `days`, or `from`, `to` and what to hold them against. */
const daysAsked = (a: Record<string, unknown>) => ({ days: a.days, from: a.from, to: a.to, was: a.was });
async function cardValue(ctx: HookContext, a: Record<string, unknown>): Promise<(Value & { key: string; title: string }) | null> {
	const c = (await offered(ctx)).find((x) => x.key === a.key);
	if (!c) return null;
	const terms = termsOf(a);
	const on = { db: ctx.db, now: ctx.now, zone: ctx.zone, terms, core: ctx.core }, p = periodOf(daysAsked(a), ctx.now, ctx.zone);
	const v = await c.value(on, p);
	if (c.now && !p.open) v.hint = `How it is now, whatever days are chosen.${v.hint ? ` ${v.hint}` : ''}`;
	const before = v.kind === 'stat' && !c.now && typeof v.value === 'number' && p.before ? await wasBefore(ctx, c, on, p.before) : null;
	return { ...v, ...(before ? { before } : {}), key: c.key, title: c.title(terms) };
}
/** The same count for the days before; null when the program (or the card's plugin) wasn't keeping count yet then, since "0 before" would read as growth. */
async function wasBefore(ctx: HookContext, c: Card, on: Ctx, b: NonNullable<Period['before']>): Promise<{ value: number; words: string } | null> {
	const first = await ctx.db.get<{ at: string | null }>('SELECT min(created_at) AS at FROM bookings');
	if (!first?.at || new Date(first.at) > b.from) return null;
	const was = await c.value(on, b), n = was.kind === 'stat' ? Number(was.value) : NaN;
	return Number.isFinite(n) && (n || !c.needs) ? { value: n, words: b.words } : null;
}
function valueCsv(v: Value): string[] {
	if (v.kind === 'stat') return [[v.label, v.value], ...(v.before ? [[`${v.label}, ${v.before.words}`, v.before.value]] : [])].map((r) => r.map(csvCell).join(','));
	if (v.kind === 'list') return v.rows.map((r) => [`${v.title}: ${typeof r[0] === 'object' ? r[0].text : r[0]}`, typeof r[2] === 'object' ? r[2].text : r[2]].map(csvCell).join(','));
	return v.items.map((x) => [`${v.title}: ${x.say ?? x.label}`, x.value].map(csvCell).join(','));
}

export const insights: Plugin = {
	id: 'insights',
	name: 'Insights',
	description: 'Count cards for Home: bookings made and gone out, what’s out, what’s overdue, what’s borrowed most. With Reports and dashboards they can be sent as a file too. It has no page of its own. Counts only, never names.',
	version: 1,
	category: 'Reports',
	bestFor: ['everyone'],
	worksWith: [{ id: 'dashboards', line: 'its counts go on a dashboard and in scheduled reports' }],
	icon: 'chart',
	adds: [
		'Count cards for the Dashboard, for the last days, a term or dates you choose, beside the time before',
		'A report of every card, or one, for scheduled reports', 'Lab, hours, room and production cards when those plugins are installed'
	],
	migrations: [
		mig('001_cards', `CREATE TABLE ${C} (staff_id INTEGER NOT NULL REFERENCES staff(id), card TEXT NOT NULL, sort INTEGER NOT NULL, PRIMARY KEY (staff_id, card));
CREATE TABLE p_insights_saved (staff_id INTEGER PRIMARY KEY REFERENCES staff(id))`)
	],
	// Every card is a widget for Home too, whether or not Dashboards is installed; not the three Home has already.
	homeWidgets: async (ctx) =>
		homeWidgets(
			(await offered(ctx)).filter((c) => !['items_out', 'overdue', 'lab_now'].includes(c.key)).map((c) => ({ key: c.key, title: c.title(ctx.terms ?? {}), chart: c.chart, now: c.now })),
			cardValue
		),
	provides: {
		/** The cards offered now: [{ key, title, chart? }] (`chart`: its figure is a chart, not a number). */
		async cards(ctx, args) {
			const terms = termsOf(argsOf(args));
			return (await offered(ctx)).map((c) => ({ key: c.key, title: c.title(terms), ...(c.chart ? { chart: true } : {}) }));
		},
		/** One card's figure for the last `days` (7, 30, 90 or 365), or from the day `from` to the day `to`, held against
		 *  `was` ({ name, from, to }: the term before) or the same number of days before: { kind: 'stat', label, value, hint?,
		 *  before?: { value, words } }, { kind: 'bars', title, items, unit?, over?, hint? } or { kind: 'list', title, columns,
		 *  rows, empty, hint? }, with its key and title; null for a card not offered. */
		value: (ctx, args) => cardValue(ctx, argsOf(args)),
		/** Reports another plugin may send as CSV: every card at once, or one. */
		async reports(ctx, args) {
			const terms = termsOf(argsOf(args));
			return [{ key: 'all', label: 'Every Insights card' }, ...(await offered(ctx)).map((c) => ({ key: c.key, label: `Insights: ${c.title(terms)}` }))];
		},
		/** A report as CSV: { title, filename, csv }, or null for one not offered. */
		async report(ctx, args) {
			const a = argsOf(args);
			const keys = a.key === 'all' ? (await offered(ctx)).map((c) => c.key) : [String(a.key ?? '')];
			const rows: string[] = [];
			let title = 'Every Insights card';
			for (const k of keys) {
				const v = await cardValue(ctx, { ...a, key: k });
				if (!v) continue;
				if (a.key !== 'all') title = v.title;
				rows.push(...valueCsv(v));
			}
			if (!rows.length && a.key !== 'all') return null;
			const p = periodOf(daysAsked(a), ctx.now, ctx.zone), what = a.key === 'all' ? 'all' : keys[0], dates = !!a.from && p.days > 0;
			const last = toDay(new Date(p.to.getTime() - 1), ctx.zone), first = toDay(p.from, ctx.zone);
			return {
				title: dates ? `${title}, ${first} to ${last}` : `${title}, last ${p.days} days`,
				filename: dates ? `insights-${what}-${first}-to-${last}.csv` : `insights-${what}-${p.days}-days.csv`,
				csv: ['Measure,Value', ...rows].join('\r\n') + '\r\n'
			};
		}
	}
};
