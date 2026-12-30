// The waitlist's entries: who waits for what and when, checked about once a minute, booked by staff. No page here:
// index.ts has the staff page and the plugin, api.ts the addresses for other programs.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { dealtWith } from '../../lib/auto-emails.ts';
import { span, when } from '../kit.ts';

export const ID = 'waitlist';
export const E = 'p_waitlist_entries';
/** How many a person may wait for at once when they join by themselves. */
export const MOST_EACH = 5;
const DAY = 86_400_000;

export type Status = 'open' | 'free_now' | 'booking' | 'booked' | 'expired' | 'removed';
export interface Entry {
	id: number; borrower_id: number; model_id: number | null; option_id: number | null; kit_model_id: number | null; qty: number; from_at: string; to_at: string; status: Status; created_at: string;
	freed_at: string | null; emailed_at: string | null; passed_at: string | null; self: number; booking_id: number | null;
}
export type Gear = { modelId: number; optionId?: number | null } | { kitModelId: number };
export type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone'> & { settings?: Record<string, unknown> };
export type Asked = { borrowerId: number; qty: number; from: Date; to: Date; self?: boolean } & Gear;
type No = { ok: false; message: string; field?: string };

/** What each state is called. */
export const STATUS_WORDS: Record<Status, string> = { open: 'Waiting', free_now: 'Free now', booking: 'Being booked', booked: 'Booked', expired: 'Expired', removed: 'Removed' };
/** An entry with its gear's name: `2 × ` is put before it by whoever shows it. */
export const NAMED = `SELECT e.*, CASE WHEN e.model_id IS NULL THEN km.name WHEN o.name IS NULL THEN m.name ELSE m.name || ' (' || CASE WHEN m.option_label = '' THEN '' ELSE m.option_label || ': ' END || o.name || ')' END AS gear
	FROM ${E} e LEFT JOIN models m ON m.id = e.model_id LEFT JOIN model_options o ON o.id = e.option_id LEFT JOIN kit_models km ON km.id = e.kit_model_id`;

/** A gear's key in a form or an address: `m12` a model, `o5` one option of a model, `k3` a kit model. */
export const keyOf = (
	g: { model_id?: number | null; option_id?: number | null; kit_model_id?: number | null }
) => (g.option_id ? `o${g.option_id}` : g.model_id ? `m${g.model_id}` : `k${g.kit_model_id}`);
/** The gear a key names, or null when there is none. */
export async function gearOf(db: PluginDb, key: string): Promise<Gear | null> {
	const x = /^([mok])(\d{1,9})$/.exec(key), id = Number(x?.[2]);
	if (!x) return null;
	if (x[1] === 'k') return (await db.get('SELECT 1 AS x FROM kit_models WHERE id = ?', id)) ? { kitModelId: id } : null;
	if (x[1] === 'm') return (await db.get('SELECT 1 AS x FROM models WHERE id = ?', id)) ? { modelId: id } : null;
	const o = await db.get<{ model_id: number }>('SELECT model_id FROM model_options WHERE id = ?', id);
	return o ? { modelId: Number(o.model_id), optionId: id } : null;
}
/** Everything somebody could wait for: what is in service, a model's options after it, kits last. */
export async function gearList(db: PluginDb): Promise<Array<{ key: string; name: string; /** An option's model, `m12`. */ of?: string }>> {
	const models = await db.all<{ id: number; name: string; option_label: string }>(
		`SELECT m.id, m.name, m.option_label FROM models m WHERE EXISTS (SELECT 1 FROM items i WHERE i.model_id = m.id AND i.status = 'in_service' AND i.kit_id IS NULL)
		 OR (m.tracking = 'bulk' AND (m.on_hand > 0 OR EXISTS (SELECT 1 FROM model_options o WHERE o.model_id = m.id AND o.on_hand > 0))) ORDER BY lower(m.name)`);
	const options = await db.all<{ id: number; model_id: number; name: string }>('SELECT id, model_id, name FROM model_options ORDER BY lower(name)');
	const kits = await db.all<{ id: number; name: string }>(
		`SELECT km.id, km.name FROM kit_models km WHERE EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = km.id AND k.status = 'in_service') ORDER BY lower(km.name)`
	);
	return [
		...models.flatMap((m) =>
			[
				{ key: `m${m.id}`, name: m.name },
				...options.filter((o) => Number(o.model_id) === Number(m.id)).map((o) => ({ key: `o${o.id}`, of: `m${m.id}`, name: `${m.name} (${m.option_label ? `${m.option_label}: ` : ''}${o.name})` }))
			]),
		...kits.map((k) => ({ key: `k${k.id}`, name: k.name }))
	];
}

