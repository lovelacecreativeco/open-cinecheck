// Counted stock and options (opencinecheck.com/docs/catalog/counted-stock): the pure rules in src/lib/stock.ts. The option check is compared with an
// exhaustive search over 1,000 random sets of bookings: it never lets an option be overbooked, and it never refuses
// an "any" line when some way of giving every line its stock exists.
import { describe, expect, it } from 'vitest';
import { addFits, changeFits, KIN, decideConvert, decideCountBack, decideCountOut, decideStock, lineWords, pickLine, stockAfterBack, stockFits, stockFree, type Caps, type StockDemand } from '../../src/lib/stock';

const h = (n: number) => new Date(Date.UTC(2031, 0, 1, n));
const NOW = h(0);
const dem = (qty: number, option: number | null, a: number, z: number, extra: Partial<StockDemand> = {}): StockDemand => ({ qty, option, start: h(a), end: h(z), ...extra });

/** The definition, by brute force: give every "any" line one split for its whole time, every way there is, and see
 *  whether some way keeps every bucket within its stock at every hour. Times are whole hours from 0 to 30. */
function bruteFits(caps: Caps, demands: StockDemand[]): boolean {
	const buckets = Object.keys(caps).map(Number);
	const fixedLoad = (hour: number, b: number) =>
		demands.reduce((n, d) => {
			const live = d.start <= h(hour) && d.end > h(hour);
			if (!live) return n;
			if (d.option === b) return n + d.qty;
			if (d.option === null) return n + (d.fixed?.[b] ?? 0);
			return n;
		}, 0);
	const flex = demands.filter((d) => d.option === null).map((d) => ({ d, q: d.qty - Object.values(d.fixed ?? {}).reduce((n, x) => n + x, 0) })).filter((f) => f.q > 0);
	const splits = (q: number, k: number): number[][] => (k === 1 ? [[q]] : Array.from({ length: q + 1 }, (_, i) => splits(q - i, k - 1).map((rest) => [i, ...rest])).flat());
	const choice: number[][] = [];
	const go = (i: number): boolean => {
		if (i === flex.length) {
			for (let hour = 0; hour < 30; hour++)
				for (let bi = 0; bi < buckets.length; bi++) {
					let load = fixedLoad(hour, buckets[bi]);
					flex.forEach((f, j) => { if (f.d.start <= h(hour) && f.d.end > h(hour)) load += choice[j][bi]; });
					if (load > caps[buckets[bi]]) return false;
				}
			return true;
		}
		for (const s of splits(flex[i].q, buckets.length)) {
			choice[i] = s;
			if (go(i + 1)) return true;
		}
		return false;
	};
	// A specific line for an option with no stock can never fit.
	if (demands.some((d) => d.option !== null && d.qty > 0 && !(d.option in caps))) return false;
	return go(0);
}

function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

