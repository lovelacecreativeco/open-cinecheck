// Counted stock and options, the pure half (opencinecheck.com/docs/catalog/counted-stock). No database and no clock: server/custody.ts reads the
// facts, asks here, and writes. Unit-tested in tests/unit/stock.test.ts, with a property test that compares the
// option check below with an exhaustive search over 1,000 random sets of bookings.
//
// Stock of a model sits in buckets: one per option (its id), and NO_OPTION for stock that has none (items from before
// the options were added, counted stock not yet given one). A booking line names one option, or none ("any option").
// A line for an option can only take stock of that option; an "any" line can take stock of any bucket, and a line of
// several may be split across buckets. What decides availability is whether every live line can be given stock for
// its whole time at once, each "any" line keeping the same split from pickup to return (a piece that went out with
// it stays with it): checking each instant on its own is not enough (an "any" line could need a PL lens in the
// morning and an EF lens in the afternoon), so the check below searches the splits.
import type { Decision } from './types/answers.ts';
import { occupiedInterval } from './availability.ts';
export type { Decision };

/** Stands for "no option" in a key, because null isn't equal to itself in a database. */
export const NO_OPTION = 0;

/** What a live line holds of one model. */
export interface StockDemand {
	/** Units the line still holds (booked less what came back). */
	qty: number;
	/** The option's id, NO_OPTION is never asked for by a line; null: any option. */
	option: number | null;
	/** For an "any" line: units already out, by bucket (part of qty). They stay where they are. */
	fixed?: Record<number, number>;
	start: Date;
	end: Date;
	/** Out and not back: held with no end once overdue. */
	out?: boolean;
	bookingId?: number;
	lineId?: number;
	/** Minutes kept free after it comes back. */
	gap?: number;
}

/** Stock lent for a time (src/lib/plugin-api.md, `stockSupply`): each such lot is a bucket of its own with a negative id, and
 *  `caps[KIN]` says which bucket it stands in for (NO_OPTION, or the option it is). A line for that option may take
 *  it as well as its own; an "any" line may take any bucket. Outside its dates the lot is held by a demand fixed to
 *  its bucket, so only a line whose whole time is inside the dates can use it. A symbol: Object.keys/values/entries
 *  never see it, and `{ ...caps }` keeps it. */
export const KIN: unique symbol = Symbol.for('cinecheck.stock.kin');
/** Units in service per bucket. */
export type Caps = Record<number, number> & { [KIN]?: Record<number, number> };

/** The buckets a line for `option` may take: its own and every lot standing in for it. */
export function poolOf(caps: Caps, option: number): number[] {
	const kin = caps[KIN];
	if (!kin) return [option];
	return [option, ...Object.keys(kin).map(Number).filter((b) => kin[b] === option)];
}

interface Job { s: number; e: number; b: number | null; q: number; /** A flexible job only: the buckets it may take (left out: any). */ a?: number[] }

/** The search gives up past this much work (one bucket looked at for one stretch of time is 1) and answers "doesn't
 *  fit", never a double booking. Every loop of it is counted, so one question always ends in well under a
 *  second, however much stock is lent and booked. */
export const SEARCH_BUDGET = 1_000_000;

/**
 * Turns bookings into stretches of time that each need so many units. Units that are out already have their
 * option; the others can still be given any that fits.
 */
function jobsOf(demands: StockDemand[], now: Date, caps: Caps = {}): Job[] {
	const out: Job[] = [];
	for (const d of demands) {
		if (!(d.qty > 0)) continue;
		const { start, end } = occupiedInterval(d, 0, now);
		if (!(end > start)) continue;
		const pool = d.option === null ? null : poolOf(caps, d.option);
		if (pool && pool.length === 1) {
			out.push({ s: start, e: end, b: d.option, q: d.qty });
			continue;
		}
		let rest = d.qty;
		for (const [b, n] of Object.entries(d.fixed ?? {})) {
			const take = Math.min(Math.max(0, Math.floor(n)), rest);
			if (take > 0) out.push({ s: start, e: end, b: Number(b), q: take });
			rest -= take;
		}
		if (rest > 0) out.push(pool ? { s: start, e: end, b: null, q: rest, a: pool } : { s: start, e: end, b: null, q: rest });
	}
	return out;
}

