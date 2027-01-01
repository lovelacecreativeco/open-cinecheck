// Walk-in checkout: someone at the counter with nothing booked. Choose them; it's picked up now and due back the
// next day at a set hour (settings), and the page goes straight to scanning, each label adding itself to the booking.
import type { Block, Plugin } from '../../lib/plugin-api.ts';
import { lw, borrowerField, cap, dayAt, intOf, kept, mig, refuse, str, when } from '../kit.ts';

const W = 'p_walk_in_bookings';

/** Due back `days` days from now at the hour; if that is under an hour away, a day later. */
export function walkInReturn(now: Date, zone: string, s: Record<string, unknown>): Date {
	const days = Math.min(60, Math.max(0, Math.floor(Number(s.returnDays ?? 1)) || 0));
	const hour = Math.min(23, Math.max(0, Math.floor(Number(s.returnHour ?? 15))));
	let at = dayAt(now, days, hour, 0, zone);
	if (at.getTime() - now.getTime() < 3_600_000) at = dayAt(now, days + 1, hour, 0, zone);
	return at;
}

export const walkIn: Plugin = {
	id: 'walk-in',
	name: 'Walk-in checkout',
	description: 'For someone at the counter with nothing booked: choose them and start scanning. It’s due back the next day at a set time.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'high-school', 'higher-ed'],
	icon: 'hands',
	adds: ['A Walk-in page: choose who, then scan each label', 'Due back the next day at the hour you set', 'Today’s walk-ins in one list'],
	settings: [
		{ key: 'returnDays', label: 'Due back after this many days', type: 'number', default: 1, min: 0, max: 60 },
		{ key: 'returnHour', label: 'Due back at this hour (0 to 23)', type: 'number', default: 15, min: 0, max: 23 }
	],
	migrations: [mig('001_walk_in', `CREATE TABLE ${W} (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), created_by INTEGER, created_at TEXT NOT NULL)`)],
	scanCommands: [{ code: 'GOWALKIN', label: 'Walk-in', says: 'Opens Walk-in: choose who, then scan.', href: '/p/walk-in' }],
	menu: [{ label: 'Walk-in', href: '/p/walk-in', group: 'counter', icon: 'scan' }],
	pages: {
		'': {
			async load(ctx) {
				const due = walkInReturn(ctx.now, ctx.zone, ctx.settings);
				const since = dayAt(ctx.now, 0, 0, 0, ctx.zone).toISOString();
				const today = await ctx.db.all<{ booking_id: number; name: string; status: string; return_at: string }>(
					`SELECT w.booking_id, br.name, b.status, b.return_at FROM ${W} w JOIN bookings b ON b.id = w.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE w.created_at >= ? AND b.status <> 'cancelled' AND (b.status <> 'reserved' OR w.created_at >= ? OR EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)) ORDER BY w.created_at DESC`,
					since,
					// A walk-in nobody scanned anything onto drops off the list after an hour.
					new Date(ctx.now.getTime() - 3_600_000).toISOString()
				);
				const blocks: Block[] = [
					{
						type: 'form', id: 'start', title: 'Who is it?', action: 'start', submit: 'Start scanning',
						fields: [await borrowerField(ctx.core, ctx.terms, { hint: `Not in the list? Add them first.` }), { name: 'note', label: 'Note', type: 'text', max: 200 }]
					},
					{ type: 'links', head: true, items: [{ label: `Add a new ${lw(ctx.terms.borrower, 'borrower')}`, href: '/borrowers/new' }] },
					{
						type: 'table', caption: 'Walk-ins today', columns: [cap(ctx.terms.booking, 'Booking'), 'Who', 'Due back', 'Status'],
						empty: 'None yet today.',
						rows: today.map((r) =>
							({ cells: [
								{ text: `#${r.booking_id}`, href: `/bookings/${r.booking_id}` }, r.name, when(r.return_at, ctx.zone),
								r.status === 'out' ? { text: 'Out', status: 'out' } : r.status === 'returned' ? { text: 'Back', status: 'returned' } : r.status === 'cancelled' ? 'Cancelled' : 'Not out yet'
							] }))
					}
				];
				return { title: 'Walk-in checkout', intro: `Picked up now, due back ${when(due, ctx.zone)}. Each label you scan joins the checkout and goes out.`, blocks };
			},
			actions: {
				async start(ctx) {
					const values = kept(ctx.form, ['borrower', 'note']);
					const b = intOf(ctx.form, 'borrower');
					if (!b) return refuse('Choose who it is.', 'borrower', values);
					const note = str(ctx.form, 'note', 200);
					const r = await ctx.core.transaction(async () => {
						// A second press reuses the empty walk-in it just made.
						// Only with the same note: a different one is a different walk-in.
						const said = note ? `Walk-in: ${note}` : 'Walk-in';
						const again = await ctx.db.get<{ booking_id: number }>(
							`SELECT w.booking_id FROM ${W} w JOIN bookings bk ON bk.id = w.booking_id WHERE bk.borrower_id = ? AND bk.status = 'reserved' AND w.created_at >= ? AND coalesce(bk.note, '') = ? AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = bk.id) ORDER BY w.booking_id DESC LIMIT 1`,
							b, new Date(ctx.now.getTime() - 10 * 60_000).toISOString(), said
						);
						if (again) return { ok: true as const, id: again.booking_id };
						const made = await ctx.core.createBooking({ borrowerId: b, pickupAt: ctx.now, returnAt: walkInReturn(ctx.now, ctx.zone, ctx.settings), note: said, byScan: true });
						if (made.ok) await ctx.db.run(`INSERT INTO ${W} (booking_id, created_by, created_at) VALUES (?, ?, ?)`, made.id, ctx.staffId, ctx.now.toISOString());
						return made;
					});
					if (!r.ok) return refuse(r.message, 'borrower', values);
					return { redirect: `/bookings/${r.id}?created=1&build=1` };
				}
			}
		}
	},
	hooks: {
		async bookingNotices(ctx, e) {
			return (await ctx.db.get(`SELECT 1 AS x FROM ${W} WHERE booking_id = ?`, e.bookingId)) ? [{ tone: 'info', title: 'Walk-in', text: 'Started at the counter with nothing booked.' }] : [];
		}
	}
};