const gearIn = (e: Entry): Gear => (e.kit_model_id ? { kitModelId: Number(e.kit_model_id) } : { modelId: Number(e.model_id), optionId: e.option_id === null ? null : Number(e.option_id) });
const free = (ctx: Pick<HookContext, 'core'>, g: Gear, from: Date, to: Date, borrowerId: number) => ctx.core.available({ ...g, from, to, borrowerId });

/**
 * Puts someone on the waitlist.
 * @param a Who, what, how many and when. `self`: they did it themselves, from their account.
 * @returns The entry's id, or what is wrong and at which box.
 */
export async function addEntry(ctx: Pick<HookContext, 'db' | 'core' | 'now'> & { staffId: number | null }, a: Asked): Promise<{ ok: true; id: number } | No> {
	const kit = 'kitModelId' in a && a.kitModelId ? a.kitModelId : null, model = 'modelId' in a ? a.modelId : null, option = 'modelId' in a ? a.optionId ?? null : null;
	if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, a.borrowerId))) return { ok: false, message: 'Choose who.', field: 'borrower' };
	if (kit
		? !(await ctx.db.get(`SELECT 1 AS x FROM kit_models WHERE id = ?`, kit))
		: !(await ctx.db.get(`SELECT 1 AS x FROM models WHERE id = ?`, model))) return { ok: false, message: 'Choose what they wait for.', field: 'gear' };
	if (option && !(await ctx.db.get(`SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ?`, option, model))) return { ok: false, message: 'Choose what they wait for.', field: 'gear' };
	if (!Number.isInteger(a.qty) || a.qty < 1 || a.qty > 99) return { ok: false, message: 'How many: from 1 to 99.', field: 'qty' };
	if (a.to.getTime() <= a.from.getTime()) return { ok: false, message: 'The return has to be after the pick-up.', field: 'to' };
	if (a.to.getTime() <= ctx.now.getTime()) return { ok: false, message: 'That return time has already passed.', field: 'to' };
	const r = await ctx.db.run(
		`INSERT INTO ${E} (borrower_id, model_id, option_id, kit_model_id, qty, from_at, to_at, status, created_at, created_by, self) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
		a.borrowerId, model, option, kit, a.qty, a.from.toISOString(), a.to.toISOString(), ctx.now.toISOString(), ctx.staffId, a.self ? 1 : 0
	);
	const id = Number(r.lastInsertRowid);
	await ctx.core.audit('waitlist_added', 'waitlist', id, {
		borrower: a.borrowerId, qty: a.qty, ...(kit ? { kit_model: kit } : { model: model! }), ...(option ? { option } : {}),
		...(a.self ? { self: 1 } : {})
	});
	return { ok: true, id };
}

const overlaps = (a: Entry, b: Entry) => new Date(a.from_at) < new Date(b.to_at) && new Date(b.from_at) < new Date(a.to_at);
/** Whether two entries draw on the same stock: one option is part of "any option". */
const sameStock = (a: Entry, b: Entry) => (a.kit_model_id ? a.kit_model_id === b.kit_model_id : a.model_id === b.model_id && (!a.option_id || !b.option_id || a.option_id === b.option_id));
/** Hours each person is first in line for, once told. 0: until staff book it or take them off. */
const turnHours = (ctx: Ctx) => { const n = Number(ctx.settings?.turn_hours ?? 0); return Number.isFinite(n) && n > 0 ? Math.min(n, 720) : 0; };
/** When somebody's turn ends, or null when it doesn't (or is over). */
export function turnEnds(ctx: Ctx, e: Pick<Entry, 'status' | 'freed_at' | 'passed_at'>): Date | null {
	const h = turnHours(ctx);
	return h && e.status === 'free_now' && e.freed_at && !e.passed_at ? new Date(new Date(e.freed_at).getTime() + h * 3_600_000) : null;
}

async function emailFree(ctx: Ctx, e: Entry): Promise<boolean> {
	const who = await ctx.db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ?`, e.borrower_id);
	if (!who) return false;
	const until = turnEnds(ctx, e);
	const r = await ctx.core.autoEmail(`${ID}.free`, {
		to: who.email, once: String(e.id), kind: 'waitlist_free', until: new Date(e.to_at), about: { entity: 'waitlist', id: e.id },
		data: { ...(e.model_id ? { model: Number(e.model_id) } : { kit_model: Number(e.kit_model_id) }), qty: e.qty },
		values: async () => ({
			borrower: who.name.split(' ')[0] || who.name, gear: `${e.qty} × ${(await ctx.db.get<{ gear: string }>(`${NAMED} WHERE e.id = ?`, e.id))?.gear ?? 'the gear'}`, dates: span(e.from_at, e.to_at, ctx.zone),
			by: until ? `by ${when(until.toISOString(), ctx.zone)}` : 'soon'
		})
	});
	if (dealtWith(r)) await ctx.db.run(`UPDATE ${E} SET emailed_at = ? WHERE id = ? AND emailed_at IS NULL`, ctx.now.toISOString(), e.id);
	return r.did === 'queued' || r.did === 'taken';
}