/** May this many go out: yes, no, or it can't be told because the counts are not known. */
export type Verdict = 'yes' | 'no' | 'unknown';

/** An "any" job (or one with a choice of lots) over the stretches of time s to e; `idx`: the buckets it may take. */
interface Flex { s: number; e: number; q: number; idx: number[] }

/** Can these jobs, which all touch each other through overlaps, each be given one split for its whole time in the room
 *  that is left? `r[bucket][stretch]`. Every instant on its own is known to fit. */
function splitFits(r: number[][], jobs: Flex[], budget: number): Verdict {
	const from = Math.min(...jobs.map((j) => j.s)), to = Math.max(...jobs.map((j) => j.e));
	// Buckets with the same room all along that the same jobs may take are one bucket: whatever fits their sum can be
	// shared out evenly among them at every instant (jobs are stretches of time, so an even split always exists).
	// Twenty lots lent for the same week are one to look at, not twenty; one with no room is none.
	const same = new Map<string, { room: number[]; old: number }>();
	const who = r.map((_, b) => jobs.map((j) => (j.idx.includes(b) ? 1 : 0)).join(''));
	for (let b = 0; b < r.length; b++) {
		const room = r[b].slice(from, to);
		if (!who[b].includes('1') || !room.some((x) => x > 0)) continue;
		const k = `${who[b]}|${room.join(',')}`;
		const had = same.get(k);
		if (had) had.room = had.room.map((x, i) => x + room[i]);
		else same.set(k, { room, old: b });
	}
	const room = [...same.values()].map((x) => x.room);
	const olds = [...same.values()].map((x) => x.old);
	// Earliest first, then longest: the jobs that decide the most go first.
	const flex = jobs.map((j) => ({ s: j.s - from, e: j.e - from, q: j.q, idx: olds.flatMap((b, i) => (j.idx.includes(b) ? [i] : [])) })).sort((a, b) => a.s - b.s || b.e - a.e);
	let left = budget;
	const least = (b: number, f: Flex) => {
		let m = Infinity;
		for (let s = f.s; s < f.e; s++) m = Math.min(m, room[b][s]);
		left -= f.e - f.s;
		return m;
	};
	const take = (b: number, f: Flex, n: number) => {
		for (let s = f.s; s < f.e; s++) room[b][s] -= n;
		left -= f.e - f.s;
	};
	// Two quick tries that settle nearly every real calendar: the bucket with the most room first, and the one of least
	// use to anyone else first (stock lent for these days before the program's own).
	const width = to - from;
	const use = (b: number, f: Flex) => { let n = 0; for (let s = 0; s < width; s++) if ((s < f.s || s >= f.e) && room[b][s] > 0) n++; return n; };
	for (const order of [
		(f: Flex, m: number[]) => [...f.idx].sort((a, b) => m[b] - m[a] || a - b),
		(f: Flex, m: number[]) => { const u = new Map(f.idx.map((b) => [b, use(b, f)])); return [...f.idx].sort((a, b) => u.get(a)! - u.get(b)! || m[a] - m[b] || a - b); }
	]) {
		const did: Array<[number, Flex, number]> = [];
		const ok = flex.every((f) => {
			const m: number[] = [];
			for (const b of f.idx) m[b] = least(b, f);
			let q = f.q;
			for (const b of order(f, m)) {
				const n = Math.min(q, m[b]);
				if (n > 0) { take(b, f, n); did.push([b, f, n]); q -= n; }
				if (!q) break;
			}
			return !q;
		});
		for (const [b, f, n] of did) take(b, f, -n);
		if (ok) return 'yes';
	}
	// Then every way there is, until the budget is gone.
	left = budget;
	const dfs = (k: number): boolean => {
		if (k === flex.length) return true;
		const f = flex[k];
		const m: number[] = [];
		for (const b of f.idx) m[b] = least(b, f);
		// Most room first: a split that leaves the tight buckets alone is tried before one that uses them.
		const order = f.idx.filter((b) => m[b] > 0).sort((a, b) => m[b] - m[a] || a - b);
		const after = order.map(() => 0);
		for (let i = order.length - 2; i >= 0; i--) after[i] = after[i + 1] + m[order[i + 1]];
		const split = (i: number, q: number): boolean => {
			if (--left < 0) return false;
			if (!q) {
				// Every later job that overlaps this one still has room for itself.
				for (let j = k + 1; j < flex.length && flex[j].s < f.e; j++) {
					let n = 0;
					for (const b of flex[j].idx) if ((n += least(b, flex[j])) >= flex[j].q) break;
					if (n < flex[j].q) return false;
				}
				return dfs(k + 1);
			}
			if (i === order.length || m[order[i]] + after[i] < q) return false;
			const b = order[i];
			for (let n = Math.min(q, m[b]); n >= Math.max(0, q - after[i]) && left >= 0; n--) {
				if (n) take(b, f, n);
				const ok = split(i + 1, q - n);
				if (n) take(b, f, -n);
				if (ok) return true;
			}
			return false;
		};
		return split(0, f.q);
	};
	return dfs(0) ? 'yes' : left < 0 ? 'unknown' : 'no';
}

