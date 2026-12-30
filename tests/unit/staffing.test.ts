import { describe, expect, it, beforeEach } from 'vitest';
process.env.SECRET_KEY ??= 'unit-secret-key-0123456789';
import { sql } from 'kysely';
import { openStore, run, all, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { CELLS, DAY_END, DAY_START, MAX_STRETCH, BREAK_MIN, MIN_SHIFT, STEP, cellKey, checkShift, demandOf, stretches, suggest, type Need, type Person, type Shift } from '../../src/plugins/staffing/schedule';
import { handoverAverages, hourly, needsFromBusy } from '../../src/plugins/staffing/busy';
import { acceptAll, busyFor, handoverTimes, local, needsSetFromBusyAt, publish, putShift, saveAvailability, setMax, setNeedsFromBusy, suggestion } from '../../src/plugins/staffing/index';
import { printOf, swapGain, swapsFor } from '../../src/plugins/staffing/schedule';
import { round15, rounded, stateOf } from '../../src/plugins/student-workers/card';
import { markWorker, saveDetails, weekFor } from '../../src/plugins/student-workers/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

/** A small seeded random number generator, so a failing week can be found again. */
function rng(seed: number) {
	let x = seed >>> 0 || 1;
	return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

describe('the suggester', () => {
	it('1,000 random weeks: never over the max, never two at once, no 5-hour stretch without a break, inside availability, every gap said', () => {
		for (let seed = 1; seed <= 1000; seed++) {
			const r = rng(seed);
			const pick = (n: number) => Math.floor(r() * n);
			const days = [1, 2, 3, 4, 5, 6, 7].filter(() => r() < 0.6);
			if (!days.length) days.push(1 + pick(7));
			const people: Person[] = Array.from({ length: 1 + pick(6) }, (_, i) => {
				const avail = new Set<string>();
				for (const wd of days) {
					let m = DAY_START + pick(8) * STEP;
					while (m < DAY_END) {
						const run = 1 + pick(14);
						for (let k = 0; k < run && m < DAY_END; k++, m += STEP) if (r() < 0.9) avail.add(cellKey(wd, m));
						m += pick(6) * STEP;
					}
				}
				return { id: i + 1, name: `P${i + 1}`, avail, max: pick(5) === 0 ? 0 : (1 + pick(30)) * 60, wish: pick(3) === 0 ? 0 : pick(25) * 60 };
			});
			const places = ['counter', 'lab:1', 'lab:2'].slice(0, 1 + pick(3));
			const needs: Need[] = [];
			for (let n = 0; n < 1 + pick(10); n++) {
				const start = DAY_START + pick(30) * STEP;
				const end = Math.min(DAY_END, start + (1 + pick(16)) * STEP);
				needs.push({ place: places[pick(places.length)], weekday: days[pick(days.length)], start, end, people: 1 + pick(3) });
			}
			const { shifts, gaps } = suggest(people, needs, []);
			const ctx = `seed ${seed}`;
			const demand = demandOf(needs);
			for (const p of people) {
				const mine = shifts.filter((s) => s.personId === p.id);
				expect(mine.reduce((n, s) => n + s.end - s.start, 0), ctx).toBeLessThanOrEqual(p.max);
				for (const a of mine) {
					for (const b of mine) if (a !== b && a.weekday === b.weekday) expect(a.start < b.end && b.start < a.end, ctx).toBe(false);
					for (let m = a.start; m < a.end; m += STEP) expect(p.avail.has(cellKey(a.weekday, m)), ctx).toBe(true);
					expect(a.start % STEP === 0 && a.end % STEP === 0 && a.start >= DAY_START && a.end <= DAY_END && a.end > a.start, ctx).toBe(true);
					// Never shorter than 2 hours unless the need it covers is shorter.
					let lo = a.start, hi = a.end;
					while ((demand.get(`${a.place}|${a.weekday}|${lo - STEP}`) ?? 0) > 0) lo -= STEP;
					while ((demand.get(`${a.place}|${a.weekday}|${hi}`) ?? 0) > 0) hi += STEP;
					expect(a.end - a.start, ctx).toBeGreaterThanOrEqual(Math.min(MIN_SHIFT, hi - lo));
				}
				for (const wd of days) for (const st of stretches(mine.filter((s) => s.weekday === wd))) expect(st.end - st.start, ctx).toBeLessThanOrEqual(MAX_STRETCH);
				// …and the stretches really are apart by a break.
				for (const wd of days) {
					const st = stretches(mine.filter((s) => s.weekday === wd));
					for (let i = 1; i < st.length; i++) expect(st[i].start - st[i - 1].end, ctx).toBeGreaterThanOrEqual(BREAK_MIN);
				}
			}
			// Every half hour needed and not covered sits inside a gap with a reason.
			for (const [k, need] of demand) {
				const [place, wd, m] = k.split('|');
				const on = shifts.filter((s) => s.place === place && s.weekday === Number(wd) && s.start <= Number(m) && s.end > Number(m)).length;
				if (on >= need) continue;
				const g = gaps.find((x) => x.place === place && x.weekday === Number(wd) && x.start <= Number(m) && x.end > Number(m));
				expect(g, `${ctx}: ${k} short by ${need - on}`).toBeTruthy();
				expect(g!.reason, ctx).toMatch(/^(nobody|busy|max|break|short)$/);
			}
			for (const s of shifts) expect(checkShift(s, people.find((p) => p.id === s.personId)!, shifts.filter((x) => x !== s), true).ok, ctx).toBe(true);
		}
	});

	it('fills the scarcest half hour first and prefers whoever is furthest under their wished hours', () => {
		const all = (from: number, to: number) => new Set(CELLS.filter((m) => m >= from && m < to).map((m) => cellKey(1, m)));
		const people: Person[] = [
			{ id: 1, name: 'Ann', avail: all(9 * 60, 17 * 60), max: 20 * 60, wish: 2 * 60 },
			{ id: 2, name: 'Bo', avail: all(9 * 60, 13 * 60), max: 20 * 60, wish: 10 * 60 }
		];
		const { shifts, gaps } = suggest(people, [{ place: 'counter', weekday: 1, start: 9 * 60, end: 17 * 60, people: 1 }], []);
		expect(gaps).toEqual([]);
		// Only Ann can do the afternoon, so it is filled first, and her five hours end at 5 pm; Bo, who can only do the
		// morning, takes 9 to 12: never a second person on the one-person seat Ann already covers from 12.
		expect(shifts).toEqual([
			{ personId: 2, place: 'counter', weekday: 1, start: 540, end: 720 },
			{ personId: 1, place: 'counter', weekday: 1, start: 720, end: 1020 }
		]);
	});

	it('never puts two people on a one-person seat', () => {
		const all = (from: number, to: number) => new Set(CELLS.filter((m) => m >= from && m < to).map((m) => cellKey(1, m)));
		const cases: Array<[Person[], Need]> = [
			[[{ id: 1, name: 'Dana', avail: all(540, 1020), max: 40 * 60, wish: 0 }, { id: 2, name: 'Ben', avail: all(540, 1020), max: 40 * 60, wish: 0 }], { place: 'counter', weekday: 1, start: 540, end: 1020, people: 1 }],
			[[{ id: 1, name: 'Ana', avail: all(600, 900), max: 40 * 60, wish: 0 }, { id: 2, name: 'Ben', avail: all(720, 960), max: 40 * 60, wish: 0 }], { place: 'counter', weekday: 1, start: 480, end: 960, people: 1 }]
		];
		for (const [people, need] of cases) {
			const { shifts } = suggest(people, [need], []);
			let over = 0;
			for (let m = need.start; m < need.end; m += STEP) {
				const n = shifts.filter((x) => x.start <= m && x.end > m).length;
				if (n > 1) over += STEP;
			}
			// Only the 2-hour minimum may leave an overlap, never more than it needs.
			expect(over).toBeLessThan(MIN_SHIFT);
		}
		// Dana and Ben: 8 hours of seat, at most the minimum shift doubled, no longer 12 to 2 on top of a 9 to 2.
		const [dana] = cases;
		const r = suggest(dana[0], [dana[1]], []);
		expect(r.gaps).toEqual([]);
		expect(r.shifts.reduce((t, x) => t + (x.end - x.start), 0)).toBe(8 * 60);
	});

	it('covers the busy afternoon before the quiet morning (one person, 2 hours a week)', () => {
		const p: Person = { id: 1, name: 'Ann', avail: new Set(CELLS.map((m) => cellKey(1, m))), max: 2 * 60, wish: 0 };
		const needs: Need[] = [
			{ place: 'counter', weekday: 1, start: 9 * 60, end: 11 * 60, people: 1 },
			{ place: 'counter', weekday: 1, start: 14 * 60, end: 16 * 60, people: 2 }
		];
		const { shifts, gaps } = suggest([p], needs, []);
		expect(shifts).toEqual([{ personId: 1, place: 'counter', weekday: 1, start: 840, end: 960 }]);
		expect(gaps.map((g) => [g.start, g.end, g.short, g.reason])).toEqual([[540, 660, 1, 'max'], [840, 960, 1, 'busy']]);
	});

	it('fills the peak hour’s second person before the quiet morning’s first (needs set from busy times)', () => {
		// 8 Mondays: one handover at 9:00, twelve between 2:00 and 3:00 pm.
		const events: Array<{ date: string; weekday: number; minute: number }> = [];
		for (let w = 0; w < 8; w++) {
			const date = `2026-10-${String(5 + w * 7).padStart(2, '0')}`;
			events.push({ date, weekday: 1, minute: 540 });
			for (let i = 0; i < 12; i++) events.push({ date, weekday: 1, minute: 840 + i * 5 });
		}
		const b = handoverAverages(events);
		const needs = needsFromBusy('counter', 'counter', b, [1], { from: 9 * 60, until: 17 * 60 }, 6);
		expect(needs.map((n) => [n.start, n.end, n.people])).toEqual([[540, 840, 1], [840, 900, 2], [900, 1020, 1]]);
		const avail = new Set(CELLS.map((m) => cellKey(1, m)));
		const people: Person[] = [1, 2].map((id) => ({ id, name: `P${id}`, avail, max: 3 * 60, wish: 0 }));
		const busy = new Map(CELLS.map((m) => [`counter|1|${m}`, hourly(b, 1, m)] as const));
		const withBusy = suggest(people, needs, [], busy);
		expect(withBusy.shifts.map((s) => [s.personId, s.start, s.end])).toEqual([[1, 720, 900], [2, 840, 1020]]);
		expect(withBusy.gaps.map((g) => [g.start, g.end, g.short])).toEqual([[540, 720, 1]]);
		for (const r of [withBusy, suggest(people, needs, [])]) {
			// Both people are on through the peak hour, so 2 to 3 pm is never short; the quiet morning is.
			for (const m of [840, 870]) expect(r.shifts.filter((s) => s.start <= m && s.end > m)).toHaveLength(2);
			expect(r.gaps.some((g) => g.start < 900 && g.end > 840)).toBe(false);
			expect(r.gaps.some((g) => g.start === 540)).toBe(true);
		}
	});

	it('hours short: the 2-hour minimum around the busy half hour, the rest to the next busiest block', () => {
		// One person, 4 hours. Monday 9 to 1 needs one, only 9:00 is busy (10); Tuesday 2 to 4 needs one, all busy (9).
		const p: Person = { id: 1, name: 'Ann', avail: new Set([1, 2].flatMap((wd) => CELLS.map((m) => cellKey(wd, m)))), max: 4 * 60, wish: 0 };
		const needs: Need[] = [
			{ place: 'counter', weekday: 1, start: 9 * 60, end: 13 * 60, people: 1 },
			{ place: 'counter', weekday: 2, start: 14 * 60, end: 16 * 60, people: 1 }
		];
		const busy = new Map<string, number>([['counter|1|540', 10], ...[840, 870, 900, 930].map((m) => [`counter|2|${m}`, 9] as [string, number])]);
		const { shifts, gaps } = suggest([p], needs, [], busy);
		expect(shifts.map((s) => [s.weekday, s.start, s.end])).toEqual([[1, 540, 660], [2, 840, 960]]);
		expect(gaps.some((g) => g.weekday === 2)).toBe(false);
		expect(gaps.map((g) => [g.weekday, g.start, g.end, g.reason])).toEqual([[1, 660, 780, 'max']]);
		// With hours enough for both, the whole Monday need is still taken in one shift.
		const roomy = suggest([{ ...p, max: 6 * 60 }], needs, [], busy);
		expect(roomy.shifts.map((s) => [s.weekday, s.start, s.end])).toEqual([[1, 540, 780], [2, 840, 960]]);
		expect(roomy.gaps).toEqual([]);
	});

	it('hours short is decided per person: another person’s spare hours elsewhere don’t hide it', () => {
		const p: Person = { id: 1, name: 'Ann', avail: new Set([1, 2].flatMap((wd) => CELLS.map((m) => cellKey(wd, m)))), max: 4 * 60, wish: 0 };
		const wed: Person = { id: 2, name: 'Bo', avail: new Set(CELLS.map((m) => cellKey(3, m))), max: 20 * 60, wish: 0 };
		const needs: Need[] = [
			{ place: 'counter', weekday: 1, start: 9 * 60, end: 13 * 60, people: 1 },
			{ place: 'counter', weekday: 2, start: 14 * 60, end: 16 * 60, people: 1 }
		];
		const busy = new Map<string, number>([['counter|1|540', 10], ...[840, 870, 900, 930].map((m) => [`counter|2|${m}`, 9] as [string, number])]);
		for (const people of [[p, wed], [wed, p]]) {
			const { shifts, gaps } = suggest(people, needs, [], busy);
			expect(shifts.map((s) => [s.personId, s.weekday, s.start, s.end])).toEqual([[1, 1, 540, 660], [1, 2, 840, 960]]);
			expect(gaps.some((g) => g.weekday === 2)).toBe(false);
		}
	});

	it('the person with fewer other places to go takes a shared block, whatever the ids', () => {
		// Two people, 2 hours each. Mon 9–11 (9:00 busy 10) either can take; Tue 12–2 (busy 9) only person A.
		const needs: Need[] = [
			{ place: 'counter', weekday: 1, start: 9 * 60, end: 11 * 60, people: 1 },
			{ place: 'counter', weekday: 2, start: 12 * 60, end: 14 * 60, people: 1 }
		];
		const busy = new Map<string, number>([['counter|1|540', 10], ...[720, 750, 780, 810].map((m) => [`counter|2|${m}`, 9] as [string, number])]);
		for (const [a, b] of [[1, 2], [2, 1]]) {
			const A: Person = { id: a, name: 'A', avail: new Set([...CELLS.filter((m) => m >= 540 && m < 660).map((m) => cellKey(1, m)), ...CELLS.filter((m) => m >= 720 && m < 840).map((m) => cellKey(2, m))]), max: 2 * 60, wish: 0 };
			const B: Person = { id: b, name: 'B', avail: new Set(CELLS.filter((m) => m >= 540 && m < 660).map((m) => cellKey(1, m))), max: 2 * 60, wish: 0 };
			const { shifts, gaps } = suggest([A, B], needs, [], busy);
			expect(gaps, `A is ${a}`).toEqual([]);
			expect(shifts.map((s) => [s.personId, s.weekday, s.start, s.end])).toEqual([[b, 1, 540, 660], [a, 2, 720, 840]]);
		}
	});

	it('property, 400 random weeks with busy times: no busy half hour is left short while someone who could take it covers quieter time they could give up for it', () => {
		for (let seed = 1; seed <= 400; seed++) {
			const r = rng(seed * 7919);
			const pick = (n: number) => Math.floor(r() * n);
			const days = [1, 2, 3].filter(() => r() < 0.8);
			if (!days.length) days.push(1);
			const people: Person[] = Array.from({ length: 1 + pick(4) }, (_, i) => {
				const avail = new Set<string>();
				for (const wd of days) if (r() < 0.7) {
					const from = DAY_START + pick(16) * STEP;
					for (let m = from; m < Math.min(DAY_END, from + (4 + pick(16)) * STEP); m += STEP) avail.add(cellKey(wd, m));
				}
				return { id: i + 1, name: `P${i + 1}`, avail, max: (1 + pick(10)) * 60, wish: 0 };
			});
			const needs: Need[] = [];
			for (let n = 0; n < 1 + pick(6); n++) {
				const start = DAY_START + pick(24) * STEP;
				needs.push({ place: 'counter', weekday: days[pick(days.length)], start, end: Math.min(DAY_END, start + (2 + pick(10)) * STEP), people: 1 + pick(2) });
			}
			const demand = demandOf(needs);
			const busy = new Map<string, number>([...demand.keys()].map((k) => [k, pick(4) === 0 ? 0 : 1 + pick(10)]));
			const value = (k: string) => busy.get(k) ?? 0;
			const { shifts } = suggest(people, needs, [], busy);
			const runOf = (place: string, weekday: number, minute: number) => {
				let a = minute, b = minute + STEP;
				while ((demand.get(`${place}|${weekday}|${a - STEP}`) ?? 0) > 0) a -= STEP;
				while ((demand.get(`${place}|${weekday}|${b}`) ?? 0) > 0) b += STEP;
				return { a, b };
			};
			const cover = new Map<string, number>();
			for (const s of shifts) for (let m = s.start; m < s.end; m += STEP) cover.set(`${s.place}|${s.weekday}|${m}`, (cover.get(`${s.place}|${s.weekday}|${m}`) ?? 0) + 1);
			for (const [k, need] of demand) {
				if ((cover.get(k) ?? 0) >= need) continue;
				const [place, wd, m] = k.split('|');
				for (const p of people)
					for (const sw of swapsFor(p, { place, weekday: Number(wd), minute: Number(m) }, shifts.filter((s) => s.personId === p.id), shifts, runOf)) {
						const gain = swapGain(cover, demand, value, [sw.removed], [sw.added, ...(sw.kept ? [sw.kept] : [])]);
						expect(gain, `seed ${seed}: ${p.name} could swap ${JSON.stringify(sw)} for ${k}`).toBeLessThanOrEqual(1e-9);
					}
			}
		}
	});

	it('says why a need is left uncovered', () => {
		const p: Person = { id: 1, name: 'Ann', avail: new Set(CELLS.map((m) => cellKey(2, m))), max: 3 * 60, wish: 0 };
		const { gaps } = suggest([p], [{ place: 'counter', weekday: 1, start: 600, end: 660, people: 1 }, { place: 'counter', weekday: 2, start: 600, end: 1080, people: 1 }], []);
		expect(gaps.find((g) => g.weekday === 1)?.reason).toBe('nobody');
		expect(gaps.find((g) => g.weekday === 2)?.reason).toBe('max');
	});

	it('checkShift: a stretch over 5 hours without a break is refused; a 30-minute break makes two stretches', () => {
		const p: Person = { id: 1, name: 'Ann', avail: new Set(CELLS.map((m) => cellKey(1, m))), max: 40 * 60, wish: 0 };
		const morning: Shift = { personId: 1, place: 'counter', weekday: 1, start: 540, end: 720 };
		expect(checkShift({ personId: 1, place: 'lab:1', weekday: 1, start: 720, end: 900 }, p, [morning]).problems.map((x) => x.code)).toEqual(['stretch']);
		expect(checkShift({ personId: 1, place: 'lab:1', weekday: 1, start: 750, end: 900 }, p, [morning]).ok).toBe(true);
		expect(checkShift({ personId: 1, place: 'lab:1', weekday: 1, start: 700, end: 760 }, p, [morning]).problems.map((x) => x.code)).toContain('times');
		expect(checkShift({ personId: 1, place: 'lab:1', weekday: 1, start: 690, end: 780 }, p, [morning]).problems.map((x) => x.code)).toEqual(['overlap']);
	});
});

describe('busy times', () => {
	it('a hand-counted average: Monday 10:00 had 3 handovers over 2 Mondays, so 1.5; a lone Tuesday counts once', () => {
		const zone = 'UTC';
		const events = [
			'2026-11-02T10:05:00Z', // Monday 10:00
			'2026-11-02T10:29:00Z', // Monday 10:00
			'2026-11-09T10:10:00Z', // the next Monday 10:00
			'2026-11-09T15:00:00Z', // Monday 15:00: makes that Monday count, nothing at 10:00 more
			'2026-11-03T10:45:00Z' // Tuesday 10:30
		].map((t) => local(t, zone));
		const b = handoverAverages(events);
		expect(b.days.get(1)).toBe(2);
		expect(b.days.get(2)).toBe(1);
		expect(b.avg.get(cellKey(1, 600))).toBe(1.5);
		expect(b.avg.get(cellKey(1, 900))).toBe(0.5);
		expect(b.avg.get(cellKey(2, 630))).toBe(1);
		expect(hourly(b, 2, 600)).toBe(1); // 10:00 and 10:30 of Tuesday
		// One person per 6 handovers an hour, at least one in the open hours; nothing outside them.
		const needs = needsFromBusy('counter', 'counter', b, [1], { from: 9 * 60, until: 11 * 60 }, 6);
		expect(needs).toEqual([{ place: 'counter', weekday: 1, start: 540, end: 660, people: 1 }]);
		// Two Mondays of history are fewer than MIN_DAYS: the needs keep the one person.
		expect(needsFromBusy('counter', 'counter', b, [1], { from: 600, until: 660 }, 1)).toEqual([{ place: 'counter', weekday: 1, start: 600, end: 660, people: 1 }]);
		expect(needsFromBusy('lab:1', 'lab', b, [1], { from: 600, until: 660 }, 1)).toEqual([]);
	});

	it('one busy Monday is not every Monday: a weekday sets needs from busy times only once it has 4 days', () => {
		const events: Array<{ date: string; weekday: number; minute: number }> = [];
		for (let i = 0; i < 12; i++) events.push({ date: '2026-11-02', weekday: 1, minute: 600 });
		const one = handoverAverages(events);
		expect(one.avg.get(cellKey(1, 600))).toBe(12);
		expect(needsFromBusy('counter', 'counter', one, [1], { from: 600, until: 660 }, 6)).toEqual([{ place: 'counter', weekday: 1, start: 600, end: 660, people: 1 }]);
		// Three more quiet Mondays (something at 3 pm each) make four: the average is 3 an hour, now read.
		for (const date of ['2026-11-09', '2026-11-16', '2026-11-23']) events.push({ date, weekday: 1, minute: 900 });
		const four = handoverAverages(events);
		expect(four.days.get(1)).toBe(4);
		expect(needsFromBusy('counter', 'counter', four, [1], { from: 600, until: 660 }, 2)).toEqual([{ place: 'counter', weekday: 1, start: 600, end: 660, people: 2 }]);
	});
});

describe('time cards', () => {
	it('round to the nearest 15 minutes: 7 down, 8 up', () => {
		expect(round15(0)).toBe(0);
		expect(round15(7)).toBe(0);
		expect(round15(8)).toBe(15);
		expect(round15(22)).toBe(15);
		expect(round15(23)).toBe(30);
		expect(rounded({ in_at: '2026-12-07T09:07:00Z', out_at: '2026-12-07T12:08:00Z' })).toMatchObject({ minutes: 195 });
		expect(rounded({ in_at: '2026-12-07T09:08:00Z', out_at: '2026-12-07T12:07:00Z' })).toMatchObject({ minutes: 165 });
		const now = new Date('2026-12-08T12:00:00Z');
		expect(stateOf({ id: 1, in_at: '2026-12-07T09:00:00Z', out_at: null, edit_reason: '' }, now)).toBe('forgot');
		expect(stateOf({ id: 1, in_at: '2026-12-08T09:00:00Z', out_at: null, edit_reason: '' }, now)).toBe('open');
		expect(stateOf({ id: 1, in_at: '2026-12-07T06:00:00Z', out_at: '2026-12-07T19:00:00Z', edit_reason: '' }, now)).toBe('long');
		expect(stateOf({ id: 1, in_at: '2026-12-07T06:00:00Z', out_at: '2026-12-07T19:00:00Z', edit_reason: 'event night' }, now)).toBe('counted');
	});
});

describe('the plugins on a database', () => {
	let s: Store;
	beforeEach(async () => {
		s = await openStore(await freshWhere('staffing'));
		setPluginSource(() => PLUGINS);
		for (const [name, role] of [['Admin One', 'admin'], ['Worker A', 'staff'], ['Worker B', 'staff']] as const)
			await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.replace(' ', '.') + '@example.org'}, 'x', ${role}, ${new Date().toISOString()})`, s);
		for (const id of ['time-tracking', 'staffing', 'student-workers']) expect(await setEnabled(id, true, 1, s)).toBe(true);
	});
	const ctx = (id = 1, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: { days: 'mon-fri', defaultMax: 20, openFrom: '09:00', openUntil: '17:00', perPerson: 6, labPerPerson: 20, kinds: 'Work-study, Department-paid' }, staffId: id, staffRole: id === 1 ? 'admin' : 'staff', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(id, s), ...extra });
	const form = (v: Record<string, string | number>) => {
		const f = new FormData();
		for (const [k, x] of Object.entries(v)) f.set(k, String(x));
		return f;
	};

	it('availability, a max, a suggestion accepted and published; the max is shared with student workers', async () => {
		const cells = CELLS.filter((m) => m >= 540 && m < 780).map((minute) => ({ weekday: 1, minute }));
		expect((await saveAvailability(ctx(2), 2, cells, 240)).ok).toBe(true);
		await pluginDb(s).run(`INSERT INTO p_staffing_needs (place, weekday, start_min, end_min, people, created_at) VALUES ('counter', 1, 540, 780, 1, ?)`, new Date().toISOString());
		expect((await setMax(ctx(), 2, 180)).ok).toBe(true);
		const sug = await suggestion(ctx());
		expect(sug.shifts).toEqual([{ personId: 2, place: 'counter', weekday: 1, start: 540, end: 720 }]);
		expect(sug.gaps).toEqual([{ place: 'counter', weekday: 1, start: 720, end: 780, short: 1, reason: 'max' }]);
		expect((await acceptAll(ctx(), 'stale')).ok).toBe(false);
		expect((await acceptAll(ctx(), printOf(sug.shifts))).ok).toBe(true);
		// The same shift again is refused (overlap), checked under the lock.
		expect((await putShift(ctx(), sug.shifts[0], true)).ok).toBe(false);
		// Below what they're scheduled for is refused.
		expect((await setMax(ctx(), 2, 60)).ok).toBe(false);
		expect((await publish(ctx())).message).toMatch(/1 new shift/);
		// Student workers reads and writes the same number.
		await markWorker(ctx(), 2);
		const r = await saveDetails({ ...ctx(), form: form({ max: '5', kind: 'Work-study', student_id: 'A1234567' }) }, 2);
		expect(r.ok).toBe(true);
		expect((await all<{ max_minutes: number }>(sql`SELECT max_minutes FROM p_staffing_people WHERE staff_id = 2`, s))[0].max_minutes).toBe(300);
		// A worker can't change someone else's details, nor their own most hours (only administrators get that box).
		expect((await saveDetails({ ...ctx(3), form: form({ student_id: 'B7654321' }) }, 2)).ok).toBe(false);
	});

	it('remembers when the needs were set from busy times', async () => {
		expect(await needsSetFromBusyAt(ctx())).toBeNull();
		expect((await setNeedsFromBusy(ctx())).ok).toBe(true);
		expect(await needsSetFromBusyAt(ctx())).not.toBeNull();
	});

	it('the student ID number is never in the audit log', async () => {
		await markWorker(ctx(), 3);
		expect((await saveDetails({ ...ctx(3), form: form({ kind: 'Department-paid', student_id: 'Z9876543', position: 'Counter assistant', assignment_no: 'AS-77', start_on: '2026-09-01', end_on: '2027-06-01' }) }, 3)).ok).toBe(true);
		expect((await saveDetails({ ...ctx(), form: form({ kind: 'Department-paid', student_id: 'Z9876544', max: '10' }) }, 3)).ok).toBe(true);
		const rows = await all<{ action: string; data: string | null }>(sql`SELECT action, data FROM audit_log`, s);
		expect(rows.some((r) => r.action === 'student_worker_saved')).toBe(true);
		for (const r of rows) expect(`${r.data}`).not.toMatch(/Z98765|Counter assistant|AS-77/);
		// Nor in the table: it keeps the sealed form, and shows only the end of it.
		const kept = (await all<{ student_id: string }>(sql`SELECT student_id FROM p_student_workers_people WHERE staff_id = 3`, s))[0]?.student_id ?? '';
		expect(kept).toMatch(/^#k:[0-9a-f]{64}:6544$/);
		expect(kept).not.toContain('Z9876544');
		// Left empty, it keeps the one on file.
		expect((await saveDetails({ ...ctx(), form: form({ kind: 'Department-paid', student_id: '', max: '10' }) }, 3)).ok).toBe(true);
		expect((await all<{ student_id: string }>(sql`SELECT student_id FROM p_student_workers_people WHERE staff_id = 3`, s))[0].student_id).toBe(kept);
	});

	it('a week of shifts: rounded, flagged ones set apart', async () => {
		const db = pluginDb(s);
		for (const [a, b] of [['2026-12-07T09:07:00Z', '2026-12-07T12:08:00Z'], ['2026-12-08T08:00:00Z', '2026-12-08T21:00:00Z'], ['2026-12-09T09:00:00Z', null]] as const)
			await db.run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (3, ?, ?)`, a, b);
		const w = await weekFor({ db, now: new Date('2026-12-10T12:00:00Z') }, 3, new Date('2026-12-07T00:00:00Z'), new Date('2026-12-14T00:00:00Z'));
		expect(w.minutes).toBe(195);
		expect(w.flagged).toBe(2);
	});

	it('busy times read bookings that went ahead, counts only', async () => {
		const b = await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${new Date().toISOString()})`, s);
		const day = (d: number, h: number) => new Date(Date.UTC(2026, 10, d, h)).toISOString();
		for (const [p, r, st] of [[day(2, 10), day(3, 15), 'returned'], [day(9, 10), day(10, 15), 'returned'], [day(16, 10), day(17, 15), 'cancelled']] as const)
			await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${b.lastInsertRowid}, ${p}, ${r}, ${st}, ${new Date().toISOString()})`, s);
		const busy = (await busyFor(ctx(1, { now: new Date('2026-12-01T00:00:00Z') }))).get('counter')!;
		expect(busy.avg.get(cellKey(1, 600))).toBe(1); // two Mondays, one pick-up each; the cancelled one not counted
		expect(busy.avg.get(cellKey(2, 900))).toBe(1);
	});

	it('busy times count when gear changed hands: first item out, last item in; nothing for a booking nobody collected', async () => {
		const now = new Date().toISOString();
		const bw = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${now})`, s)).lastInsertRowid);
		const m = Number((await run(sql`INSERT INTO models (name, created_at) VALUES ('Camera', ${now})`, s)).lastInsertRowid);
		const items = [];
		for (const code of ['AAAAA1', 'AAAAA2']) items.push(Number((await run(sql`INSERT INTO items (model_id, code, created_at) VALUES (${m}, ${code}, ${now})`, s)).lastInsertRowid));
		const day = (d: number, h: number, min = 0) => new Date(Date.UTC(2026, 10, d, h, min)).toISOString();
		// Booked Monday 10:00 to Tuesday 15:00; the first item went out at 11:05, the second 11:40; back Wednesday 9:10 and 9:20.
		const bk = Number((await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${bw}, ${day(2, 10)}, ${day(3, 15)}, 'returned', ${now})`, s)).lastInsertRowid);
		const line = Number((await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${bk}, ${m}, 2)`, s)).lastInsertRowid);
		for (const [item, out, back] of [[items[0], day(2, 11, 5), day(4, 9, 10)], [items[1], day(2, 11, 40), day(4, 9, 20)]] as const)
			await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how) VALUES (${bk}, ${line}, ${item}, ${out}, ${back}, 'scan')`, s);
		// Nobody came for this one: still reserved, nothing handed over.
		await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${bw}, ${day(9, 13)}, ${day(10, 13)}, 'reserved', ${now})`, s);
		const busy = (await busyFor(ctx(1, { now: new Date('2026-12-01T00:00:00Z') }))).get('counter')!;
		expect(busy.avg.get(cellKey(1, 660))).toBe(1); // Monday 11:00, the first item out
		expect(busy.avg.get(cellKey(1, 600))).toBeUndefined(); // not the booked 10:00
		expect(busy.avg.get(cellKey(3, 540))).toBe(1); // Wednesday 9:00, the last item in
		expect(busy.avg.get(cellKey(2, 900))).toBeUndefined(); // not the booked Tuesday 15:00
		expect(busy.avg.get(cellKey(1, 780))).toBeUndefined(); // the uncollected booking counts for nothing
		// The rule itself: gear still out has no return yet; an old booking with no custody uses its booked times.
		expect(handoverTimes({ status: 'out', pickup_at: 'p', return_at: 'r', first_out: 'o', last_in: 'i', n: 2, open_n: 1 })).toEqual(['o']);
		expect(handoverTimes({ status: 'returned', pickup_at: 'p', return_at: 'r', first_out: null, last_in: null, n: 0, open_n: 0 })).toEqual(['p', 'r']);
		expect(handoverTimes({ status: 'reserved', pickup_at: 'p', return_at: 'r', first_out: null, last_in: null, n: 0, open_n: 0 })).toEqual([]);
	});
});
