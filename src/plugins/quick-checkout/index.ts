// Quick checkout: a short checkout of a few things, started from one page and built by scanning. Limits from its
// settings: at most so many items (a kit counts as one) and a return within so many days. A scan past the item
// limit is refused inside the checkout's own transaction, so two scans at once can't pass it.
import type { Block, HookContext, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { borrowerField, cap, dayAt, intOf, kept, mig, refuse, str, timeOnly, when, inSiteWords } from '../kit.ts';

const Q = 'p_quick_checkout_bookings';

/** Units out on a booking now: a loose item is one, a kit is one however many items are in it. */
export const unitsOut = async (db: HookContext['db'], bookingId: number) =>
	Number((await db.get<{ n: number }>(`SELECT count(DISTINCT CASE WHEN kit_id IS NULL THEN -id ELSE kit_id END) AS n FROM assignments WHERE booking_id = ? AND in_at IS NULL`, bookingId))?.n ?? 0)
	// Counted stock (opencinecheck.com/docs/catalog/counted-stock): each piece out counts as one item.
	+ Number((await db.get<{ n: number }>(`SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) AS n FROM bulk_moves WHERE booking_id = ?`, bookingId))?.n ?? 0);

export const limits = (s: Record<string, unknown>) =>
	({
		items: Math.min(50, Math.max(1, Math.floor(Number(s.maxItems ?? 5)) || 5)),
		days: Math.min(30, Math.max(0, Math.floor(Number(s.maxDays ?? 3)) || 0)),
		hour: Math.min(23, Math.max(0, Math.floor(Number(s.returnHour ?? 17))))
	});

/** The return times offered: later today, then each following day up to the limit, at the return hour. */
export function returnChoices(now: Date, zone: string, s: Record<string, unknown>) {
	const l = limits(s);
	const out: Array<{ value: string; label: string; at: Date }> = [];
	for (let d = 0; d <= l.days; d++) {
		const at = dayAt(now, d, l.hour, 0, zone);
		if (at.getTime() - now.getTime() < 30 * 60_000) continue;
		out.push({ value: String(d), label: d === 0 ? `Today, ${timeOnly(at, zone)}` : `${d === 1 ? 'Tomorrow' : `In ${d} days`}, ${when(at, zone)}`, at });
	}
	return out;
}

export async function startQuick(
	ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'zone' | 'settings' | 'staffId'>, borrowerId: number, choice: string, note: string
): Promise<{ ok: true; id: number } | { ok: false; message: string; field?: string }> {
	const ret = returnChoices(ctx.now, ctx.zone, ctx.settings).find((c) => c.value === choice);
	if (!ret) return { ok: false, message: 'Choose when it comes back.', field: 'back' };
	// The booking and its mark commit together: there is never a quick checkout without its limit.
	return await ctx.core.transaction(async () => {
		// A second press (or a double click) reuses the empty quick checkout it just made, as New checkout does.
		// It takes the return chosen now (a changed "Back by" was ignored); a different note starts a new one.
		const said = note ? `Quick checkout: ${note}` : 'Quick checkout';
		const again = await ctx.db.get<{ booking_id: number; return_at: string }>(
			`SELECT q.booking_id, b.return_at FROM ${Q} q JOIN bookings b ON b.id = q.booking_id WHERE b.borrower_id = ? AND b.status = 'reserved' AND q.created_at >= ? AND coalesce(b.note, '') = ? AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id) ORDER BY q.booking_id DESC LIMIT 1`,
			borrowerId, new Date(ctx.now.getTime() - 10 * 60_000).toISOString(), said
		);
		if (again) {
			if (new Date(again.return_at).getTime() !== ret.at.getTime()) {
				const moved = await ctx.core.changeReturn(again.booking_id, ret.at);
				if (!moved.ok) return { ok: false as const, message: moved.message, field: 'back' };
			}
			return { ok: true as const, id: again.booking_id };
		}
		const r = await ctx.core.createBooking({ borrowerId, pickupAt: ctx.now, returnAt: ret.at, note: said, byScan: true });
		if (!r.ok) return { ok: false as const, message: r.message, field: 'borrower' };
		const l = limits(ctx.settings);
		await ctx.db.run(
			`INSERT INTO ${Q} (booking_id, max_items, created_by, created_at, latest_return) VALUES (?, ?, ?, ?, ?)`, r.id, l.items, ctx.staffId,
			ctx.now.toISOString(), dayAt(ctx.now, l.days, l.hour, 0, ctx.zone).toISOString()
		);
		return { ok: true as const, id: r.id };
	});
}

export const quickCheckout: Plugin = {
	id: 'quick-checkout',
	name: 'Quick checkout',
	description: 'A short checkout of a few things, built by scanning. Limits on how many items and how many days, set here.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'bolt',
	adds: ['A Quick checkout page: choose who, when it’s back, then scan', 'A scan past the item limit is refused', 'Quick checkouts are marked on their booking'],
	settings: [
		{ key: 'maxItems', label: 'Most items in a quick checkout', type: 'number', default: 5, min: 1, max: 50, hint: 'A kit counts as one.' },
		{ key: 'maxDays', label: 'Back within this many days', type: 'number', default: 3, min: 0, max: 30, hint: '0 means the same day.' },
		{ key: 'returnHour', label: 'Due back at this hour (0 to 23)', type: 'number', default: 17, min: 0, max: 23 }
	],
	migrations: [
		mig('001_quick', `CREATE TABLE ${Q} (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), max_items INTEGER NOT NULL, created_by INTEGER, created_at TEXT NOT NULL)`),
		// The latest it may be due back, fixed when it starts: the booking page can't move it past the limit.
		mig('002_latest', `ALTER TABLE ${Q} ADD COLUMN latest_return TEXT`)
	],
	menu: [{ label: 'Quick checkout', href: '/p/quick-checkout', group: 'counter', icon: 'bolt' }],
	pages: inSiteWords({
		'': {
			async load(ctx) {
				const l = limits(ctx.settings);
				const choices = returnChoices(ctx.now, ctx.zone, ctx.settings);
				const recent = await ctx.db.all<{ booking_id: number; name: string; status: string; return_at: string; max_items: number }>(
					`SELECT q.booking_id, br.name, b.status, b.return_at, q.max_items FROM ${Q} q JOIN bookings b ON b.id = q.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE b.status IN ('reserved', 'out') AND (b.status = 'out' OR q.created_at >= ? OR EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)) ORDER BY q.created_at DESC LIMIT 50`,
					// A start nobody scanned anything onto drops off the list after an hour (the core cancels it later).
					new Date(ctx.now.getTime() - 3_600_000).toISOString()
				);
				const blocks: Block[] = [
					{
						type: 'facts',
						items: [
							{ label: 'Most items', value: `${l.items} (a kit counts as one)` },
							{ label: 'Back within', value: l.days === 0 ? 'The same day' : `${l.days} ${l.days === 1 ? 'day' : 'days'}` },
							{ label: 'Due back at', value: timeOnly(dayAt(ctx.now, 0, l.hour, 0, ctx.zone), ctx.zone) }
						]
					}
				];
				if (choices.length)
					blocks.push({
						type: 'form', id: 'start', title: 'Start a quick checkout', action: 'start', submit: 'Start scanning',
						fields: [
							await borrowerField(ctx.core, ctx.terms),
							{ name: 'back', label: 'Back by', type: 'select', required: true, value: choices[0].value, options: choices.map((c) => ({ value: c.value, label: c.label })) },
							{ name: 'note', label: 'What for', type: 'text', max: 120, hint: 'A word or two, kept on the booking.' }
						]
					});
				else blocks.push({
					type: 'notice', tone: 'info', title: 'Too late for a quick checkout today',
					text: 'The return time has passed. Allow more days in its settings, or make an ordinary booking.',
					action: { label: 'Make an ordinary booking', href: '/bookings/new' }
				});
				blocks.push({
					type: 'table', caption: 'Quick checkouts not back yet', columns: [cap(ctx.terms.booking, 'Booking'), 'Who', 'Due back', 'Status'],
					empty: 'None.',
					rows: recent.map((r) =>
						({ cells: [
							{ text: `#${r.booking_id}`, href: `/bookings/${r.booking_id}` }, r.name, when(r.return_at, ctx.zone),
							r.status === 'out' ? { text: 'Out', status: 'out' } : 'Not out yet'
						] }))
				});
				return { title: 'Quick checkout', intro: `A few things for a short time: at most ${l.items} items. Choose who and when it’s back, then scan each label.`, blocks };
			},
			actions: {
				async start(ctx) {
					const values = kept(ctx.form, ['borrower', 'back', 'note']);
					const b = intOf(ctx.form, 'borrower');
					if (!b) return refuse('Choose who it’s for.', 'borrower', values);
					const r = await startQuick(ctx, b, str(ctx.form, 'back', 4), str(ctx.form, 'note', 120));
					return r.ok ? { redirect: `/bookings/${r.id}?created=1&build=1` } : refuse(r.message, r.field, values);
				}
			}
		}
	}),
	hooks: {
		async beforeCheckout(ctx, e) {
			const q = await ctx.db.get<{ max_items: number }>(`SELECT max_items FROM ${Q} WHERE booking_id = ?`, e.bookingId);
			if (!q) return { ok: true };
			// A kit already part-way out isn't a new unit.
			if (e.kitId && (await ctx.db.get(`SELECT 1 AS x FROM assignments WHERE booking_id = ? AND kit_id = ? AND in_at IS NULL`, e.bookingId, e.kitId))) return { ok: true };
			// What is out plus what waits to go out (a scan held for a signature), so the scan past
			// the limit is refused at the scan, never after the borrower has signed for it. This scan's own waiting
			// row (when it is being let go) isn't counted twice.
			const out = await unitsOut(ctx.db, e.bookingId);
			const own = e.kitId ? ((await ctx.db.get<{ code: string }>(`SELECT code FROM kits WHERE id = ?`, e.kitId))?.code ?? '') : e.itemCode;
			const waiting = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM held_scans WHERE booking_id = ? AND code <> ?`, e.bookingId, own))?.n ?? 0);
			const n = out + waiting;
			// Counted pieces count one each (an event with qty); an item or a kit is one.
			if (n + Math.max(1, e.qty ?? 1) <= q.max_items) return { ok: true };
			const said = waiting ? `${out} ${out === 1 ? 'is' : 'are'} out and ${waiting} ${waiting === 1 ? 'is' : 'are'} waiting to go out` : `${out} ${out === 1 ? 'is' : 'are'} out`;
			return { ok: false, reason: `A quick checkout holds at most ${q.max_items} ${q.max_items === 1 ? 'item' : 'items'}, and ${said}. Make an ordinary booking for more.` };
		},
		async latestReturn(ctx, e) {
			const q = await ctx.db.get<{ latest_return: string | null }>(`SELECT latest_return FROM ${Q} WHERE booking_id = ?`, e.bookingId);
			return q?.latest_return ? { at: q.latest_return, reason: `A quick checkout is due back by ${when(q.latest_return, ctx.zone)} at the latest. Make an ordinary booking to keep it longer.` } : null;
		},
		async bookingNotices(ctx, e) {
			const q = await ctx.db.get<{ max_items: number }>(`SELECT max_items FROM ${Q} WHERE booking_id = ?`, e.bookingId);
			return q ? [{ tone: 'info', title: 'Quick checkout', text: `At most ${q.max_items} ${q.max_items === 1 ? 'item' : 'items'} (a kit counts as one).` }] : [];
		}
	}
};
