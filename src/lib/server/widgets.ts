// Home's widgets (opencinecheck.com/docs/counter/home): the core's own, written to the same contract as a plugin's (HomeWidget in plugin-api.ts),
// what each person may add, what each one shows, and each person's layout in the database.
import { sql } from 'kysely';
import { can, pluginRole } from '../permissions.ts';
import { at, sameApp } from '../addresses.ts';
import { areaOf, beneath, MENU_AREAS, menuOf, type AreaKey, type MenuLink } from '../left-bar.ts';
import { actionWords } from '../activity.ts';
import { closedActions } from './activity.ts';
import { dayAt, dayText, startOfDay, timeText, whenText } from '../format.ts';
import { keepWords } from '../keep.ts';
import { fillTerms, lower } from '../terms.ts';
import { cut as cutTo, SIZE, type More } from '../more.ts';
import { type AttentionList, type HomeWidget, type StaffHome, type WidgetBody, type WidgetContext, type WidgetRow, type WidgetSize } from '../plugin-api.ts';
import { holderOfStaff } from './roles.ts';
import { change, choiceOf, FIRST_HOME, GROUPS, MOST_SHORTCUTS, MOST_WORDS, readLayout, ROWS_AT, SIZES, type Change, type HomeLayout, type Offered } from '../widgets.ts';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { readyOn } from './custody.ts';
import { pickupsOn } from './day-sheet.ts';
import { keepAtCounter } from './turnaround.ts';
import { enabledPlugins, hookContext, listLinks, waitingFor } from './plugins.ts';
import { menuLinks } from './left-bar.ts';
import { deleteSetting, readSettings, setSetting, type ProgramSettings } from './settings.ts';
import { systemStatus } from './status.ts';

/** Who is looking: their id, and what their role holds. */
export type Looker = { id: number; role: 'admin' | 'staff'; all: boolean; perms: readonly string[] };
/** A widget's body as the page draws it: the core's own long lists can also show more in place. */
export type Shown = Omit<WidgetBody, 'parts'> & { more?: More; parts?: Array<NonNullable<WidgetBody['parts']>[number] & { more?: More }> };
/** What the core's own widgets get besides: the page's address, for "Show more", and how many rows a person asked for. */
type CoreContext = WidgetContext & { s: Store | undefined; url: URL | null; step: number; settingsNow: ProgramSettings; who: Looker };
type CoreWidget = Omit<HomeWidget, 'load' | 'icon'> & { icon: string; words?: Offered['words']; load(ctx: CoreContext): Promise<Shown | null> | Shown | null };

const n = (v: number) => Number(v).toLocaleString('en-US');
const count = async (q: ReturnType<typeof sql>, s?: Store) => Number((await get<{ n: number }>(q, s))?.n ?? 0);
/** The first rows of a long list, with "Show more" on the page and only a count elsewhere. */
const part = <T>(ctx: CoreContext, rows: T[], key: string): { rows: T[]; more?: More } => (ctx.url ? cutTo(ctx.url, rows, key, 10, ctx.step) : { rows: rows.slice(0, ctx.rows) });
const outOn = sql`(SELECT count(*) FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id)`;
type Back = { id: number; borrower: string; return_at: string; dropped_at: string | null; items: number };
const booking = (id: number) => `/admin/bookings/${id}`;

/** Everything out that is due before a moment, or was dropped off and not scanned yet. */
const dueBefore = (end: Date, s?: Store) =>
	all<Back>(
		sql`SELECT b.id, br.name AS borrower, b.return_at, b.dropped_at, ${outOn} AS items FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.status = 'out' AND (b.return_at < ${end.toISOString()} OR b.dropped_at IS NOT NULL) ORDER BY b.return_at LIMIT 2000`,
		s
	);
/** Reserved, its return time gone by, and nobody ever came: it needs a new time or cancelling, so it doesn't sit there. */
const uncollected = (now: Date, s?: Store) => all<{ id: number; borrower: string; pickup_at: string }>(
	sql`SELECT b.id, br.name AS borrower, b.pickup_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
	    WHERE b.status = 'reserved' AND b.return_at <= ${now.toISOString()} AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)
	      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id) AND NOT EXISTS (SELECT 1 FROM bulk_moves bm WHERE bm.booking_id = b.id) ORDER BY b.return_at DESC LIMIT 2000`, s
);
/** When somebody comes, on a list whose title says the day: the time alone, or the day too when it is another one. */
const timeOn = (ctx: { now: Date; choice?: string | null }, at: string) => (dayText(at) === dayText(ctx.choice === 'tomorrow' ? dayAt(ctx.now, 1, 12) : ctx.now) ? timeText(at) : whenText(at));
const DAYS = [{ key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }, { key: 'week', label: 'Next 7 days' }];
const dayWords = (choice: string | null) => (choice === 'tomorrow' ? 'tomorrow' : choice === 'week' ? 'in the next 7 days' : 'today');
/** A line for each piece coming back that goes out again before the day ends. */
const marksFrom = (keep: Awaited<ReturnType<typeof keepAtCounter>>, id: number) => keep.filter((k) => k.from === id).map((k) => keepWords(k));

/** Where a recorded change can be opened. */
const PLACE: Record<string, string> = { booking: 'bookings', borrower: 'borrowers', item: 'items', kit: 'kits', model: 'models' };