/**
 * Does every live line of a model fit its stock?
 * @param caps How many are in service, by option.
 * @param demands The live lines of bookings for this model.
 * @param budget How many steps the search may take.
 * @returns `unknown` when it ran out of steps before it could tell.
 */
export function stockFits(caps: Caps, demands: StockDemand[], now: Date, budget = SEARCH_BUDGET): Verdict {
	const jobs = jobsOf(demands, now, caps);
	if (!jobs.length) return 'yes';
	const buckets = [...new Set([...Object.keys(caps).map(Number), ...jobs.flatMap((j) => (j.b === null ? [] : [j.b]))])].sort((a, b) => a - b);
	const bi = new Map(buckets.map((b, i) => [b, i]));
	const points = [...new Set(jobs.flatMap((j) => [j.s, j.e]))].sort((a, b) => a - b);
	const at = new Map(points.map((p, i) => [p, i]));
	const segs = points.length - 1;
	// The room left per bucket and stretch of time after the lines that have no choice.
	const r = buckets.map((b) => new Array<number>(segs).fill(Math.max(0, caps[b] ?? 0)));
	const flexBy = new Map<string, Flex>();
	const allIdx = buckets.map((_, i) => i);
	for (const j of jobs) {
		const s = at.get(j.s)!, e = at.get(j.e)!;
		if (j.b === null) {
			// Jobs with the same times and the same buckets to choose from are one job: their splits add up.
			const idx = j.a ? j.a.flatMap((b) => bi.get(b) ?? []) : allIdx;
			const k = `${s}:${e}:${j.a ? idx.join(',') : '*'}`;
			const had = flexBy.get(k);
			if (had) had.q += j.q;
			else flexBy.set(k, { s, e, q: j.q, idx });
			continue;
		}
		const room = r[bi.get(j.b)!];
		for (let i = s; i < e; i++) room[i] -= j.q;
	}
	// Every instant on its own: no bucket over, and the jobs with a choice fit in what is left altogether, and those with
	// the same choice in what is left of that.
	if (r.some((room) => room.some((x) => x < 0))) return 'no';
	const flex = [...flexBy.values()].sort((a, b) => a.s - b.s || a.e - b.e);
	const pools = new Map<string, { idx: number[]; of: Flex[] }>([['all', { idx: allIdx, of: flex }]]);
	for (const f of flex) {
		if (f.idx === allIdx) continue;
		const k = f.idx.join(',');
		const p = pools.get(k);
		if (p) p.of.push(f);
		else pools.set(k, { idx: f.idx, of: [f] });
	}
	for (const p of pools.values()) {
		const load = new Array<number>(segs).fill(0);
		for (const f of p.of) for (let s = f.s; s < f.e; s++) load[s] += f.q;
		for (let s = 0; s < segs; s++) if (load[s] && p.idx.reduce((n, b) => n + r[b][s], 0) < load[s]) return 'no';
	}
	// Jobs that don't touch each other, directly or through others, can't take each other's stock: each set on its own.
	let unknown = false;
	for (let i = 0; i < flex.length; ) {
		let end = flex[i].e, j = i + 1;
		for (; j < flex.length && flex[j].s < end; j++) end = Math.max(end, flex[j].e);
		const v = splitFits(r, flex.slice(i, j), budget);
		if (v === 'no') return 'no';
		if (v === 'unknown') unknown = true;
		i = j;
	}
	return unknown ? 'unknown' : 'yes';
}

