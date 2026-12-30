// "It isn't free then": what would work instead. The next time the same gear is free for as long, models of the same
// category that are free, and what plugins offer (Waitlist). Read-only; nothing here books.
import { sql } from 'kysely';
import { dayAt, parseLocal, startOfDay, toLocalInput, whenText } from '../format.ts';
import { isNoEnd } from '../no-end.ts';
import type { NotFree } from '../plugin-api.ts';
import { bookingGear } from './booking-gear.ts';
import { availableFor, capacityOf, freeBetween, type Target } from './custody.ts';
import { get, type Store } from './db.ts';
import { notFreeLinks } from './plugins.ts';

/** How many days ahead the next free time is looked for, and how many lines and models are answered for. */
export const LOOK_AHEAD = 60;
const LINES = 4, LIKE = 3;

/** The same time of day, some days later, in the program's zone. */
const later = (d: Date, days: number) =>
	isNoEnd(d) ? d : parseLocal(`${toLocalInput(dayAt(startOfDay(d), days, 12)).slice(0, 10)}${toLocalInput(d).slice(10, 16)}`) ?? new Date(d.getTime() + days * 86_400_000);

/**
 * The next time some gear is free for as long as asked, at the same time of day, by the count a booking is checked with.
 * @param t The model, option or kit model.
 * @param qty How many.
 * @param from The pickup that doesn't work.
 * @param to Its return.
 * @param borrowerId Whose booking it would be, for plugins' own limits.
 * @returns The times, or null when there are none in the next 60 days (or never so many).
 */
export async function nextFree(t: Target, qty: number, from: Date, to: Date, borrowerId?: number, s?: Store, now = new Date()): Promise<{ from: Date; to: Date } | null> {
	if (!(to > from) || (await capacityOf(t, s)) < qty) return null;
	const free = await freeBetween(t, from, later(to, LOOK_AHEAD), { now }, s);
	for (let i = 1; i <= LOOK_AHEAD; i++) {
		const a = later(from, i), b = later(to, i);
		if (a <= now || (await free(a, b)) < qty) continue;
		if ((await availableFor(t, a, b, { borrowerId, now }, s)) >= qty) return { from: a, to: b };
	}
	return null;
}

/** One thing that isn't free, and what would work instead. `at` and `like` are addresses that fill in New booking. */
export interface Instead { name: string; qty: number; most: number | null; next: { words: string; href: string } | null; like: Array<{ name: string; free: number; href: string }> }

const keyOf = (t: Target) => ('modelId' in t ? (t.optionId ? `o_${t.optionId}` : `m_${t.modelId}`) : `k_${t.kitModelId}`);

/**
 * What would work instead of gear that isn't free, for the page that refused it.
 * @param e Who it is for, when, and every line of the booking; `short` are those that aren't free, `asked` the numbers
 * of the form (`m_12`, `s_3`), so an address fills it in again; `may` what the person booking may do; `bookingId` when it is made
 * already: plugins are then asked about every line.
 * @returns A part for each short line (at most four), and the links plugins offer.
 */
export async function whatElse(
	e: { borrowerId: number; from: Date; to: Date; lines: Array<{ target: Target; qty: number }>; asked: Record<string, number>; may: (permission: string) => boolean; short: Array<{ target: Target; free?: number }>; bookingId?: number },
	s?: Store, now = new Date()
): Promise<{ instead: Instead[]; links: Array<{ label: string; href: string }> }> {
	const gear = await bookingGear(s);
	const wanted = new Map<string, number>();
	for (const l of e.lines) wanted.set(keyOf(l.target), (wanted.get(keyOf(l.target)) ?? 0) + l.qty);
	const page = (from: Date, to: Date, lines: Record<string, number>) =>
		`/admin/bookings/new?${new URLSearchParams([['borrower', String(e.borrowerId)], ['pickup', toLocalInput(from)], isNoEnd(to) ? ['no_end', 'yes'] : ['return', toLocalInput(to)], ...Object.entries(lines).map(([k, n]) => [k, String(n)])])}`;
	const instead: Instead[] = [], asked: NotFree['lines'] = [];
	const seen = new Set<string>();
	for (const { target, free: left } of e.short) {
		const key = keyOf(target);
		if (seen.has(key) || (seen.size >= LINES && !e.bookingId)) continue;
		seen.add(key);
		const row = gear.find((g) => g.key === key), qty = wanted.get(key) ?? 1;
		const name = row?.name.replace(/ \(counted\)$/, '') ?? (await named(target, s));
		asked.push({
			...('modelId' in target ? { modelId: target.modelId, optionId: target.optionId ?? null, kitModelId: null } : { modelId: null, optionId: null, kitModelId: target.kitModelId }),
			qty, name, ...(left === undefined ? {} : { free: left })
		});
		if (instead.length >= LINES) continue;
		const all_ = await capacityOf(target, s);
		const next = await nextFree(target, qty, e.from, e.to, e.borrowerId, s, now);
		const like: Instead['like'] = [];
		// Of the same category, never another option of the thing itself, and none that is on the booking already. A part of
		// a package has no line of its own to change.
		if ('modelId' in target && e.asked[key])
			for (const g of gear.filter((g) => row && g.group === row.group && 'modelId' in g.t && g.t.modelId !== target.modelId && !g.t.optionId && !wanted.has(g.key)).slice(0, 15)) {
				if (like.length >= LIKE) break;
				const free = await availableFor(g.t, e.from, e.to, { borrowerId: e.borrowerId, now }, s);
				if (free < qty) continue;
				like.push({ name: g.name.replace(/ \(counted\)$/, ''), free, href: page(e.from, e.to, { ...Object.fromEntries(Object.entries(e.asked).filter(([k]) => k !== key)), [g.key]: qty }) });
			}
		instead.push({ name, qty, most: all_ < qty ? all_ : null, next: next && { words: `${whenText(next.from)} to ${whenText(next.to)}`, href: page(next.from, next.to, e.asked) }, like });
	}
	return { instead, links: asked.length && e.borrowerId ? await notFreeLinks({ may: e.may, borrowerId: e.borrowerId, from: e.from, to: e.to, lines: asked, ...(e.bookingId ? { bookingId: e.bookingId } : {}) }, s) : [] };
}

/** The name of gear that has nothing in service, so the booking list leaves it out. */
async function named(t: Target, s?: Store): Promise<string> {
	return ('modelId' in t
		? await get<{ name: string }>(sql`SELECT name FROM models WHERE id = ${t.modelId}`, s)
		: await get<{ name: string }>(sql`SELECT name FROM kit_models WHERE id = ${t.kitModelId}`, s))?.name
		?? 'It';
}