const CORE: CoreWidget[] = [
	{ key: 'shortcuts', title: 'Shortcuts', about: 'The pages you open most, one press away. You choose which.', group: 'general', icon: 'bolt', sizes: ['full', 'half'], load: () => ({}) },
	{ key: 'counts', title: 'The day in numbers', about: 'How many pick up today, are due back today, and are late.', group: 'counter', icon: 'today', sizes: ['full', 'half'], async load(ctx) {
		const due = await dueBefore(dayAt(ctx.now, 1, 0), ctx.s), awaited = due.filter((b) => !b.dropped_at), late = awaited.filter((b) => b.return_at < ctx.now.toISOString()).length;
		return { tiles: [
			{ label: 'Picking up today', value: n((await pickupsOn(ctx.now, { phones: false, now: ctx.now, max: 2000 }, ctx.s)).length), href: '#core-pickups' },
			{ label: 'Due back today', value: n(awaited.length - late), href: '#core-due' },
			{ label: 'Overdue', value: n(late), ...(late ? { href: '#core-attention', tone: 'error' as const } : {}) }
		] };
	} },
	{ key: 'attention', title: 'Needs attention', about: 'Late gear, gear dropped off and not scanned, bookings that are short of gear, and bookings nobody collected. It shows itself only when there is something.', group: 'counter', icon: 'alert', sizes: ['full', 'half'], async load(ctx) {
		const t = ctx.settingsNow.terms,
			now = ctx.now.toISOString(),
			due = await dueBefore(ctx.now, ctx.s),
			late = due.filter((b) => !b.dropped_at && b.return_at < now),
			here = due.filter((b) => b.dropped_at),
			missed = await uncollected(ctx.now, ctx.s);
		const keep = due.length ? await keepAtCounter(ctx.now, { now: ctx.now }, ctx.s) : [];
		const row = (b: Back, note: string): WidgetRow => ({ ref: `#${b.id}`, text: b.borrower, href: booking(b.id), note, marks: marksFrom(keep, b.id) });
		const act = (list: AttentionList['list'], rows: Array<{ id: number }>) => listLinks(ctx.who, { list, count: rows.length, bookingIds: rows.slice(0, 200).map((b) => b.id) }, ctx.s);
		const one = (k: number) => lower(k === 1 ? t.booking : t.bookings), parts: NonNullable<Shown['parts']> = [];
		if (late.length) {
			const p = part(ctx, late, 'more-overdue');
			parts.push({
				tone: 'error', title: `${n(late.length)} ${one(late.length)} overdue`, more: p.more,
				rows: p.rows.map((b) => row(b, `${b.items} out • was due ${whenText(b.return_at)}`)), links: await act('overdue', late)
			});
		}
		if (here.length) {
			const p = part(ctx, here, 'more-dropped');
			parts.push({
				tone: 'info', title: `${n(here.length)} dropped off, to scan in`, more: p.more,
				rows: p.rows.map((b) => row(b, `${b.items} to scan • left ${whenText(b.dropped_at!)}`)), links: await act('dropped_off', here)
			});
		}
		const short = await all<{ id: number; borrower: string; pickup_at: string; missing: number; what: string }>(
			sql`SELECT b.id, br.name AS borrower, b.pickup_at, sum(x.needs - x.free) AS missing, min(coalesce(m.name, km.name)) || CASE WHEN count(*) > 1 THEN ' and more' ELSE '' END AS what
			    FROM booking_shortages x JOIN bookings b ON b.id = x.booking_id JOIN borrowers br ON br.id = b.borrower_id JOIN booking_lines l ON l.id = x.line_id
			    LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id
			    WHERE b.status = 'reserved' AND b.return_at > ${now} GROUP BY b.id, br.name, b.pickup_at ORDER BY b.pickup_at, b.id`,
			ctx.s
		);
		if (short.length) {
			const p = part(ctx, short, 'more-short');
			parts.push({
				tone: 'warn', title: `${n(short.length)} ${one(short.length)} short of ${lower(t.gear)}`, more: p.more,
				rows: p.rows.map((b) =>
					({ ref: `#${b.id}`, text: b.borrower, href: `${booking(b.id)}#short`, note: `${b.missing} missing: ${b.what} • pickup ${whenText(b.pickup_at)}` })), links: await act('short', short)
			});
		}
		if (missed.length) {
			const p = part(ctx, missed, 'more-uncollected');
			parts.push({
				tone: 'warn', title: `${n(missed.length)} ${one(missed.length)} nobody collected`,
				text: 'The return time has passed. Change it if the gear is still to go out, or cancel.', more: p.more,
				rows: p.rows.map((b) => ({ ref: `#${b.id}`, text: b.borrower, href: booking(b.id), note: `pickup was ${whenText(b.pickup_at)}` })),
				links: await act('not_collected', missed)
			});
		}
		return parts.length ? { parts } : { away: true, empty: 'Nothing needs attention.' };
	} },
	{ key: 'waiting', title: 'Waiting for you', about: 'What plugins hold for your answer: requests to approve, damage to look at. It shows itself only when there is something.', group: 'general', icon: 'bell', sizes: ['full', 'half', 'third'], async load(ctx) {
		const w = await waitingFor(ctx.who, ctx.s);
		return w.length ? { rows: w.map((x) => ({ text: `${n(x.count)} ${x.label}`, href: x.href })) } : { away: true, empty: 'Nothing is waiting for you.' };
	} },
	{ key: 'pickups', title: 'Picking up', about: 'Who comes for gear, when, and how much of it is ready.', group: 'counter', icon: 'checkout', sizes: ['half', 'full', 'third'], choices: DAYS, async load(ctx) {
		const at0 = (d: number) => dayAt(ctx.now, d, 0), t = ctx.settingsNow.terms;
		const list = ctx.choice === 'week'
			? (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((d) => pickupsOn(d ? at0(d) : ctx.now, { phones: false, now: ctx.now, max: 500 }, ctx.s)))).flat()
			: await pickupsOn(ctx.choice === 'tomorrow' ? at0(1) : ctx.now, { phones: false, now: ctx.now, max: 2000 }, ctx.s);
		const p = part(ctx, list, 'more-pickups'), ready = await readyOn(p.rows.map((b) => b.id), ctx.s), today = !ctx.choice || ctx.choice === 'today';
		return {
			title: `Picking up ${dayWords(ctx.choice)} (${n(list.length)})`, more: p.more, empty: `Nobody is picking up ${dayWords(ctx.choice)}.`,
			rows: p.rows.map((b) => {
				const r = ready.get(b.id), done = r && r.ready >= r.toGo;
				return {
					ref: `#${b.id}`, text: b.borrower, href: booking(b.id),
					when: timeOn(ctx, b.pickup_at), ...(b.partly ? { note: 'partly picked up' } : {}),
					...(r ? { badge: { text: done ? 'Ready' : `${r.ready} of ${r.toGo} ready`, tone: done ? ('ok' as const) : ('info' as const) } } : {}),
					print: { href: `${booking(b.id)}/list.pdf?kind=pull`, label: `Pull list for #${b.id} ${b.borrower}` }
				};
			}),
			links: [
				...(list.length ? [] : [{ label: `Make a ${lower(t.booking)}`, href: '/admin/bookings/new' }]),
				...(today && list.length > 1 ? [{ label: 'Pull lists for today’s pickups', href: '/admin/paper/pull.pdf', print: true }] : [])
			]
		};
	} },
	{ key: 'due', title: 'Due back', about: 'What is expected back, from whom and when.', group: 'counter', icon: 'checkin', sizes: ['half', 'full', 'third'], choices: DAYS, async load(ctx) {
		const from = ctx.choice === 'tomorrow' ? dayAt(ctx.now, 1, 0) : ctx.now, to = dayAt(ctx.now, ctx.choice === 'tomorrow' ? 2 : ctx.choice === 'week' ? 7 : 1, 0);
		const list = (await dueBefore(to, ctx.s)).filter((b) => !b.dropped_at && b.return_at >= from.toISOString()), p = part(ctx, list, 'more-due');
		const keep = list.length ? await keepAtCounter(ctx.now, { now: ctx.now }, ctx.s) : [];
		return {
			title: `Due back ${dayWords(ctx.choice)} (${n(list.length)})`, more: p.more, empty: `Nothing is due back ${dayWords(ctx.choice)}.`,
			rows: p.rows.map((b) => ({ ref: `#${b.id}`, text: b.borrower, href: booking(b.id), when: timeOn(ctx, b.return_at), note: `${b.items} out`, marks: marksFrom(keep, b.id) }))
		};
	} },
	{ key: 'week', title: 'The week ahead', about: 'How many pickups, or returns, each of the next 7 days has.', group: 'counter', icon: 'chart', sizes: ['half', 'full', 'third'], choices: [
		{ key: 'out', label: 'Pickups' }, { key: 'back', label: 'Returns' }
	], async load(ctx) {
		const back = ctx.choice === 'back', t = ctx.settingsNow.terms, items = [];
		for (let d = 0; d < 7; d++) {
			const a = d ? dayAt(ctx.now, d, 0) : startOfDay(ctx.now), b = dayAt(ctx.now, d + 1, 0), c = sql.raw(back ? 'return_at' : 'pickup_at');
			items.push({
				label: a.toLocaleDateString('en-US', { weekday: 'short', timeZone: ctx.zone }), say: dayText(a),
				value: await count(sql`SELECT count(*) AS n FROM bookings WHERE status IN ('reserved', 'out') AND ${c} >= ${a.toISOString()} AND ${c} < ${b.toISOString()}`, ctx.s)
			});
		}
		return { title: back ? 'Returns in the week ahead' : 'Pickups in the week ahead', chart: { items, over: 'time', unit: [lower(t.booking), lower(t.bookings)] } };
	} },
	{ key: 'latest', title: 'Latest {bookings}', about: 'The newest ones, and where each stands.', group: 'counter', icon: 'bookings', sizes: ['half', 'third', 'full'], async load(ctx) {
		const rows = await all<{ id: number; borrower: string; status: string; pickup_at: string }>(
			sql`SELECT b.id, br.name AS borrower, b.status, b.pickup_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.status <> 'draft' ORDER BY b.id DESC LIMIT ${ctx.rows}`,
			ctx.s
		);
		const say: Record<string, NonNullable<WidgetRow['badge']>> = {
			reserved: { text: 'Reserved', tone: 'info', status: 'reserved' }, out: { text: 'Out', tone: 'warn', status: 'out' }, returned: { text: 'Returned', tone: 'ok', status: 'returned' },
			cancelled: { text: 'Cancelled', tone: 'error', status: 'cancelled' }
		};
		return {
			rows: rows.map((b) => ({ ref: `#${b.id}`, text: b.borrower, href: booking(b.id), note: whenText(b.pickup_at), badge: say[b.status] })),
			empty: 'None yet.', links: [{ label: 'View all', href: '/admin/bookings?show=all' }]
		};
	} },
	{ key: 'out', title: 'Out now', about: 'How many pieces are with somebody.', group: 'counter', icon: 'swap', sizes: ['quarter', 'sixth', 'third'], async load(ctx) {
		const v = await count(sql`SELECT (SELECT count(*) FROM assignments WHERE in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves) AS n`, ctx.s),
			b = await count(sql`SELECT count(*) AS n FROM bookings WHERE status = 'out'`, ctx.s);
		return { number: { value: n(v), hint: `on ${n(b)} ${lower(b === 1 ? ctx.settingsNow.terms.booking : ctx.settingsNow.terms.bookings)}`, ...(ctx.can('reports') ? { href: '/admin/who' } : {}) } };
	} },
	{ key: 'late', title: 'Overdue', about: 'How many are late, and the one that is latest.', group: 'counter', icon: 'clock', sizes: ['quarter', 'sixth', 'third'], async load(ctx) {
		const rows = (await dueBefore(ctx.now, ctx.s)).filter((b) => !b.dropped_at && b.return_at < ctx.now.toISOString());
		return {
			number: {
				value: n(rows.length), hint: rows[0] ? `${rows[0].borrower}, since ${dayText(rows[0].return_at)}` : 'Everything is on time',
				...(rows.length ? { tone: 'error' as const, href: '/admin/bookings?show=overdue' } : {})
			}
		};
	} },
	{ key: 'gear', title: '{gear} in numbers', about: 'Models, pieces in service, kits, and what is in maintenance.', group: 'catalog', icon: 'gear', sizes: ['half', 'full'], async load(ctx) {
		const c = (q: ReturnType<typeof sql>) => count(q, ctx.s);
		return { tiles: [
			{ label: 'Models', value: n(await c(sql`SELECT count(*) AS n FROM models`)), href: '/admin/models' }, {
				label: 'Items in service', value: n(await c(sql`SELECT count(*) AS n FROM items WHERE status = 'in_service'`)), href: '/admin/items'
			},
			{ label: 'Kits', value: n(await c(sql`SELECT count(*) AS n FROM kits WHERE status NOT IN ('retired', 'lost')`)), href: '/admin/kits' }, {
				label: 'In maintenance', value: n(await c(sql`SELECT count(*) AS n FROM items WHERE status = 'maintenance'`)),
				href: '/admin/items?status=maintenance'
			}
		] };
	} },
	{ key: 'away', title: 'In maintenance', about: 'Pieces and kits that can’t go out until somebody puts them back in service.', group: 'care', icon: 'alert', sizes: ['third', 'half', 'full'], async load(ctx) {
		const rows = await all<{ id: number; code: string; name: string; kind: string }>(
			sql`SELECT * FROM (SELECT i.id, i.code, m.name, 'items' AS kind FROM items i JOIN models m ON m.id = i.model_id WHERE i.status = 'maintenance' UNION ALL SELECT k.id, k.code, km.name, 'kits' AS kind FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE k.status = 'maintenance') AS x ORDER BY name, code LIMIT 500`,
			ctx.s
		);
		return {
			title: `In maintenance (${n(rows.length)})`,
			rows: rows.slice(0, ctx.rows).map((r) => ({ ref: r.code, text: r.name, href: `/admin/${r.kind}/${r.id}` })),
			empty: 'Everything is in service.',
			links: rows.length > ctx.rows ? [{ label: 'View all', href: '/admin/items?status=maintenance' }] : []
		};
	} },
	{ key: 'labels', title: 'Labels to print', about: 'How many labels are on the print list.', group: 'catalog', icon: 'labels', sizes: ['quarter', 'sixth', 'third'], permission: 'labels', async load(ctx) {
		const v = await count(sql`SELECT count(*) AS n FROM label_queue WHERE printed_at IS NULL`, ctx.s);
		return { number: { value: n(v), hint: v ? 'on the print list' : 'The print list is empty', href: '/admin/labels?what=waiting' } };
	} },
	{ key: 'people', title: 'New {borrowers}', about: 'Who was added last.', group: 'people', icon: 'people', sizes: ['third', 'half'], permission: 'borrowers', async load(ctx) {
		const rows = await all<{ id: number; name: string; created_at: string }>(sql`SELECT id, name, created_at FROM borrowers WHERE forgotten_at IS NULL ORDER BY id DESC LIMIT ${ctx.rows}`, ctx.s);
		return {
			rows: rows.map((r) => ({ text: r.name, href: `/admin/borrowers/${r.id}`, note: `since ${dayText(r.created_at)}` })),
			empty: 'Nobody yet.', links: [{ label: 'View all', href: '/admin/borrowers' }]
		};
	} },
	{ key: 'recent', title: 'Where you left off', about: 'The records you worked on last, newest first.', group: 'general', icon: 'undo', sizes: ['half', 'third', 'full'], async load(ctx) {
		const rows = await all<{ entity: string; entity_id: number; action: string; at: string }>(
			sql`SELECT entity, entity_id, action, at FROM audit_log WHERE staff_id = ${ctx.staffId} AND entity_id IS NOT NULL AND entity IN (${sql.join(Object.keys(PLACE))}) ORDER BY id DESC LIMIT 200`,
			ctx.s
		);
		const seen = new Set<string>(), out: WidgetRow[] = [];
		for (const r of rows) {
			const k = `${r.entity}/${r.entity_id}`;
			if (out.length >= ctx.rows || seen.has(k) || (r.entity === 'borrower' && !ctx.can('borrowers'))) continue;
			seen.add(k);
			const id = Number(r.entity_id), named = await nameOf(r.entity, id, ctx.s);
			if (named) out.push({ ...named, href: `/admin/${PLACE[r.entity]}/${id}`, note: `${actionWords(r.action)} • ${whenText(r.at)}` });
		}
		return { rows: out, empty: 'What you work on shows up here.' };
	} },
	{ key: 'activity', title: 'Latest activity', about: 'What everybody did last, from the activity record.', group: 'general', icon: 'list', sizes: ['half', 'third', 'full'], permission: 'settings', async load(ctx) {
		const closed = ['signin', 'signin_refused', ...(await closedActions(ctx.can, ctx.s))];
		const rows = await all<{ action: string; at: string; who: string | null; entity: string; entity_id: number | null }>(
			sql`SELECT a.action, a.at, a.entity, a.entity_id, s.name AS who FROM audit_log a LEFT JOIN staff s ON s.id = a.staff_id WHERE a.action NOT IN (${sql.join(closed)}) ORDER BY a.id DESC LIMIT ${ctx.rows}`,
			ctx.s
		);
		return {
			rows: rows.map((r) =>
				({ text: actionWords(r.action), note: `${r.who ?? 'By itself'} • ${whenText(r.at)}`, ...(r.entity_id && PLACE[r.entity] ? { href: `/admin/${PLACE[r.entity]}/${r.entity_id}` } : {}) })),
			empty: 'Nothing yet.', links: [{ label: 'View all', href: '/admin/settings/activity' }]
		};
	} },
	{ key: 'system', title: 'System status', about: 'Whether everything that runs by itself still does: backups, email, plugins.', group: 'program', icon: 'shield', sizes: ['third', 'quarter', 'half'], permission: 'settings', async load(ctx) {
		const bad = (await systemStatus(ctx.now)).filter((c) => c.today);
		return bad.length
			? {
				rows: bad.slice(0, ctx.rows).map((c) => ({ text: c.name, note: c.says, badge: { text: 'Look', tone: 'error' as const } })),
				links: [{ label: 'Open System status', href: '/admin/settings/status' }]
			}
			: { text: 'Everything is running.', links: [{ label: 'Open System status', href: '/admin/settings/status' }] };
	} },
	{
		key: 'note', title: 'Note', about: 'Words of your own. Only you see them.', group: 'general', icon: 'doc',
		sizes: ['third', 'half', 'full', 'quarter'], words: { label: 'Your note', max: MOST_WORDS, lines: true }, load: () => ({})
	},
	{
		key: 'heading', title: 'Heading', about: 'A heading across the page, to group what is under it.', group: 'general', icon: 'minus',
		sizes: ['full'], words: { label: 'The heading', max: 80 }, load: () => ({})
	}
];