describe('options: the check', () => {
	it('an any line and a PL line compete for the same PL stock', () => {
		const caps = { 1: 1, 2: 0 }; // one PL lens, no EF
		expect(stockFree(caps, [dem(1, null, 1, 5)], { option: 1, start: h(2), end: h(3) }, NOW)).toBe(0);
		expect(stockFree(caps, [dem(1, 1, 1, 5)], { option: null, start: h(2), end: h(3) }, NOW)).toBe(0);
		expect(stockFree({ 1: 1, 2: 1 }, [dem(1, null, 1, 5)], { option: 1, start: h(2), end: h(3) }, NOW)).toBe(1);
	});
	it('an any line keeps one split for its whole time: checking each hour alone would double-book', () => {
		// PL 1, EF 1. A: any, hours 0–10. B: PL, 0–5. C: EF, 5–10. Each hour on its own fits (A takes EF, then PL), but A
		// can't swap lenses halfway, so C must be refused.
		const caps = { 1: 1, 2: 1 };
		const held = [dem(1, null, 0, 10), dem(1, 1, 0, 5)];
		expect(stockFree(caps, held, { option: 2, start: h(5), end: h(10) }, NOW)).toBe(0);
		expect(bruteFits(caps, [...held, dem(1, 2, 5, 10)])).toBe(false);
		expect(stockFits(caps, [...held, dem(1, 2, 5, 10)], NOW)).toBe('no');
		// The PL lens is free from 5 on, for a PL line.
		expect(stockFree(caps, held, { option: 1, start: h(5), end: h(10) }, NOW)).toBe(1);
	});
	it('what is already out stays in its bucket', () => {
		// An any line out with the only PL lens: a PL booking for the same hours has none, an EF booking has one.
		const caps = { 1: 1, 2: 1 };
		const out = [dem(1, null, 0, 5, { out: true, fixed: { 1: 1 } })];
		expect(stockFree(caps, out, { option: 1, start: h(1), end: h(3) }, NOW)).toBe(0);
		expect(stockFree(caps, out, { option: 2, start: h(1), end: h(3) }, NOW)).toBe(1);
	});
	it('overdue gear still out holds its bucket with no end', () => {
		const caps = { 1: 1 };
		expect(stockFree(caps, [dem(1, 1, 0, 2, { out: true })], { option: 1, start: h(20), end: h(22) }, h(10))).toBe(0);
	});
	it('stock with no option is only taken by any lines', () => {
		const caps = { 0: 2, 1: 0 };
		expect(stockFree(caps, [], { option: 1, start: h(1), end: h(2) }, NOW)).toBe(0);
		expect(stockFree(caps, [], { option: null, start: h(1), end: h(2) }, NOW)).toBe(2);
	});
	it('a change that breaks what fits is refused; one that only keeps an old shortfall is not', () => {
		const before = { caps: { 1: 2 }, demands: [dem(2, 1, 1, 4)] };
		expect(changeFits(before, { caps: { 1: 1 }, demands: before.demands }, NOW)).toBe(false);
		expect(changeFits(before, { caps: { 1: 3 }, demands: before.demands }, NOW)).toBe(true);
		const short = { caps: { 1: 1 }, demands: [dem(2, 1, 1, 4)] };
		expect(changeFits(short, { caps: { 1: 1 }, demands: short.demands }, NOW)).toBe(true);
	});

	it('property: the check matches an exhaustive search over 1,000 random sets of bookings', () => {
		const rnd = rng(11);
		for (let trial = 0; trial < 1000; trial++) {
			const k = 1 + Math.floor(rnd() * 3);
			const caps: Caps = {};
			for (let b = 1; b <= k; b++) caps[b] = Math.floor(rnd() * 3);
			if (rnd() < 0.2) caps[0] = Math.floor(rnd() * 2);
			const buckets = Object.keys(caps).map(Number);
			const demands = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => {
				const a = Math.floor(rnd() * 20);
				const z = a + 1 + Math.floor(rnd() * 8);
				const qty = 1 + Math.floor(rnd() * 2);
				const opt = rnd() < 0.5 ? null : 1 + Math.floor(rnd() * k);
				return dem(qty, opt, a, z);
			});
			expect(stockFits(caps, demands, NOW), JSON.stringify({ caps, demands })).toBe(bruteFits(caps, demands) ? 'yes' : 'no');
			void buckets;
		}
	});

	it('answers in good time however much stock is lent for the same days (it once never did), and right', () => {
		// Fourteen of the program's own, 160 lots of one lent for the same four days, and a busy calendar around them.
		const rnd = rng(5);
		const caps: Caps = { 0: 14 };
		const kin: Record<number, number> = {};
		const demands: StockDemand[] = [];
		for (let l = 1; l <= 160; l++) {
			caps[-l] = 1;
			kin[-l] = 0;
			demands.push({ qty: 1, option: -l, start: new Date(0), end: h(48) }, { qty: 1, option: -l, start: h(144), end: new Date(8.64e15) });
		}
		caps[KIN] = kin;
		for (let i = 0; i < 60; i++) {
			const a = Math.floor(rnd() * 200);
			const d = dem(1 + Math.floor(rnd() * 3), null, a, a + 5 + Math.floor(rnd() * 60));
			if (addFits(caps, demands, [d], NOW)) demands.push(d);
		}
		const t = performance.now();
		const inside = stockFree(caps, demands, { option: null, start: h(60), end: h(84) }, NOW), over = stockFree(caps, demands, { option: null, start: h(40), end: h(84) }, NOW);
		expect(performance.now() - t).toBeLessThan(5000);
		// Only a booking wholly inside the lent days can have lent stock.
		expect(inside).toBeGreaterThan(100);
		expect(over).toBeLessThanOrEqual(14);
		expect(addFits(caps, demands, [dem(inside, null, 60, 84)], NOW)).toBe(true);
		expect(addFits(caps, demands, [dem(inside + 1, null, 60, 84)], NOW)).toBe(false);
	});
	it('a question too hard to settle ends, and counts as not fitting', () => {
		const rnd = rng(1);
		const caps: Caps = { 1: 2, 2: 1, 3: 2, 4: 1, 5: 2 };
		const booked: StockDemand[] = [];
		let hard = 0;
		const t = performance.now();
		for (let i = 0; i < 20; i++) {
			const a = Math.floor(rnd() * 60), b = 1 + Math.floor(rnd() * 5);
			const d = dem(1 + Math.floor(rnd() * 2), rnd() < 0.5 ? b : null, a, a + 4 + Math.floor(rnd() * 20));
			const v = stockFits(caps, [...booked, d], NOW, 60);
			if (v === 'unknown') hard++;
			// Whatever the search says, a line is taken only when it found a way for every one.
			if (addFits(caps, booked, [d], NOW)) {
				booked.push(d);
				expect(stockFits(caps, booked, NOW)).toBe('yes');
			}
		}
		expect(hard).toBeGreaterThan(0);
		expect(performance.now() - t).toBeLessThan(5000);
	});

	it('property: over 1,000 random booking sequences no option is ever overbooked, and an any line is refused only when nothing fits', () => {
		const rnd = rng(2027);
		let refusedAny = 0, acceptedAny = 0;
		for (let trial = 0; trial < 1000; trial++) {
			const k = 2 + Math.floor(rnd() * 2);
			const caps: Caps = {};
			for (let b = 1; b <= k; b++) caps[b] = Math.floor(rnd() * 3);
			const booked: StockDemand[] = [];
			const steps = 2 + Math.floor(rnd() * 6);
			for (let s = 0; s < steps; s++) {
				const a = Math.floor(rnd() * 20);
				const z = a + 1 + Math.floor(rnd() * 8);
				const opt = rnd() < 0.5 ? null : 1 + Math.floor(rnd() * k);
				const q = 1 + Math.floor(rnd() * 2);
				const free = stockFree(caps, booked, { option: opt, start: h(a), end: h(z) }, NOW);
				const exact = bruteFits(caps, [...booked, dem(q, opt, a, z)]);
				// Honored when a valid allocation exists, refused when none does.
				expect(free >= q, JSON.stringify({ caps, booked, q, opt, a, z })).toBe(exact);
				if (free >= q) {
					booked.push(dem(q, opt, a, z));
					if (opt === null) acceptedAny++;
				} else if (opt === null) refusedAny++;
				// Never overbooked: what was accepted always has an allocation.
				expect(bruteFits(caps, booked)).toBe(true);
			}
		}
		// The sequences really exercised both answers for any lines.
		expect(refusedAny).toBeGreaterThan(50);
		expect(acceptedAny).toBeGreaterThan(50);
	});
});