/** Only the lines connected (through overlaps) to the seed times: what new lines for those times compete with. A line
 *  with no choice of stock takes what it takes whatever happens, so nothing is connected through it. */
function touching(caps: Caps, demands: StockDemand[], seeds: Array<{ start: number; end: number }>, now: Date): StockDemand[] {
	const choice = (d: StockDemand) => (d.option === null || poolOf(caps, d.option).length > 1) && d.qty > Object.values(d.fixed ?? {}).reduce((n, x) => n + Math.max(0, x), 0);
	const iv = demands.map((d) => occupiedInterval(d, 0, now));
	const inSet = new Array(demands.length).fill(false);
	const spans = seeds.map((x) => ({ ...x }));
	for (let grew = true; grew; ) {
		grew = false;
		for (let i = 0; i < demands.length; i++) {
			if (inSet[i] || !(demands[i].qty > 0)) continue;
			if (spans.some((sp) => iv[i].start < sp.end && iv[i].end > sp.start)) {
				inSet[i] = true;
				if (!choice(demands[i])) continue;
				spans.push({ start: iv[i].start, end: iv[i].end });
				grew = true;
			}
		}
	}
	return demands.filter((_, i) => inSet[i]);
}

/** Per bucket and in total, the most held at any instant inside the window: the old count, for when the stock
 *  around a window is already short (lost gear) and the search can't say anything useful. */
function relaxedFree(caps: Caps, demands: StockDemand[], option: number | null, start: Date, end: Date, now: Date): number {
	const ws = start.getTime(), we = end.getTime();
	const jobs = jobsOf(demands, now, caps).map((j) => ({ ...j, s: Math.max(j.s, ws), e: Math.min(j.e, we) })).filter((j) => j.e > j.s);
	const pool = option === null ? null : poolOf(caps, option);
	const inPool = (j: Job) => !!pool && (j.b !== null ? pool.includes(j.b) : !!j.a && j.a.every((b) => pool.includes(b)));
	const points = [...new Set([ws, ...jobs.map((j) => j.s)])].filter((p) => p >= ws && p < we);
	let free = Infinity;
	const total = Object.values(caps).reduce((n, x) => n + Math.max(0, x), 0);
	for (const p of points) {
		const live = jobs.filter((j) => j.s <= p && j.e > p);
		const all = live.reduce((n, j) => n + j.q, 0);
		free = Math.min(free, total - all);
		if (pool) free = Math.min(free, pool.reduce((n, b) => n + Math.max(0, caps[b] ?? 0), 0) - live.filter(inPool).reduce((n, j) => n + j.q, 0));
	}
	if (free === Infinity) free = pool ? pool.reduce((n, b) => n + Math.max(0, caps[b] ?? 0), 0) : total;
	return Math.max(0, free);
}

/** The question addFits answers, asked again and again for the same times: what the new lines compete with, and whether
 *  that fits by itself, are worked out once. */
function fitter(caps: Caps, base: StockDemand[], seeds: Array<{ start: number; end: number }>, now: Date): (add: StockDemand[]) => boolean {
	const near = touching(caps, base, seeds, now);
	let alone: Verdict | null = null;
	return (add) => {
		if (stockFits(caps, [...near, ...add], now) === 'yes') return true;
		if ((alone ??= stockFits(caps, near, now)) !== 'no') return false;
		return add.every((d, i) => relaxedFree(caps, [...near, ...add.filter((_, j) => j !== i)], d.option, d.start, new Date(d.end.getTime() + (d.gap ?? 0) * 60_000), now) >= d.qty);
	};
}
const seedsOf = (add: StockDemand[], now: Date) => add.filter((d) => d.qty > 0).map((d) => occupiedInterval(d, 0, now));

