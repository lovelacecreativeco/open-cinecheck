// The staffing schedule's rules, pure: a repeating week of half-hour cells, the one check every shift passes
// (checkShift), and the suggester (suggest). No database here, so the property test can run a thousand weeks.

/** Half-hour cells from 7:00 to 23:00, as minutes after midnight. */
export const STEP = 30;
export const DAY_START = 7 * 60;
export const DAY_END = 23 * 60;
export const CELLS: number[] = Array.from({ length: (DAY_END - DAY_START) / STEP }, (_, i) => DAY_START + i * STEP);
/** No stretch of work longer than this without a break of at least BREAK_MIN. */
export const MAX_STRETCH = 5 * 60;
export const BREAK_MIN = 30;
/** The shortest shift the suggester offers, unless the need itself is shorter. */
export const MIN_SHIFT = 2 * 60;

/** Weekdays 1 (Monday) to 7 (Sunday). */
export const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DAY_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAY_SETS: Record<string, number[]> = { 'mon-fri': [1, 2, 3, 4, 5], 'mon-sat': [1, 2, 3, 4, 5, 6], all: [1, 2, 3, 4, 5, 6, 7] };
export const daysFor = (v: unknown) => DAY_SETS[String(v)] ?? DAY_SETS['mon-fri'];

export interface Person {
	id: number;
	name: string;
	/** Cells they can work, as `${weekday}:${minute}`. */
	avail: Set<string>;
	/** The most minutes a week. */
	max: number;
	/** The minutes a week they'd like (0 when they haven't said). */
	wish: number;
}
export interface Need { place: string; weekday: number; start: number; end: number; people: number }
export interface Shift { personId: number; place: string; weekday: number; start: number; end: number }
export interface Gap { place: string; weekday: number; start: number; end: number; short: number; reason: GapReason }
export type GapReason = 'nobody' | 'busy' | 'max' | 'break' | 'short';
export const GAP_WORDS: Record<GapReason, string> = {
	nobody: 'Nobody is available then.',
	busy: 'Everyone available is already on another shift then.',
	max: 'Everyone available would go over their weekly hours.',
	break: 'Everyone available would work more than 5 hours without a 30-minute break.',
	short: 'Nobody available can work the 2 hours a shift needs.'
};

export const cellKey = (weekday: number, minute: number) => `${weekday}:${minute}`;
export const len = (s: { start: number; end: number }) => s.end - s.start;