describe('which line a scanned piece goes on', () => {
	it('its own option first, then any, and says when only other options are left', () => {
		const lines = [{ id: 1, option: null, room: 1 }, { id: 2, option: 5, room: 1 }];
		expect(pickLine(lines, 5)).toEqual({ ok: true, line: lines[1] });
		expect(pickLine(lines, 6)).toEqual({ ok: true, line: lines[0] });
		expect(pickLine([{ id: 2, option: 5, room: 1 }], 6)).toEqual({ ok: false, why: 'wrong_option', wanted: [5] });
		expect(pickLine([{ id: 2, option: 5, room: 0 }], 5)).toEqual({ ok: false, why: 'line_full' });
		expect(pickLine([], 5)).toEqual({ ok: false, why: 'not_on_booking' });
		// Stock with no option never fills an option's line.
		expect(pickLine([{ id: 2, option: 5, room: 1 }], 0)).toEqual({ ok: false, why: 'wrong_option', wanted: [5] });
	});
});

describe('counted stock', () => {
	it('counts out no more than the line has room for', () => {
		expect(decideCountOut({ qty: 25, toGo: 25, name: 'Sandbag' }).ok).toBe(true);
		expect(decideCountOut({ qty: 26, toGo: 25, name: 'Sandbag' })).toEqual({ ok: false, message: 'Only 25 more Sandbag are on this booking. Add more to the booking first if more went.' });
		expect(decideCountOut({ qty: 0, toGo: 25, name: 'Sandbag' }).ok).toBe(false);
		expect(decideCountOut({ qty: 1, toGo: 0, name: 'Sandbag' }).ok).toBe(false);
	});
	it('a partial count out leaves the rest to go; a partial return leaves the rest out', () => {
		expect(decideCountOut({ qty: 10, toGo: 25, name: 'Sandbag' }).ok).toBe(true);
		expect(decideCountBack({ out: 25, back: 10, missing: 0, damaged: 0, name: 'Sandbag' }).ok).toBe(true);
	});
	it('counts back with missing and damaged, never more than is out', () => {
		expect(decideCountBack({ out: 25, back: 23, missing: 2, damaged: 0, name: 'Sandbag' }).ok).toBe(true);
		expect(decideCountBack({ out: 25, back: 23, missing: 2, damaged: 1, name: 'Sandbag' })).toEqual({ ok: false, message: 'Only 25 Sandbag are out on this booking, but 26 were counted.' });
		expect(decideCountBack({ out: 25, back: 0, missing: 0, damaged: 0, name: 'Sandbag' }).ok).toBe(false);
		expect(decideCountBack({ out: 0, back: 1, missing: 0, damaged: 0, name: 'Sandbag' }).ok).toBe(false);
		expect(decideCountBack({ out: 5, back: -1, missing: 0, damaged: 0, name: 'Sandbag' }).ok).toBe(false);
	});
	it('missing pieces leave what is on hand; damaged ones go to repair', () => {
		expect(stockAfterBack({ onHand: 40, inRepair: 0 }, { missing: 2, damaged: 0 })).toEqual({ onHand: 38, inRepair: 0 });
		expect(stockAfterBack({ onHand: 40, inRepair: 1 }, { missing: 0, damaged: 3 })).toEqual({ onHand: 40, inRepair: 4 });
	});
	it('a stocktake keeps in repair within on hand', () => {
		expect(decideStock({ onHand: 40, inRepair: 2 }).ok).toBe(true);
		expect(decideStock({ onHand: 2, inRepair: 3 }).ok).toBe(false);
		expect(decideStock({ onHand: -1, inRepair: 0 }).ok).toBe(false);
	});
});