/**
 * Do these new lines fit on top of `base`? Exact: every line connected to them must still fit (stockFits). The
 * search answering "unknown" counts as not fitting, so nothing is ever double-booked. When the stock around them is
 * short already (gear lost), each new line is held to the old per-instant count instead, as for a model without
 * options: a booking can't be blamed for a shortfall that was there before it.
 */
export function addFits(caps: Caps, base: StockDemand[], add: StockDemand[], now: Date): boolean {
	const seeds = seedsOf(add, now);
	return !seeds.length || fitter(caps, base, seeds, now)(add);
}

/** How many more units of `option` (null: any) fit from start to end on top of `demands` (addFits, searched). */
export function stockFree(
	caps: Caps, demands: StockDemand[],
	req: {
		option: number | null; start: Date; end: Date; fixed?: Record<number, number>; out?: boolean; gap?: number
	},
	now: Date
): number {
	if (!(req.end > req.start)) return 0;
	const total = Object.values(caps).reduce((n, x) => n + Math.max(0, x), 0);
	let lo = 0, hi = req.option === null ? total : poolOf(caps, req.option).reduce((n, b) => n + Math.max(0, caps[b] ?? 0), 0);
	const fixedN = Object.values(req.fixed ?? {}).reduce((n, x) => n + x, 0);
	const line = (q: number): StockDemand => ({ qty: Math.max(q, fixedN), option: req.option, start: req.start, end: req.end, fixed: req.fixed, out: req.out, gap: req.gap });
	const fits = fitter(caps, demands, seedsOf([line(1)], now), now);
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (fits([line(mid)])) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

/** Would this change of stock or lines still fit? Refused only when what is booked now fits and the change breaks
 *  it: a change can't be blamed for a shortfall that was there before it (gear lost). */
export function changeFits(before: { caps: Caps; demands: StockDemand[] }, after: { caps: Caps; demands: StockDemand[] }, now: Date): boolean {
	if (stockFits(after.caps, after.demands, now) === 'yes') return true;
	return stockFits(before.caps, before.demands, now) !== 'yes' && !Object.keys(before.caps).some((b) => (after.caps[Number(b)] ?? 0) < (before.caps[Number(b)] ?? 0));
}

// ---- Which line a piece goes out on ----

/** A line of a booking and how many more it can take. */
export interface LineRoom { id: number; option: number | null; /** How many more can go out on it. */ room: number }
/** A piece of bucket `bucket` scanned onto a booking: a line for its own option with room first, then an "any" line
 *  with room. Otherwise why not: no line of the model, every line full, or only lines for other options. */
export function pickLine(lines: LineRoom[], bucket: number): { ok: true; line: LineRoom } | { ok: false; why: 'not_on_booking' | 'line_full' | 'wrong_option'; wanted?: number[] } {
	if (!lines.length) return { ok: false, why: 'not_on_booking' };
	const own = bucket === NO_OPTION ? undefined : lines.find((l) => l.option === bucket && l.room > 0);
	if (own) return { ok: true, line: own };
	const any = lines.find((l) => l.option === null && l.room > 0);
	if (any) return { ok: true, line: any };
	const others = lines.filter((l) => l.option !== null && l.option !== bucket && l.room > 0);
	if (others.length) return { ok: false, why: 'wrong_option', wanted: others.map((l) => l.option!) };
	return { ok: false, why: 'line_full' };
}

// ---- Counted stock ----

/** Yes, or no with the reason in words. */
const no = (message: string): Decision => ({ ok: false, message });

const whole = (n: number) => Number.isInteger(n) && n >= 0;

/** Count pieces out on a line. `toGo` is what the line still has room for. */
export function decideCountOut(f: { qty: number; toGo: number; name: string }): Decision {
	if (!Number.isInteger(f.qty) || f.qty < 1) return no('Enter how many went out: a whole number, 1 or more.');
	if (f.toGo <= 0) return no(`Every ${f.name} on this booking has gone out.`);
	if (f.qty > f.toGo) return no(`Only ${f.toGo} more ${f.name} ${f.toGo === 1 ? 'is' : 'are'} on this booking. Add more to the booking first if more went.`);
	return { ok: true };
}

/** Count pieces back. `out` is what is out on the line in that option now; back + missing + damaged can't be more. */
export function decideCountBack(f: { out: number; back: number; missing: number; damaged: number; name: string }): Decision {
	if (![f.back, f.missing, f.damaged].every(whole)) return no('Enter whole numbers, 0 or more.');
	const n = f.back + f.missing + f.damaged;
	if (n === 0) return no('Enter how many came back, are missing or are damaged.');
	if (f.out === 0) return no(`No ${f.name} is out on this booking.`);
	if (n > f.out) return no(`Only ${f.out} ${f.name} ${f.out === 1 ? 'is' : 'are'} out on this booking, but ${n} were counted.`);
	return { ok: true };
}

/** What a model's stock becomes after a check-in: missing pieces leave what is on hand, damaged ones go to repair. */
export function stockAfterBack(s: { onHand: number; inRepair: number }, c: { missing: number; damaged: number }): { onHand: number; inRepair: number } {
	return { onHand: Math.max(0, s.onHand - c.missing), inRepair: Math.min(Math.max(0, s.onHand - c.missing), s.inRepair + c.damaged) };
}

/** Set what is on hand and in repair by hand (a stocktake). In repair can't be more than on hand. */
export function decideStock(f: { onHand: number; inRepair: number }): Decision {
	if (!whole(f.onHand) || !whole(f.inRepair)) return no('Enter whole numbers, 0 or more.');
	if (f.onHand > 100_000) return no('Enter at most 100,000 on hand.');
	if (f.inRepair > f.onHand) return no('In repair can’t be more than on hand: the pieces in repair are part of what is on hand.');
	return { ok: true };
}

/** Change how a model is tracked: never while it is booked ahead or out; items inside kits stay items. */
export function decideConvert(f: { from: 'serial' | 'bulk'; to: 'serial' | 'bulk'; liveLines: number; out: number; inKits: number; onHand: number }): Decision {
	if (f.from === f.to) return no(f.to === 'bulk' ? 'It is counted already.' : 'Each piece has its own label already.');
	if (f.out) return no(`${f.out} ${f.out === 1 ? 'is' : 'are'} out now. Check ${f.out === 1 ? 'it' : 'them'} in first.`);
	if (f.liveLines) return no(
		`It is on ${f.liveLines} ${f.liveLines === 1 ? 'booking' : 'bookings'} that ${f.liveLines === 1 ? 'is' : 'are'} reserved or out. Finish or change ${f.liveLines === 1 ? 'it' : 'them'} first.`
	);
	if (f.to === 'bulk' && f.inKits) return no(
		`${f.inKits} of its items ${f.inKits === 1 ? 'is' : 'are'} in a kit. Take ${f.inKits === 1 ? 'it' : 'them'} out of the kit first: a kit holds labeled items.`
	);
	if (f.to === 'serial' && f.onHand > MAX_CONVERT) return no(`It has ${f.onHand} on hand. Up to ${MAX_CONVERT} can be given labels at once: lower the count first.`);
	return { ok: true };
}
/** The most labeled items that can be turned into a count in one go. */
export const MAX_CONVERT = 500;

/** How an option reads: "Mount: PL", or "Option: PL" when the model's options have no group name. */
export const optionWords = (label: string, name: string) => `${label.trim() || 'Option'}: ${name}`;
/** A line's gear in words: "Prime lens (Mount: PL)", "Prime lens (any mount)", or the name alone without options. */
export function lineWords(model: string, label: string, option: string | null, hasOptions: boolean): string {
	if (option) return `${model} (${optionWords(label, option)})`;
	if (!hasOptions) return model;
	return `${model} (any ${(label.trim() || 'option').toLowerCase()})`;
}

/** Where to say an item came back damaged, or didn't. */
export const problemHref = (itemId: number, bookingId?: number | null, what: 'damaged' | 'missing' | null = 'damaged') =>
	`/admin/checkin/problem?item=${itemId}${bookingId ? `&booking=${bookingId}` : ''}${what ? `&what=${what}` : ''}`;