/** Entries somebody has a booking for by now, however it was made: closed, with that booking. */
async function closeBooked(ctx: Ctx): Promise<number> {
	const rows = await ctx.db.all<{ id: number; booking: number }>(
		`SELECT e.id, min(b.id) AS booking FROM ${E} e JOIN bookings b ON b.borrower_id = e.borrower_id AND b.status IN ('reserved', 'out') AND b.created_at > e.created_at AND b.pickup_at < e.to_at AND b.return_at > e.from_at
		 WHERE e.status IN ('open', 'free_now') AND e.qty <= (SELECT coalesce(sum(l.qty), 0) FROM booking_lines l WHERE l.booking_id = b.id
		  AND ((e.kit_model_id IS NOT NULL AND l.kit_model_id = e.kit_model_id) OR (e.model_id IS NOT NULL AND l.model_id = e.model_id AND (e.option_id IS NULL OR l.option_id = e.option_id)))) GROUP BY e.id`);
	for (const r of rows) {
		await ctx.db.run(`UPDATE ${E} SET status = 'booked', booking_id = ?, closed_at = ? WHERE id = ? AND status IN ('open', 'free_now')`, r.booking, ctx.now.toISOString(), r.id);
		await ctx.core.audit('waitlist_booked', 'waitlist', Number(r.id), { booking: Number(r.booking) });
	}
	return rows.length;
}

/**
 * Checks every open entry in turn: who has waited longest first, those whose turn ran out after them.
 * @returns What changed.
 */
