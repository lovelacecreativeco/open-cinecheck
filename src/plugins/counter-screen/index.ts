// Counter screen: a display for an office or a counter, read from across the room. One page, three panels side by
// side on a wide screen (stacked on a phone): what is picked up today, what is due back today and what is overdue,
// each a big count and the first few names with their booking numbers and times. It updates itself every minute
// (in place with JavaScript, a meta refresh without it) and can be locked as a kiosk. Names and booking numbers only: never an
// email, a phone, a note or what the gear is. A setting shows first names only.
import type { Block, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { dayAt, timeOnly } from '../kit.ts';

// Another day's row carries only its date ("Dec 8"), so each row stays one line on a wall screen.
const monthDay = (at: Date, tz: string) => at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz });

/** Seconds between reloads. */
export const REFRESH_SECONDS = 60;
/** Names each panel lists on a locked wall screen, at most: the type is sized from the screen and steps down as the
 *  list grows (Screen.svelte), so eight fit on a 1080p screen before "and N more". */
export const LOCKED_ROWS = 8;

export interface Entry { id: number; name: string; at: string; time: string }
export interface Panel { key: 'pickups' | 'due' | 'overdue'; title: string; count: number; entries: Entry[]; empty: string; more: number }
export type Screen = { title: string; panels: Panel[]; updated: string; refresh: number; locked: boolean; booking: string };

type Ctx = { db: PluginDb; now: Date; zone: string; terms?: Record<string, string>; settings: Record<string, unknown> };

const n = (x: unknown) => Number(x ?? 0);
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';
/** How many names each panel lists (the setting, kept to 0–20). */
const rowsOf = (s: Record<string, unknown>) => Math.max(0, Math.min(20, Math.round(Number(s.rows ?? 8)) || 0));

// A booking partly picked up today (some gear out, the rest still to come) is still a pickup, as on Home. A line's
// units out: each kit once, each loose item once, plus counted pieces.
const SHORT = `EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND l.qty > (SELECT count(DISTINCT a.kit_id) + count(DISTINCT CASE WHEN a.kit_id IS NULL THEN a.item_id END) FROM assignments a WHERE a.line_id = l.id) + (SELECT coalesce(sum(bm.qty), 0) FROM bulk_moves bm WHERE bm.line_id = l.id AND bm.kind = 'out'))`;

/** The three panels, worked out from the bookings now. Exported for tests. */
export async function screenData(ctx: Ctx): Promise<Panel[]> {
	const now = ctx.now.toISOString();
	const start = dayAt(ctx.now, 0, 0, 0, ctx.zone).toISOString();
	const end = dayAt(ctx.now, 1, 0, 0, ctx.zone).toISOString();
	const limit = rowsOf(ctx.settings);
	const first = ctx.settings.firstNames === true;
	const t = ctx.terms ?? {};
	const bookings = (t.bookings || 'Bookings').toLowerCase();
	const name = (s: string) => (first ? firstName(s) : s.trim());

	const pickWhere = `((b.status = 'reserved' AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)) OR (b.status = 'out' AND b.pickup_at >= ? AND ${SHORT})) AND b.pickup_at < ? AND b.return_at > ?`;
	const pickArgs = [start, end, now];
	const dueWhere = `b.status = 'out' AND b.dropped_at IS NULL AND b.return_at >= ? AND b.return_at < ?`;
	const dueArgs = [now, end];
	const lateWhere = `b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ?`;
	const lateArgs = [now];

	async function panel(key: Panel['key'], title: string, where: string, args: string[], col: 'pickup_at' | 'return_at', empty: string): Promise<Panel> {
		const count = n((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM bookings b WHERE ${where}`, ...args))?.n);
		const rows = limit
			? await ctx.db.all<{ id: number; name: string; at: string }>(
				`SELECT b.id, br.name, b.${col} AS at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${where} ORDER BY b.${col}, b.id LIMIT ${limit}`,
				...args
			)
			: [];
		const entries = rows.map((r) => {
			const at = new Date(r.at);
			// Today's times are a time ("3 PM"); another day's carry the date ("Dec 8").
			const today = at.toISOString() >= start && at.toISOString() < end;
			return { id: n(r.id), name: name(r.name), at: at.toISOString(), time: today ? timeOnly(at, ctx.zone) : monthDay(at, ctx.zone) };
		});
		return { key, title, count, entries, empty, more: Math.max(0, count - entries.length) };
	}

	return [
		await panel('pickups', 'Picking up today', pickWhere, pickArgs, 'pickup_at', `No ${bookings} to pick up today.`),
		await panel('due', 'Due back today', dueWhere, dueArgs, 'return_at', 'Nothing is due back today.'),
		await panel('overdue', 'Overdue', lateWhere, lateArgs, 'return_at', 'Nothing is overdue.')
	];
}

async function screen(ctx: PageContext): Promise<Screen> {
	// Locked on a wall screen the type fills the screen, so each panel lists at most eight names; the rest are counted.
	const settings = ctx.kiosk ? { ...ctx.settings, rows: Math.min(rowsOf(ctx.settings), LOCKED_ROWS) } : ctx.settings;
	const panels = await screenData({ ...ctx, settings });
	return { title: 'Counter screen', panels, updated: timeOnly(ctx.now, ctx.zone), refresh: REFRESH_SECONDS, locked: !!ctx.kiosk, booking: ctx.terms.booking || 'Booking' };
}

export const counterScreen: Plugin = {
	id: 'counter-screen',
	name: 'Counter screen',
	description: 'A screen for the office or the counter, readable from across the room. It shows today’s pickups, what is due back today and what is overdue, with counts and the first few names. It updates itself every minute.',
	version: 1,
	category: 'Reports',
	bestFor: ['everyone'],
	icon: 'clock',
	adds: [
		'A Counter screen page: pickups today, due back today and overdue, in large type',
		'Reloads itself every minute; lock it as a kiosk on a wall screen', 'Names and booking numbers only (first names only if you choose)'
	],
	migrations: [],
	settings: [
		{ key: 'firstNames', label: 'Show first names only', type: 'boolean', default: false, hint: 'For a screen people walking by can see: “Ada” instead of “Ada Park”.' },
		{
			key: 'rows', label: 'Names to list in each panel', type: 'number', default: 8, min: 0, max: 20,
			hint: 'The rest are counted (“and 4 more”). 0 shows the counts only. A locked wall screen lists at most 3, so the type can fill the screen.'
		}
	],
	menu: [{ label: 'Counter screen', href: '/p/counter-screen', group: 'counter', icon: 'clock' }],
	pages: {
		'': {
			async load(ctx) {
				const panels = await screenData(ctx);
				const blocks: Block[] = [
					{ type: 'stats', items: panels.map((p) => ({ label: p.title, value: p.count })) },
					{ type: 'links', head: true, items: [{ label: 'Open the counter screen', href: '/p/counter-screen/screen', primary: true }] },
					{
						type: 'text', muted: true,
						text: `The screen shows names and ${(ctx.terms.booking || 'booking').toLowerCase()} numbers in large type and updates itself every minute. On a wall screen, open it and press Lock this screen as a kiosk: the menu is hidden until a staff member types their password.`
					}
				];
				if (ctx.staffRole === 'admin') blocks.push({
					type: 'links', style: 'plain',
					items: [{ label: 'Show first names only, or fewer names (its settings)', href: '/settings/plugins/counter-screen' }]
				});
				return { title: 'Counter screen', intro: 'Today at the counter, for a screen people can read from across the room.', blocks };
			}
		},
		screen: { kiosk: true, load: screen }
	}
};