/** "9:00 am", "12:30 pm", "11:00 pm". */
export function clock(min: number): string {
	const h = Math.floor(min / 60) % 24, m = min % 60;
	return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
export const hoursWords = (min: number) => {
	const h = Math.floor(min / 60), m = min % 60;
	return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};

/** Consecutive ticked cells of a day as ranges: [7:00, 7:30, 8:00] → [{ start: 420, end: 510 }]. */
export function cellsToRanges(minutes: number[]): Array<{ start: number; end: number }> {
	const out: Array<{ start: number; end: number }> = [];
	for (const m of [...new Set(minutes)].sort((a, b) => a - b)) {
		const last = out[out.length - 1];
		if (last && last.end === m) last.end = m + STEP;
		else out.push({ start: m, end: m + STEP });
	}
	return out;
}

/** Stretches of work on one day: shifts closer than BREAK_MIN are one stretch. */
export function stretches(shifts: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
	const out: Array<{ start: number; end: number }> = [];
	for (const s of [...shifts].sort((a, b) => a.start - b.start)) {
		const last = out[out.length - 1];
		if (last && s.start - last.end < BREAK_MIN) last.end = Math.max(last.end, s.end);
		else out.push({ start: s.start, end: s.end });
	}
	return out;
}

export type ShiftProblem = 'times' | 'overlap' | 'max' | 'stretch' | 'outside';
export interface Check { ok: boolean; problems: Array<{ code: ShiftProblem; words: string }>; /** Allowed, but said (outside their availability). */ warnings: string[] }

/**
 * The one rule for every shift, suggested or by hand: times on the half-hour grid inside the day, never two places at
 * once, never past the weekly max, never a stretch over 5 hours without a 30-minute break. Outside their
 * availability is a warning, or a problem with `strict` (the suggester and accepting a suggestion).
 */
export function checkShift(shift: Shift, person: Person, others: Shift[], strict = false): Check {
	const problems: Check['problems'] = [];
	const warnings: string[] = [];
	if (!(shift.weekday >= 1 && shift.weekday <= 7) || shift.start % STEP || shift.end % STEP || shift.start < DAY_START || shift.end > DAY_END || shift.end <= shift.start)
		return { ok: false, problems: [{ code: 'times', words: `A shift is on the half hour, between ${clock(DAY_START)} and ${clock(DAY_END)}, and ends after it starts.` }], warnings };
	const mine = others.filter((o) => o.personId === person.id);
	const clash = mine.find((o) => o.weekday === shift.weekday && o.start < shift.end && o.end > shift.start);
	if (clash) problems.push({ code: 'overlap', words: `${person.name} already works ${clock(clash.start)} to ${clock(clash.end)} that day.` });
	const total = mine.reduce((n, o) => n + len(o), 0) + len(shift);
	if (total > person.max) problems.push({ code: 'max', words: `That makes ${hoursWords(total)} a week for ${person.name}; their most is ${hoursWords(person.max)}.` });
	if (!clash) {
		const long = stretches([...mine.filter((o) => o.weekday === shift.weekday), shift]).find((s) => len(s) > MAX_STRETCH);
		if (long) problems.push({ code: 'stretch', words: `${person.name} would work ${clock(long.start)} to ${clock(long.end)} without a ${BREAK_MIN}-minute break (5 hours at most).` });
	}
	let outside = false;
	for (let m = shift.start; m < shift.end; m += STEP) if (!person.avail.has(cellKey(shift.weekday, m))) outside = true;
	if (outside) {
		const words = `${person.name} hasn’t said they’re available for all of ${clock(shift.start)} to ${clock(shift.end)}.`;
		if (strict) problems.push({ code: 'outside', words });
		else warnings.push(words);
	}
	return { ok: problems.length === 0, problems, warnings };
}

/** Each cell's demand: how many people each place needs then (needs that overlap add up). */
export function demandOf(needs: Need[]): Map<string, number> {
	const d = new Map<string, number>();
	for (const n of needs)
		for (let m = Math.max(n.start, DAY_START); m < Math.min(n.end, DAY_END); m += STEP) {
			const k = `${n.place}|${n.weekday}|${m}`;
			d.set(k, (d.get(k) ?? 0) + Math.max(0, n.people));
		}
	return d;
}

/**
 * Fill the needs, greedily, busy hours first: the open half hour that has been busiest (its average from `busy`, keyed
 * `${place}|${weekday}|${minute}`; without one, the number of people it needs) is filled first, then the one asking for
 * the most people, then the one the fewest people can take. A busy hour's extra people are filled before a quiet hour
 * gets its first. Each is filled by the person furthest under the hours they'd like, with the longest shift that
 * passes checkShift (strict), inside the need's own stretch of time, covering as much busy time as it can. Never
 * shorter than MIN_SHIFT unless the need is. Whether someone's hours are short is decided per person (their hours
 * left against the open half hours they could take); among people who could take a shift, the one with fewer other
 * open half hours goes first. A repair pass then makes any swap that gives up quieter time for a busier half hour
 * left short (`swapsFor`, `swapGain`). Every half hour left uncovered is a gap with a reason. `existing` shifts
 * (already on the schedule) count as cover and as each person's hours.
 */
export function suggest(people: Person[], needs: Need[], existing: Shift[], busy?: Map<string, number>): { shifts: Shift[]; gaps: Gap[] } {
	const demand = demandOf(needs);
	/** How busy a half hour has been: its average when known, else the people it needs. */
	const busyOf = (k: string) => (busy ? (busy.get(k) ?? 0) : (demand.get(k) ?? 0));
	const topBusy = Math.max(0, ...[...demand.keys()].map(busyOf));
	/** What covering a half hour is worth: the people it needs, plus a share for how busy it has been. */
	const worth = (k: string) => (demand.get(k) ?? 0) + busyOf(k) / (topBusy + 1);
	const remaining = new Map(demand);
	for (const s of existing)
		for (let m = s.start; m < s.end; m += STEP) {
			const k = `${s.place}|${s.weekday}|${m}`;
			if (remaining.has(k)) remaining.set(k, Math.max(0, remaining.get(k)! - 1));
		}
	const all: Shift[] = [...existing];
	const made: Shift[] = [];
	const gapCells: Array<{ place: string; weekday: number; minute: number; short: number; reason: GapReason }> = [];
	const parse = (k: string) => {
		const [place, wd, m] = k.split('|');
		return { place, weekday: Number(wd), minute: Number(m) };
	};
	/** The need's own run of cells at this place and day around `minute` (the time as asked for). */
	const runOf = (place: string, weekday: number, minute: number) => {
		let a = minute, b = minute + STEP;
		while ((demand.get(`${place}|${weekday}|${a - STEP}`) ?? 0) > 0) a -= STEP;
		while ((demand.get(`${place}|${weekday}|${b}`) ?? 0) > 0) b += STEP;
		return { a, b };
	};
	const scheduled = (id: number) => all.filter((s) => s.personId === id).reduce((n, s) => n + len(s), 0);

	/** The shifts `p` could take covering the cell, longest first, or why there are none. Depends only on the
	 *  person's own shifts (and fixed things: availability, the need's run), so it is kept until they get a shift. */
	const cache = new Map<number, Map<string, Shift[] | GapReason>>();
	function windows(p: Person, place: string, weekday: number, minute: number): Shift[] | GapReason {
		let mine = cache.get(p.id);
		if (!mine) cache.set(p.id, (mine = new Map()));
		const key = `${place}|${weekday}|${minute}`;
		const hit = mine.get(key);
		if (hit !== undefined) return hit;
		const out = windowsNow(p, place, weekday, minute);
		mine.set(key, out);
		return out;
	}
	function windowsNow(p: Person, place: string, weekday: number, minute: number): Shift[] | GapReason {
		if (!p.avail.has(cellKey(weekday, minute))) return 'nobody';
		const own = all.filter((s) => s.personId === p.id && s.weekday === weekday);
		const busy = (m: number) => own.some((s) => s.start <= m && s.end > m);
		if (busy(minute)) return 'busy';
		const { a, b } = runOf(place, weekday, minute);
		const minLen = Math.min(MIN_SHIFT, b - a);
		const budget = p.max - scheduled(p.id);
		if (budget < minLen) return 'max';
		const ok = (m: number) => m >= a && m < b && p.avail.has(cellKey(weekday, m)) && !busy(m);
		let lo = minute, hi = minute + STEP;
		while (ok(lo - STEP)) lo -= STEP;
		while (ok(hi)) hi += STEP;
		if (hi - lo < minLen) return 'short';
		const found: Shift[] = [];
		let why: GapReason = 'short';
		for (let L = Math.min(hi - lo, MAX_STRETCH, budget - (budget % STEP)); L >= minLen; L -= STEP) {
			for (let s = Math.max(lo, minute + STEP - L); s <= Math.min(minute, hi - L); s += STEP) {
				const shift: Shift = { personId: p.id, place, weekday, start: s, end: s + L };
				const c = checkShift(shift, p, all, true);
				if (c.ok) found.push(shift);
				else if (c.problems[0].code === 'stretch') why = 'break';
				else if (c.problems[0].code === 'max' && why !== 'break') why = 'max';
			}
			if (found.length) break; // the longest that fits; shorter ones only cover less
		}
		return found.length ? found : why;
	}
	/** How many people could take each open half hour, from the last look: a window that covers the busiest half
	 *  hours, and those fewest others can take, is worth more. */
	const takers = new Map<string, number>();
	const coverOf = (s: Shift) => {
		let n = 0;
		for (let m = s.start; m < s.end; m += STEP) {
			const k = `${s.place}|${s.weekday}|${m}`;
			if ((remaining.get(k) ?? 0) > 0) n += worth(k) / Math.max(1, takers.get(k) ?? 1);
		}
		return n;
	};

	/** Busiest first, then the one asking for the most people, then the fewest takers, then clock order. */
	const before = (k: string, n: number, other: string, m: number) => {
		const b = busyOf(k) - busyOf(other);
		if (b) return b > 0;
		const d = (demand.get(k) ?? 0) - (demand.get(other) ?? 0);
		if (d) return d > 0;
		return n < m;
	};

	/** Inside a shift that passed checkShift (any part of it passes too: shorter, so no new overlap, stretch or
	 *  hours), the minimum-length piece covering `minute` worth the most, grown a half hour at a time only over open
	 *  half hours at least as busy as `floor` (the busiest open elsewhere). Nothing open elsewhere: the whole shift. */
	function trimmed(s: Shift, minLen: number, minute: number, floor: number): Shift {
		if (len(s) <= minLen || floor <= 0) return s;
		let best: Shift = s, bestWorth = -1;
		for (let st = Math.max(s.start, minute + STEP - minLen); st <= Math.min(minute, s.end - minLen); st += STEP) {
			const piece = { ...s, start: st, end: st + minLen };
			const w = coverOf(piece);
			if (w > bestWorth) { best = piece; bestWorth = w; }
		}
		const keep = (m: number) => {
			const k = `${s.place}|${s.weekday}|${m}`;
			return (remaining.get(k) ?? 0) > 0 && busyOf(k) >= floor;
		};
		let { start, end } = best;
		for (;;) {
			const left = start > s.start && keep(start - STEP) ? busyOf(`${s.place}|${s.weekday}|${start - STEP}`) : -1;
			const right = end < s.end && keep(end) ? busyOf(`${s.place}|${s.weekday}|${end}`) : -1;
			if (left < 0 && right < 0) break;
			if (right >= left) end += STEP;
			else start -= STEP;
		}
		return { ...s, start, end };
	}

	for (let guard = 0; guard < 100_000; guard++) {
		const open = [...remaining].filter(([, n]) => n > 0).map(([k]) => k).sort();
		if (!open.length) break;
		let pick: { key: string; options: Array<{ p: Person; shifts: Shift[] }>; whys: GapReason[] } | null = null;
		for (const key of open) {
			const { place, weekday, minute } = parse(key);
			const options: Array<{ p: Person; shifts: Shift[] }> = [];
			const whys: GapReason[] = [];
			for (const p of people) {
				const r = windows(p, place, weekday, minute);
				if (typeof r === 'string') whys.push(r);
				else options.push({ p, shifts: r });
			}
			takers.set(key, options.length);
			// Nobody can take it: a gap now (people only get busier, so it would never fill).
			if (!options.length) {
				pick = { key, options, whys };
				break;
			}
			if (!pick || before(key, options.length, pick.key, pick.options.length)) pick = { key, options, whys };
		}
		if (!pick) break;
		const { place, weekday, minute } = parse(pick.key);
		if (!pick.options.length) {
			const counts = new Map<GapReason, number>();
			for (const w of pick.whys) if (w !== 'nobody') counts.set(w, (counts.get(w) ?? 0) + 1);
			const reason: GapReason = counts.size ? [...counts].sort((x, y) => y[1] - x[1])[0][0] : 'nobody';
			gapCells.push({ place, weekday, minute, short: remaining.get(pick.key)!, reason });
			remaining.set(pick.key, 0);
			continue;
		}
		// Hours short, decided per person: their hours left against the open half hours they could take. Short, their
		// shift is the 2-hour minimum around the busy half hours, grown only over half hours at least as busy as the
		// busiest one they could take elsewhere, so their hours go to the next busiest block, not quiet time here.
		const { a: runA, b: runB } = runOf(place, weekday, minute);
		const openFor = (p: Person) => [...remaining].filter(([k, n]) => {
			if (n <= 0) return false;
			const c = parse(k);
			return p.avail.has(cellKey(c.weekday, c.minute)) && !all.some((s) => s.personId === p.id && s.weekday === c.weekday && s.start <= c.minute && s.end > c.minute);
		}).map(([k]) => k);
		const ranked = pick.options.map(({ p, shifts }) => {
			const mineOpen = openFor(p);
			let shift = shifts.reduce((x, y) => (coverOf(y) > coverOf(x) ? y : x));
			if (p.max - scheduled(p.id) < mineOpen.length * STEP) {
				const elsewhere = Math.max(0, ...mineOpen.filter((k) => {
					const c = parse(k);
					return c.place !== place || c.weekday !== weekday || c.minute < runA || c.minute >= runB;
				}).map(busyOf));
				shift = trimmed(shift, Math.min(MIN_SHIFT, runB - runA), minute, elsewhere);
			}
			// How scarce the person is: the open half hours they could take outside this shift. Fewer means fewer other
			// places their hours could go, so they take this one and the others stay free for what only they can do.
			const other = mineOpen.filter((k) => {
				const c = parse(k);
				return c.place !== place || c.weekday !== weekday || c.minute < shift.start || c.minute >= shift.end;
			}).length;
			return { p, shift, covers: coverOf(shift), other };
		});
		ranked.sort((x, y) => (y.p.wish - scheduled(y.p.id)) - (x.p.wish - scheduled(x.p.id)) || x.other - y.other || y.covers - x.covers || len(y.shift) - len(x.shift) || x.p.id - y.p.id);
		// Never a second person on a seat already filled: trim each end while that half hour needs
		// nobody more, down to the shift's own minimum. A shorter piece of a shift that passed checkShift passes too.
		const chosen = { ...ranked[0].shift };
		const minKeep = Math.min(MIN_SHIFT, len(ranked[0].shift));
		const full = (m: number) => (remaining.get(`${place}|${weekday}|${m}`) ?? 0) <= 0;
		while (chosen.end - chosen.start - STEP >= minKeep && full(chosen.start)) chosen.start += STEP;
		while (chosen.end - chosen.start - STEP >= minKeep && full(chosen.end - STEP)) chosen.end -= STEP;
		all.push(chosen);
		made.push(chosen);
		cache.delete(chosen.personId);
		for (let m = chosen.start; m < chosen.end; m += STEP) {
			const k = `${place}|${weekday}|${m}`;
			if ((remaining.get(k) ?? 0) > 0) remaining.set(k, remaining.get(k)! - 1);
		}
	}
	repair(people, made, all, demand, busyOf, runOf);
	// The gaps as they stand after the repair: each half hour still short, with the reason found while filling (a
	// half hour the repair gave up for a busier one: everyone available spent their hours elsewhere, 'max').
	const why = new Map(gapCells.map((g) => [`${g.place}|${g.weekday}|${g.minute}`, g.reason]));
	gapCells.length = 0;
	const cover = coverMap(all, demand);
	for (const [k, need] of demand) {
		const short = need - (cover.get(k) ?? 0);
		if (short <= 0) continue;
		const c = parse(k);
		gapCells.push({ ...c, short, reason: why.get(k) ?? 'max' });
	}
	// Gap cells next to each other with the same place, reason and shortfall are one gap.
	const gaps: Gap[] = [];
	for (const g of gapCells.sort((x, y) => x.place.localeCompare(y.place) || x.weekday - y.weekday || x.minute - y.minute)) {
		const last = gaps[gaps.length - 1];
		if (last && last.place === g.place && last.weekday === g.weekday && last.end === g.minute && last.reason === g.reason && last.short === g.short) last.end += STEP;
		else gaps.push({ place: g.place, weekday: g.weekday, start: g.minute, end: g.minute + STEP, short: g.short, reason: g.reason });
	}
	made.sort((x, y) => x.weekday - y.weekday || x.start - y.start || x.place.localeCompare(y.place));
	return { shifts: made, gaps };
}

/** How many shifts cover each needed half hour. */
function coverMap(shifts: Shift[], demand: Map<string, number>): Map<string, number> {
	const cover = new Map<string, number>();
	for (const s of shifts)
		for (let m = s.start; m < s.end; m += STEP) {
			const k = `${s.place}|${s.weekday}|${m}`;
			if (demand.has(k)) cover.set(k, (cover.get(k) ?? 0) + 1);
		}
	return cover;
}

/** What a change to the schedule is worth: the busy weight of half hours it makes covered, less the weight of those
 *  it leaves short. Only cover up to the people a half hour needs counts. */
export function swapGain(cover: Map<string, number>, demand: Map<string, number>, value: (k: string) => number, removed: Shift[], added: Shift[]): number {
	const delta = new Map<string, number>();
	for (const [list, d] of [[removed, -1], [added, 1]] as const)
		for (const s of list) for (let m = s.start; m < s.end; m += STEP) {
			const k = `${s.place}|${s.weekday}|${m}`;
			if (demand.has(k)) delta.set(k, (delta.get(k) ?? 0) + d);
		}
	let gain = 0;
	for (const [k, d] of delta) {
		const need = demand.get(k)!, was = cover.get(k) ?? 0;
		gain += value(k) * (Math.min(need, was + d) - Math.min(need, was));
	}
	return gain;
}

/**
 * The swaps the repair (and the property test) look at, for one person and one half hour left short: one of their
 * suggested shifts given up, or cut by the new shift's length at either end (keeping its own minimum), for a new
 * shift of the minimum length (2 hours, or the need's run if shorter) around the short half hour. Only swaps every
 * shift of which passes checkShift (strict).
 */
export function swapsFor(
	p: Person, short: { place: string; weekday: number; minute: number }, mine: Shift[], all: Shift[],
	runOf: (place: string, weekday: number, minute: number) => { a: number; b: number }
): Array<{ removed: Shift; kept: Shift | null; added: Shift }> {
	const out: Array<{ removed: Shift; kept: Shift | null; added: Shift }> = [];
	if (!p.avail.has(cellKey(short.weekday, short.minute))) return out;
	const { a, b } = runOf(short.place, short.weekday, short.minute);
	const L = Math.min(MIN_SHIFT, b - a);
	for (const s of mine) {
		const r = runOf(s.place, s.weekday, s.start);
		const minS = Math.min(MIN_SHIFT, r.b - r.a);
		const keeps: Array<Shift | null> = [null];
		if (len(s) - L >= minS) keeps.push({ ...s, start: s.start + L }, { ...s, end: s.end - L });
		for (const kept of keeps) {
			const others = all.filter((x) => x !== s).concat(kept ? [kept] : []);
			for (let st = Math.max(a, short.minute + STEP - L); st <= Math.min(short.minute, b - L); st += STEP) {
				const added: Shift = { personId: p.id, place: short.place, weekday: short.weekday, start: st, end: st + L };
				if (checkShift(added, p, others, true).ok) out.push({ removed: s, kept, added });
			}
		}
	}
	return out;
}

/** After the greedy fill: while a person could give up quieter time for a busier half hour left short (a swap with a
 *  gain), make the best such swap. Each swap raises the busy weight covered, so it ends. */
function repair(
	people: Person[], made: Shift[], all: Shift[], demand: Map<string, number>, value: (k: string) => number,
	runOf: (place: string, weekday: number, minute: number) => { a: number; b: number }
) {
	for (let guard = 0; guard < 500; guard++) {
		const cover = coverMap(all, demand);
		let best: { gain: number; removed: Shift; kept: Shift | null; added: Shift } | null = null;
		for (const [k, need] of demand) {
			if ((cover.get(k) ?? 0) >= need || value(k) <= 0) continue;
			const [place, wd, m] = k.split('|');
			const short = { place, weekday: Number(wd), minute: Number(m) };
			for (const p of people) {
				const mine = made.filter((s) => s.personId === p.id);
				if (!mine.length) continue;
				for (const sw of swapsFor(p, short, mine, all, runOf)) {
					const gain = swapGain(cover, demand, value, [sw.removed], [sw.added, ...(sw.kept ? [sw.kept] : [])]);
					if (gain > 1e-9 && (!best || gain > best.gain + 1e-9)) best = { gain, ...sw };
				}
			}
		}
		if (!best) return;
		for (const list of [made, all]) {
			list.splice(list.indexOf(best.removed), 1);
			if (best.kept) list.push(best.kept);
			list.push(best.added);
		}
	}
}

/** A short fingerprint of a suggestion, so "Accept all" accepts what the page showed or nothing. */
export function printOf(shifts: Shift[]): string {
	let h = 2166136261;
	for (const c of shifts.map((s) => `${s.personId},${s.place},${s.weekday},${s.start},${s.end}`).join(';')) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
	return `${shifts.length}-${h.toString(16)}`;
}