export async function checkWaitlist(ctx: Ctx): Promise<{ freed: number; emailed: number; expired: number; waiting: number }> {
	const nowIso = ctx.now.toISOString();
	const gone = await ctx.db.run(`UPDATE ${E} SET status = 'expired', closed_at = ? WHERE status IN ('open', 'free_now') AND to_at <= ?`, nowIso, nowIso);
	if (gone.changes) await ctx.core.audit('waitlist_expired', 'waitlist', null, { count: gone.changes });
	await closeBooked(ctx);
	// A turn that ran out: the next person is told, and this one keeps their place behind everybody.
	const h = turnHours(ctx);
	if (h)
		for (const e of await ctx.db.all<Entry>(`SELECT * FROM ${E} WHERE status = 'free_now' AND passed_at IS NULL AND freed_at <= ?`, new Date(ctx.now.getTime() - h * 3_600_000).toISOString()))
			if ((await ctx.db.run(
				`UPDATE ${E} SET passed_at = ? WHERE id = ? AND passed_at IS NULL AND status = 'free_now'`, nowIso, e.id
			)).changes) await ctx.core.audit('waitlist_passed', 'waitlist', Number(e.id), {});
	const entries = await ctx.db.all<Entry>(`SELECT * FROM ${E} WHERE status IN ('open', 'free_now') ORDER BY CASE WHEN passed_at IS NULL THEN 0 ELSE 1 END, created_at, id LIMIT 500`);
	let freed = 0, emailed = 0, waiting = 0;
	// Earlier entries come first: what an older entry is told is free isn't offered to a newer one for the same days.
	const ahead: Entry[] = [];
	for (const e of entries) {
		const from = new Date(e.from_at), to = new Date(e.to_at), sum = (l: Entry[]) => l.reduce((x, a) => x + a.qty, 0);
		const beside = ahead.filter((a) => overlaps(a, e));
		let left = (await free(ctx, gearIn(e), from, to, e.borrower_id)) - sum(beside.filter((a) => sameStock(a, e)));
		// One option of a model: a booking for any of them can leave fewer in all than the options add up to.
		if (e.option_id && left >= e.qty) left = Math.min(left, (await free(ctx, { modelId: Number(e.model_id) }, from, to, e.borrower_id)) - sum(beside.filter((a) => a.model_id === e.model_id)));
		if (left >= e.qty) {
			if (!e.passed_at) ahead.push(e);
			if (e.status === 'open' && (await ctx.db.run(`UPDATE ${E} SET status = 'free_now', freed_at = ? WHERE id = ? AND status = 'open'`, nowIso, e.id)).changes) {
				freed++;
				Object.assign(e, { status: 'free_now', freed_at: nowIso });
				await ctx.core.audit('waitlist_free', 'waitlist', e.id, { ...(e.model_id ? { model: Number(e.model_id) } : { kit_model: Number(e.kit_model_id) }), qty: e.qty });
			}
			if (!e.emailed_at && (await emailFree(ctx, e))) emailed++;
		} else {
			waiting++;
			// Taken again by someone else's booking: back to waiting (the email isn't sent twice).
			if (e.status === 'free_now') await ctx.db.run(`UPDATE ${E} SET status = 'open' WHERE id = ? AND status = 'free_now'`, e.id);
		}
	}
	return { freed, emailed, expired: gone.changes, waiting };
}

/** Book an entry through the core (its availability and every plugin's checks). Closes it on success. */
export async function bookEntry(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, id: number): Promise<{ ok: true; bookingId: number } | { ok: false; message: string }> {
	const e = await ctx.db.get<Entry>(`SELECT * FROM ${E} WHERE id = ?`, id);
	if (!e || (e.status !== 'open' && e.status !== 'free_now')) return { ok: false, message: 'That entry isn’t waiting any more.' };
	// Claimed first, so a second press can't book it twice.
	if (!(await ctx.db.run(`UPDATE ${E} SET status = 'booking' WHERE id = ? AND status = ?`, id, e.status)).changes) return { ok: false, message: 'That entry isn’t waiting any more.' };
	let r: Awaited<ReturnType<typeof ctx.core.createBooking>>;
	try {
		r = await ctx.core.createBooking({ borrowerId: e.borrower_id, pickupAt: new Date(e.from_at), returnAt: new Date(e.to_at), lines: [{ ...gearIn(e), qty: e.qty }] });
	} catch (err) {
		await ctx.db.run(`UPDATE ${E} SET status = ? WHERE id = ? AND status = 'booking'`, e.status, id);
		throw err;
	}
	if (!r.ok) {
		await ctx.db.run(`UPDATE ${E} SET status = ? WHERE id = ? AND status = 'booking'`, e.status, id);
		return { ok: false, message: `Not booked: ${r.message}` };
	}
	await ctx.db.run(`UPDATE ${E} SET status = 'booked', booking_id = ?, closed_at = ? WHERE id = ?`, r.id, ctx.now.toISOString(), id);
	await ctx.core.audit('waitlist_booked', 'waitlist', id, { booking: r.id });
	return { ok: true, bookingId: r.id };
}
/** Takes an entry off the list. `borrowerId`: only when it is theirs. */
export async function removeEntry(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, id: number, borrowerId?: number): Promise<boolean> {
	const r = await ctx.db.run(
		`UPDATE ${E} SET status = 'removed', closed_at = ? WHERE id = ? AND status IN ('open', 'free_now')${borrowerId ? ' AND borrower_id = ?' : ''}`,
		ctx.now.toISOString(), id, ...(borrowerId ? [borrowerId] : [])
	);
	if (r.changes) await ctx.core.audit('waitlist_removed', 'waitlist', id, borrowerId ? { self: 1 } : {});
	return r.changes > 0;
}