describe('changing how a model is tracked', () => {
	const base = { from: 'serial' as const, to: 'bulk' as const, liveLines: 0, out: 0, inKits: 0, onHand: 0 };
	it('is refused while it is booked ahead or out', () => {
		expect(decideConvert({ ...base, out: 2 }).ok).toBe(false);
		expect(decideConvert({ ...base, liveLines: 1 })).toEqual({ ok: false, message: 'It is on 1 booking that is reserved or out. Finish or change it first.' });
	});
	it('is refused for items inside kits, and for too many pieces to label', () => {
		expect(decideConvert({ ...base, inKits: 3 }).ok).toBe(false);
		expect(decideConvert({ ...base, from: 'bulk', to: 'serial', onHand: 501 }).ok).toBe(false);
		expect(decideConvert({ ...base, from: 'bulk', to: 'serial', onHand: 40 }).ok).toBe(true);
	});
	it('is refused when nothing would change', () => {
		expect(decideConvert({ ...base, to: 'serial' }).ok).toBe(false);
	});
	it('goes ahead otherwise', () => {
		expect(decideConvert(base).ok).toBe(true);
	});
});

describe('words', () => {
	it('says the option in plain words, or any', () => {
		expect(lineWords('Prime lens', 'Mount', 'PL', true)).toBe('Prime lens (Mount: PL)');
		expect(lineWords('Prime lens', 'Mount', null, true)).toBe('Prime lens (any mount)');
		expect(lineWords('Sandbag', '', null, false)).toBe('Sandbag');
		expect(lineWords('C-stand', '', null, true)).toBe('C-stand (any option)');
	});
});
