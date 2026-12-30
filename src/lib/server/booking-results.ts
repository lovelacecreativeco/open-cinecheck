// What bookings earn, asked of every plugin that is on: each says what it knows comes in and what it knows is spent, and
// src/lib/job-result.ts adds it up. No plugin is asked by name, and one that fails is said to be missing, never left out.
import type { BookingCost, BookingResult, BookingSum, ResultRow } from '../plugin-api.ts';
import { addUp } from '../job-result.ts';
import { sameApp } from '../addresses.ts';
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { ctxFor, enabledPlugins } from './plugin-state.ts';
import { currencyNow } from './gear-lists.ts';

/** The most cents one row can be. */
const MOST = 1_000_000_000;
/** Bookings asked about at a time, and the most rows one plugin may answer about them. */
const AT_ONCE = 100, ROWS = 5000;
const STAGES = ['planned', 'agreed', 'final'];

/**
 * One row as a plugin gave it, checked.
 * @param plugin Whose it is.
 * @returns Null when it isn't about one of these bookings or has no words or no whole sum.
 */
export function readSum(r: Partial<BookingSum> | null | undefined, ids: ReadonlySet<number>, plugin: { id: string; name: string }, currency: string): (ResultRow & { bookingId: number }) | null {
	const bookingId = Number(r?.bookingId), cents = r?.missing ? 0 : Number(r?.cents), label = String(r?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
	if (!r || !ids.has(bookingId) || !label || !Number.isInteger(cents) || cents < 0 || cents > MOST) return null;
	const href = sameApp(r.href) ? r.href.slice(0, 300) : undefined;
	const row = {
		bookingId, plugin: plugin.id, from: plugin.name, label, cents, stage: STAGES.includes(String(r.stage)) ? r.stage! : ('agreed' as const), missing: !!r.missing,
		...(href ? { href } : {}), ...(r.permission ? { permission: String(r.permission).slice(0, 80) } : {})
	};
	// Two currencies are never added: the sum is said, and isn't counted.
	return r.currency && r.currency !== currency && !row.missing ? { ...row, label: `Not counted, it is in ${String(r.currency).slice(0, 3)}: ${label}`.slice(0, 200), cents: 0, missing: true } : row;
}

/**
 * What these bookings earn.
 * @param bookingIds The bookings; one that isn't here is left out.
 * @returns By booking.
 */
export async function bookingResults(bookingIds: number[], s?: Store): Promise<Map<number, BookingResult>> {
	const out = new Map<number, BookingResult>(), want = [...new Set(bookingIds.filter((x) => Number.isInteger(x) && x > 0))];
	if (!want.length) return out;
	const plugins = (await enabledPlugins(s)).filter(({ plugin: p }) => p.hooks?.bookingIncome || p.hooks?.bookingCosts), currency = await currencyNow(s);
	for (let at = 0; at < want.length; at += AT_ONCE) {
		const here = await all<{ id: number; status: string }>(sql`SELECT id, status FROM bookings WHERE id IN (${sql.join(want.slice(at, at + AT_ONCE))}) ORDER BY id`, s);
		const ids = here.map((b) => Number(b.id)), known = new Set(ids), income: Array<ResultRow & { bookingId: number }> = [], costs: typeof income = [];
		if (!ids.length) continue;
		for (const { plugin, settings } of plugins) {
			const ask = async (
				what: string, to: typeof income,
				hook?: (c: Awaited<ReturnType<typeof ctxFor>>, e: { bookingIds: number[] }) => BookingSum[] | BookingCost[] | Promise<BookingSum[] | BookingCost[]>
			) => {
				if (!hook) return;
				const lost = () =>
					ids.forEach((bookingId) => to.push({ bookingId, plugin: plugin.id, from: plugin.name, label: `${what} from ${plugin.name} couldn’t be read`, cents: 0, stage: 'planned', missing: true }));
				try {
					const said = await hook(await ctxFor(s, settings, null), { bookingIds: ids }), rows = Array.isArray(said) ? said : [];
					const read = rows.slice(0, ROWS).flatMap((r) => readSum(r, known, plugin, currency) ?? []);
					// A row that can't be read is a sum nobody counted: the whole answer is said to be missing, not added in part.
					if (read.length < rows.length) { console.error(`plugin ${plugin.id} gave a booking a sum that can’t be read`); lost(); }
					else to.push(...read);
				} catch (err) {
					console.error(`plugin ${plugin.id} ${what.toLowerCase()} failed:`, (err as Error).name);
					lost();
				}
			};
			await ask('Income', income, plugin.hooks!.bookingIncome);
			await ask('Costs', costs, plugin.hooks!.bookingCosts);
		}
		const of = (rows: typeof income, id: number): ResultRow[] => rows.filter((r) => r.bookingId === id).map(({ bookingId: _, ...r }) => r);
		for (const b of here) out.set(Number(b.id), addUp(Number(b.id), b.status, of(income, Number(b.id)), of(costs, Number(b.id))));
	}
	return out;
}

/**
 * The bookings whose sums these records are a part of. A booking stands for itself; about anything else every plugin is asked.
 * @param records What changed, by the kind the activity record names.
 * @returns Booking ids. A plugin that fails is passed over: whoever keeps results counts them all again in time anyway.
 */
export async function bookingsBehind(records: Array<{ kind: string; id: number }>, s?: Store): Promise<number[]> {
	const said = records.filter((r) => Number.isInteger(r?.id) && r.id > 0).map((r) => ({ kind: String(r.kind), id: r.id }));
	const out = new Set(said.filter((r) => r.kind === 'booking').map((r) => r.id)), others = said.filter((r) => r.kind !== 'booking');
	if (others.length) for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.bookingsBehind) continue;
		try {
			const ids = await plugin.hooks.bookingsBehind(await ctxFor(s, settings, null), { records: others });
			for (const id of Array.isArray(ids) ? ids.map(Number) : []) if (Number.isInteger(id) && id > 0) out.add(id);
		} catch (err) { console.error(`plugin ${plugin.id} bookingsBehind failed:`, (err as Error).name); }
	}
	return [...out];
}