/** What a record is called, for a list that mixes them. */
async function nameOf(entity: string, id: number, s?: Store): Promise<Pick<WidgetRow, 'text' | 'ref'> | null> {
	if (entity === 'booking') {
		const r = await get<{ name: string }>(sql`SELECT br.name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ${id}`, s);
		return r ? { ref: `#${id}`, text: r.name } : null;
	}
	if (entity === 'borrower' || entity === 'model') {
		const r = await get<{ name: string }>(sql`SELECT name FROM ${sql.table(entity === 'model' ? 'models' : 'borrowers')} WHERE id = ${id}`, s);
		return r ? { text: r.name } : null;
	}
	const r = await get<{ name: string; code: string }>(
		entity === 'item'
			? sql`SELECT m.name, i.code FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${id}`
			: sql`SELECT km.name, k.code FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE k.id = ${id}`,
		s
	);
	return r ? { ref: r.code, text: r.name } : null;
}

const PICTURE = /^[a-z0-9]+$/;
type Found = { offer: Offered; load(o: { choice: string | null; rows: number; url: URL | null; step: number }): Promise<Shown | null> };

/** Links as they are opened: a plugin writes '/p/crm', the page needs '/admin/p/crm'. One that leaves the app is dropped. */
const link = (h: unknown): string | undefined => (typeof h === 'string' && (/^#[\w-]+$/.test(h) || sameApp(h)) ? at(h) : undefined);
/** A plugin's body with its links made real, and never more rows than fit. */
function madeReal(b: Shown, rows: number): Shown {
	const row = (r: WidgetRow): WidgetRow => ({ ...r, href: link(r.href), ...(r.print ? { print: link(r.print.href) ? { ...r.print, href: link(r.print.href)! } : undefined } : {}) });
	const real = <L extends { href: string }>(l: L[]) => l.flatMap((x) => (link(x.href) ? [{ ...x, href: link(x.href)! }] : [])).slice(0, 4);
	return {
		...b,
		...(b.number ? { number: { ...b.number, href: link(b.number.href) } } : {}),
		...(b.tiles ? { tiles: b.tiles.slice(0, 8).map((x) => ({ ...x, href: link(x.href) })) } : {}),
		...(b.rows ? { rows: b.rows.slice(0, rows).map(row) } : {}),
		...(b.parts ? { parts: b.parts.slice(0, 6).map((p) => ({ ...p, rows: p.rows.slice(0, rows).map(row), ...(p.links ? { links: real(p.links) } : {}) })) } : {}),
		...(b.links ? { links: real(b.links) } : {})
	};
}

/**
 * Every widget this person may put on their Home: the core's, then each installed plugin's. A plugin that fails is left out.
 * @param who Who is looking.
 * @param settings The program's settings, for its words.
 * @param only One widget's key: just its own plugin is asked.
 * @returns Each with the way to load it, by its key.
 */
async function widgetsFor(who: Looker, settings: ProgramSettings, s?: Store, only?: string): Promise<Map<string, Found>> {
	const out = new Map<string, Found>(), say = sayer(settings.terms);
	const base = await hookContext(s, {}, who.id), may = (p: string) => can(who, p);
	for (const w of CORE) {
		if (w.permission && !may(w.permission)) continue;
		out.set(`core.${w.key}`, {
			offer: {
				key: `core.${w.key}`, title: say(w.title), about: say(w.about), group: w.group ?? 'general', icon: w.icon,
				sizes: w.sizes ?? ['half', 'third', 'full'], choices: w.choices, slow: w.slow, words: w.words
			},
			load: async (o) => w.load({ ...base, now: new Date(), staffId: who.id, staffRole: who.role, can: may, ...o, s, settingsNow: settings, who })
		});
	}
	for (const { plugin, settings: own } of await enabledPlugins(s)) {
		if (!plugin.homeWidgets || (only && !only.startsWith(`${plugin.id}.`))) continue;
		try {
			const ctx = await hookContext(s, own, who.id), list = typeof plugin.homeWidgets === 'function' ? await plugin.homeWidgets(ctx) : plugin.homeWidgets;
			for (const w of list.slice(0, 40)) {
				if (!w || !/^[a-z0-9][a-z0-9_-]{0,60}$/.test(w.key) || !may(w.permission ?? `${plugin.id}.use`)) continue;
				const sizes = (w.sizes ?? ['half', 'third', 'full']).filter((x) => Object.hasOwn(SIZES, x)), icon = w.icon ?? plugin.icon ?? 'plug';
				out.set(`${plugin.id}.${w.key}`, {
					offer: {
						key: `${plugin.id}.${w.key}`, title: say(w.title).slice(0, 80), about: say(w.about).slice(0, 200),
						group: w.group && Object.hasOwn(GROUPS, w.group) ? w.group : 'general', icon: PICTURE.test(icon) ? icon : 'plug',
						sizes: sizes.length ? sizes : ['half'], choices: w.choices?.slice(0, 12), slow: w.slow
					},
					load: async (o) => {
						const b = await w.load({ ...ctx, now: new Date(), staffId: who.id, staffRole: pluginRole(who, plugin.id), can: may, choice: o.choice, rows: o.rows });
						return b ? madeReal(b, o.rows) : null;
					}
				});
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} widgets failed: ${(err as Error).message}`);
		}
	}
	return out;
}

/** Somebody on the staff as `Looker`, with what their role holds now. Null when they left. */
export async function lookerFor(staffId: number, s?: Store): Promise<Looker | null> {
	const h = await holderOfStaff(staffId, s);
	return h ? { id: staffId, role: h.all ? 'admin' : 'staff', all: h.all, perms: h.perms } : null;
}

/** What this person may add, for "Add a widget" and the API. */
export const offeredWidgets = async (who: Looker, s?: Store): Promise<Offered[]> => [...(await widgetsFor(who, await readSettings(s), s)).values()].map((f) => f.offer);

const FIRST = 'home_first';
const parsed = (v: string | undefined) => { try { return readLayout(JSON.parse(v ?? 'null')); } catch { return null; } };
/** The Home everybody starts from: an administrator's choice, or the app's own. */
export const firstHome = async (s?: Store): Promise<HomeLayout> => parsed((await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${FIRST}`, s))?.value) ?? FIRST_HOME;
/**
 * One person's Home.
 * @param staffId Whose.
 * @returns Their layout, or the one everybody starts from, and whether it is their own.
 */
export async function homeOf(staffId: number, s?: Store): Promise<{ layout: HomeLayout; own: boolean }> {
	const mine = parsed((await get<{ layout: string }>(sql`SELECT layout FROM home_layouts WHERE staff_id = ${staffId}`, s))?.layout);
	return mine ? { layout: mine, own: true } : { layout: await firstHome(s), own: false };
}
/** Keeps a person's Home. A look of their own, so it isn't on the activity record. */
export async function keepHome(staffId: number, layout: HomeLayout, s?: Store): Promise<void> {
	const v = JSON.stringify(layout), t = nowIso();
	await run(
		sql`INSERT INTO home_layouts (staff_id, layout, changed_at) VALUES (${staffId}, ${v}, ${t}) ON CONFLICT (staff_id) DO UPDATE SET layout = excluded.layout, changed_at = excluded.changed_at`,
		s
	);
}
/** Back to the Home everybody starts from. */
export const resetHome = async (staffId: number, s?: Store): Promise<void> => void (await run(sql`DELETE FROM home_layouts WHERE staff_id = ${staffId}`, s));
/** Makes a layout the one everybody without their own sees (null: the app's own again). Notes are one person's words, so they stay behind. */
export const setFirstHome = async (layout: HomeLayout | null, s?: Store): Promise<void> =>
	void (layout ? await setSetting(FIRST, JSON.stringify({ ...layout, widgets: layout.widgets.filter((w) => w.key !== 'core.note') }), s) : await deleteSetting(FIRST, s));

/** A shortcut: a page of the menu, or one of the things people start most. */
export interface Shortcut { href: string; label: string; icon: string; area: string; areaLabel: string; /** Among the first ones. */ everyday?: boolean }
/**
 * Every page this person may make a shortcut to, the things to start first.
 * @param who Whose rights count.
 * @param settings The program's own words for things.
 * @returns Only pages of what is switched on.
 */
export async function shortcutsFor(who: Looker, settings: ProgramSettings, s?: Store): Promise<Shortcut[]> {
	const t = settings.terms, name = (k: string) => MENU_AREAS.find((a) => a.key === k)!.label;
	const start: Array<Shortcut & { perm?: string }> = [
		{ href: '/admin/bookings/new', label: `New ${lower(t.booking)}`, icon: 'plus', area: 'operations', areaLabel: name('operations'), everyday: true, perm: 'bookings' },
		{ href: '/admin/borrowers/new', label: `Add a ${lower(t.borrower)}`, icon: 'people', area: 'operations', areaLabel: name('operations'), perm: 'borrowers' }
	];
	const links: MenuLink[] = await menuLinks(who, settings, s);
	return [
		...start.filter((x) => !x.perm || can(who, x.perm)).map(({ perm: _perm, ...x }) => x),
		...menuOf(links).flatMap((a) =>
			a.links.flatMap((l) =>
				[
					{ href: l.href, label: l.label, icon: l.icon, area: a.key, areaLabel: a.label, ...(l.everyday ? { everyday: true } : {}) },
					...beneath(l).map((x) => ({ ...x, icon: l.icon, area: a.key, areaLabel: a.label }))
				])),
		{ href: '/admin/learn', label: 'Guides', icon: 'book', area: 'learn', areaLabel: name('learn') }
	];
}
/** What stands as a button at the top of Home already: not among the shortcuts too, unless somebody chooses it. */
const IN_HEAD = ['/admin/scan', '/admin/bookings/new'];
/** The ones chosen, in their order; while none were ever chosen, the ones a counter needs first. A page this person may not open any more is left out. */
export function pickShortcuts(all: readonly Shortcut[], chosen: readonly string[] | null): Shortcut[] {
	return chosen ? chosen.flatMap((h) => all.find((x) => x.href === h) ?? []) : all.filter((x) => x.everyday && !IN_HEAD.includes(x.href)).slice(0, 8);
}

/**
 * The shortcuts to keep: the ones on screen in their new order, and each one that can't be shown now (its plugin is off)
 * still after the one it stood behind, so it is back in its place when the plugin is.
 * @param before As they were kept.
 * @param list The ones on screen, in their new order.
 * @param shown Every page that can be a shortcut now.
 */
export function withHidden(before: readonly string[], list: readonly string[], shown: ReadonlySet<string>): string[] {
	const out = [...list];
	before.forEach((h, i) => {
		if (shown.has(h) || out.includes(h)) return;
		const behind = before.slice(0, i).findLast((x) => out.includes(x));
		out.splice(behind === undefined ? 0 : out.indexOf(behind) + 1, 0, h);
	});
	return out;
}

/** Puts the program's words into a line that says {bookings}. A term in the middle of it is an ordinary word: “New customers”, not “New Customers”. */
const sayer = (terms: ProgramSettings['terms']) => (v: string) =>
	fillTerms(v.replace(/(?<=.)\{(\w+)\}/g, (all, k: string) => { const w = (terms as unknown as Record<string, string>)[k]; return typeof w === 'string' ? lower(w) : all; }), terms);

/** One widget as the page draws it. `body` is null while it is still to be asked for, `failed` when it couldn't be read. */
export interface PlacedWidget {
	id: string; key: string; at: string; title: string; about: string; icon: string; /** The area it belongs to, for its color. */ area: AreaKey; size: WidgetSize; sizes: WidgetSize[];
	choice: string | null; choices: Array<{ key: string; label: string }>; words: Offered['words'] | null; text: string; own?: string;
	body: Shown | null; failed: boolean
}

/** Its own words may say {bookings}, like its title in the list to choose from. A row, and words somebody typed, stay as they are. */
const worded = (b: Shown, say: (v: string) => string): Shown => {
	const links = <L extends { label: string }>(l: L[]) => l.map((x) => ({ ...x, label: say(x.label) }));
	return {
		...b, ...(b.title ? { title: say(b.title) } : {}), ...(b.empty ? { empty: say(b.empty) } : {}), ...(b.links ? { links: links(b.links) } : {}),
		...(b.number?.hint ? { number: { ...b.number, hint: say(b.number.hint) } } : {}), ...(b.tiles ? { tiles: links(b.tiles) } : {}),
		...(b.parts ? { parts: b.parts.map((p) => ({ ...p, title: say(p.title), ...(p.links ? { links: links(p.links) } : {}) })) } : {})
	};
};
/** Asks one widget for what it shows. A widget that fails costs its own place, never the page. */
async function ask(f: Found, say: (v: string) => string, choice: string | null, size: WidgetSize, url: URL | null, step: number): Promise<{ body: Shown | null; failed: boolean }> {
	try {
		return { body: worded((await f.load({ choice, rows: ROWS_AT[size], url, step })) ?? { empty: 'Nothing to show.' }, say), failed: false };
	} catch (err) {
		console.error(`widget ${f.offer.key} failed: ${(err as Error).message}`);
		return { body: null, failed: true };
	}
}

/**
 * A person's Home, ready to draw.
 * @param who Who is looking.
 * @param o `url` is the page's address, for "Show more"; `all` draws the slow widgets too (no JavaScript); `step` is how many rows "Show more" adds.
 * @returns The widgets in order, the shortcuts, what could be added, and whether the layout is this person's own.
 */
export async function homeFor(who: Looker, o: { url?: URL | null; all?: boolean; step?: number } = {}, s?: Store) {
	const settings = await readSettings(s), kinds = await widgetsFor(who, settings, s), { layout, own } = await homeOf(who.id, s), widgets: PlacedWidget[] = [];
	for (const w of layout.widgets) {
		const f = kinds.get(w.key);
		if (!f) continue;
		const choice = choiceOf(f.offer, w), size = f.offer.sizes.includes(w.size) ? w.size : f.offer.sizes[0];
		const got = f.offer.slow && !o.all ? { body: null, failed: false } : await ask(f, sayer(settings.terms), choice, size, o.url ?? null, o.step ?? SIZE);
		widgets.push({
			id: w.id, key: w.key, at: f.offer.words ? `${w.key.replace('.', '-')}-${w.id}` : w.key.replace('.', '-'), title: f.offer.title,
			about: f.offer.about, icon: f.offer.icon, area: areaOf(f.offer.group), size, sizes: f.offer.sizes, choice, choices: f.offer.choices ?? [],
			words: f.offer.words ?? null, text: w.text ?? '', ...got
		});
	}
	// A figure that jumps to a list further down goes to the bookings instead when that list isn't on this Home.
	const has = new Set(widgets.map((w) => `#${w.at}`));
	for (const w of widgets) for (const x of w.body?.tiles ?? []) if (x.href?.startsWith('#') && !has.has(x.href)) x.href = x.href === '#core-attention'
		? '/admin/bookings?show=overdue'
		: '/admin/bookings';
	const pages = await shortcutsFor(who, settings, s);
	return { own, widgets, shortcuts: pickShortcuts(pages, layout.shortcuts), pages, offered: [...kinds.values()].map((f) => f.offer), layout };
}

/**
 * What one widget shows, asked for on its own: a slow one after Home has opened, a preview, or an app.
 * @param key Its full key, "pricing.unpaid".
 * @param o The choice and the size it is asked for.
 * @returns Null when this person has no such widget.
 */
export async function widgetNow(who: Looker, key: string, o: { choice?: string | null; size?: string | null }, s?: Store): Promise<{ title: string; body: Shown | null; failed: boolean } | null> {
	const settings = await readSettings(s), f = (await widgetsFor(who, settings, s, key)).get(key);
	if (!f) return null;
	const size = f.offer.sizes.find((x) => x === o.size) ?? f.offer.sizes[0];
	return { title: f.offer.title, ...(await ask(f, sayer(settings.terms), choiceOf(f.offer, { choice: o.choice ?? undefined }), size, null, SIZE)) };
}

/** What came of a change: the widget it was about, or what to tell the person. */
export type Changed = { ok: true; id: string } | { ok: false; message: string };
/**
 * One change to a person's Home, by the rules of `change`. Two at once don't lose each other.
 * @param who Whose Home.
 * @param c The change.
 */
export async function changeHome(who: Looker, c: Change, s?: Store): Promise<Changed> {
	const offered = await offeredWidgets(who, s);
	return immediate(async () => {
		const r = change((await homeOf(who.id, s)).layout, offered, c);
		if (!r.ok) return r;
		await keepHome(who.id, r.layout, s);
		return { ok: true, id: r.id };
	}, s);
}
/**
 * One step with the shortcuts: the usual ones become this person's own the first time they change any.
 * @param who Whose.
 * @param step `add`, `remove`, `earlier`, `later`, `place` (before another one, or last) or `reset` (the usual ones).
 * @param href The page.
 * @param before With `place`: the one it goes before; anything else puts it last.
 * @returns Whether it was done, or why not.
 */
export async function changeShortcuts(who: Looker, step: string, href: string, before = '', s?: Store): Promise<Changed> {
	const pages = await shortcutsFor(who, await readSettings(s), s);
	return immediate(async () => {
		const { layout } = await homeOf(who.id, s);
		if (step === 'reset') { await keepHome(who.id, { ...layout, shortcuts: null }, s); return { ok: true, id: '' }; }
		const list = pickShortcuts(pages, layout.shortcuts).map((x) => x.href), i = list.indexOf(href);
		if (!pages.some((p) => p.href === href)) return { ok: false, message: 'That page can’t be a shortcut any more. Choose another one.' };
		if (step === 'add') { if (list.length >= MOST_SHORTCUTS) return { ok: false, message: `${MOST_SHORTCUTS} shortcuts at most. Remove one first.` }; if (i < 0) list.push(href); }
		else if (i < 0) return { ok: false, message: 'That shortcut isn’t on your Home any more.' };
		else {
			list.splice(i, 1);
			if (step === 'earlier') list.splice(Math.max(0, i - 1), 0, href);
			else if (step === 'later') list.splice(i + 1, 0, href);
			else if (step === 'place') { const to = list.indexOf(before); list.splice(to < 0 ? list.length : to, 0, href); }
			else if (step !== 'remove') return { ok: false, message: 'That isn’t something a shortcut can do.' };
		}
		await keepHome(who.id, { ...layout, shortcuts: withHidden(layout.shortcuts ?? [], list, new Set(pages.map((p) => p.href))) }, s);
		return { ok: true, id: '' };
	}, s);
}

/**
 * One step of arranging a Home, from the page's form or the API: a widget's, a shortcut's (`shortcut_…`), `reset`, and
 * for whoever may change settings `first` and `first_reset`, the Home everybody without their own starts from.
 * @param who Whose Home.
 * @param f The step in `do` and what it needs: `id`, `key`, `size`, `choice`, `text`, `before`, `href`.
 * @returns The widget it was about, or why it was refused.
 */
export async function arrangeHome(who: Looker, f: Record<string, string>, s?: Store): Promise<Changed> {
	const step = f.do ?? '';
	if (step === 'reset') { await resetHome(who.id, s); return { ok: true, id: '' }; }
	if (step === 'first' || step === 'first_reset') {
		if (!can(who, 'settings')) return { ok: false, message: 'Your role can’t choose the Home everybody starts from.' };
		const { layout } = await homeOf(who.id, s);
		await setFirstHome(step === 'first' ? layout : null, s);
		await audit(step === 'first' ? 'home_first_saved' : 'home_first_reset', 'settings', null, { widgets: layout.widgets.length }, who.id, s);
		return { ok: true, id: '' };
	}
	if (step.startsWith('shortcut_')) return changeShortcuts(who, step.slice(9), f.href ?? '', f.before ?? '', s);
	return changeHome(who, { ...f, before: f.before || null } as unknown as Change, s);
}
/**
 * One person's Home for the plugin API and the web API: `core.home`.
 * @returns Null when they are no longer on the staff.
 */
export async function staffHome(staffId: number, s?: Store): Promise<StaffHome | null> {
	const who = await lookerFor(staffId, s);
	if (!who) return null;
	return {
		now: async () => {
			const h = await homeFor(who, { all: true }, s);
			return {
				own: h.own,
				widgets: h.widgets.map((w) => ({ id: w.id, key: w.key, title: w.title, size: w.size, choice: w.choice, text: w.text, body: w.body, failed: w.failed })),
				shortcuts: h.shortcuts
			};
		},
		offered: async () => ({ widgets: await offeredWidgets(who, s), pages: await shortcutsFor(who, await readSettings(s), s) }),
		widget: (key, o = {}) => widgetNow(who, key, o, s),
		arrange: (step) => arrangeHome(who, step, s)
	};
}