/** Somebody's entries that still wait, the soonest first, with the gear's name. */
export const liveFor = (db: PluginDb, borrowerId: number) =>
	db.all<Entry & { gear: string }>(`${NAMED} WHERE e.borrower_id = ? AND e.status IN ('open', 'free_now') ORDER BY e.from_at, e.id`, borrowerId);

/**
 * Somebody joins by themselves, from their account. Whose account it is was checked by the caller.
 * @param a What they chose: the gear's key, how many, and the times.
 * @returns What to tell them. Nothing is said about who has it.
 */
export async function joinSelf(ctx: Ctx, a: { borrowerId: number; key: string; qty: number; from: Date | null; to: Date | null }): Promise<{ ok: boolean; message: string; field?: string }> {
	const gear = await gearOf(ctx.db, a.key);
	if (!gear || !(await gearList(ctx.db)).some((g) => g.key === a.key)) return { ok: false, message: 'Choose what you want to wait for.', field: 'gear' };
	if (!a.from) return { ok: false, message: 'Choose the day and time you would pick it up.', field: 'from' };
	if (!a.to) return { ok: false, message: 'Choose the day and time you would bring it back.', field: 'to' };
	if (a.to.getTime() - a.from.getTime() > 92 * DAY) return { ok: false, message: 'Choose three months at most.', field: 'to' };
	const mine = await liveFor(ctx.db, a.borrowerId);
	const same = mine.find((e) => keyOf(e) === a.key && new Date(e.from_at) < a.to! && a.from! < new Date(e.to_at));
	if (same) return { ok: false, message: `You are already waiting for ${same.gear}, ${span(same.from_at, same.to_at, ctx.zone)}.`, field: 'gear' };
	if (mine.length >= MOST_EACH) return { ok: false, message: `You can wait for ${MOST_EACH} things at once. Stop waiting for one first, or get in touch with us.` };
	if (a.qty >= 1 && a.to > a.from && (await free(ctx, gear, a.from, a.to, a.borrowerId)) >= a.qty) return {
		ok: false, message: 'That is free for those dates now, so there is nothing to wait for. Book it, or get in touch with us.',
		field: 'from'
	};
	const r = await addEntry({ ...ctx, staffId: null }, { borrowerId: a.borrowerId, qty: a.qty, from: a.from, to: a.to, self: true, ...gear });
	if (!r.ok) return r;
	const next = await ctx.core.nextFree?.({ ...gear, qty: a.qty, from: a.from, to: a.to, borrowerId: a.borrowerId });
	return {
		ok: true,
		message: `You are on the waitlist. ${(await ctx.core.autoEmailReady(`${ID}.free`)) ? 'We email you if it frees up.' : 'Look here to see when it frees up.'}${next ? ` It is free for as long from ${when(next.from.toISOString(), ctx.zone)}, if other dates work for you.` : ''}`
	};
}
