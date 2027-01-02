// The reports' arithmetic (opencinecheck.com/docs/plugins/dashboards): weeks and months across a year's end, shares that are never invented, what a
// change means, and how a number is written. Then the days a report counts and what it holds them against.
import { describe, expect, it } from 'vitest';
import { addDays, addMonths, buckets, changed, changeWords, dayCount, dayIn, isGood, series, spanDays, split, startOf, total, usualEvery, written, type DayRow } from '../../src/lib/figures';
import { daysOf } from '../../src/lib/server/figures';
import { toWall } from '../../src/lib/wall';

const row = (day: string, value: number, more: Partial<DayRow> = {}): DayRow => ({ day, value, ...more });

describe('days gathered', () => {
	it('counts over a leap day, a year’s end and the 31st', () => {
		expect([addDays('2028-02-28', 1), addDays('2026-12-31', 1), addDays('2027-01-01', -1)]).toEqual(['2028-02-29', '2027-01-01', '2026-12-31']);
		expect([addMonths('2027-01-31', 1), addMonths('2028-02-29', -12), addMonths('2026-01-15', -1), addMonths('2026-11-30', 3)]).toEqual(['2027-02-28', '2027-02-28', '2025-12-15', '2027-02-28']);
		expect([dayCount('2026-12-26', '2026-12-26'), dayCount('2026-03-01', '2026-03-31')]).toEqual([1, 31]);
	});
	it('starts a week on Monday, a quarter on its first month', () => {
		// December 26, 2026 is a Saturday, December 27 a Sunday, December 28 a Monday.
		expect(['2026-12-26', '2026-12-27', '2026-12-28'].map((d) => startOf(d, 'week'))).toEqual(['2026-12-21', '2026-12-21', '2026-12-28']);
		expect([startOf('2026-12-26', 'month'), startOf('2026-12-26', 'quarter'), startOf('2026-12-26', 'year'), startOf('2026-02-10', 'quarter')]).toEqual(['2026-12-01', '2026-10-01', '2026-01-01', '2026-01-01']);
	});
	it('names the stretches, cut where the dates begin and end', () => {
		const w = buckets('2026-12-26', '2027-01-06', 'week');
		expect(w.map((b) => [b.from, b.to])).toEqual([['2026-12-26', '2026-12-27'], ['2026-12-28', '2027-01-03'], ['2027-01-04', '2027-01-06']]);
		expect(w[0].say).toBe('Dec 26 to Dec 27');
		const m = buckets('2026-11-10', '2027-01-31', 'month');
		expect(m.map((b) => b.label)).toEqual(['Nov 26', 'Dec 26', 'Jan 27']);
		expect(m.map((b) => b.say)).toEqual(['Nov 10 to Nov 30', 'December 2026', 'January 2027']);
		expect(buckets('2026-01-01', '2026-12-31', 'quarter').map((b) => b.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
	});
	it('the stretches cover every day once', () => {
		for (const every of ['day', 'week', 'month', 'quarter', 'year'] as const) {
			const b = buckets('2026-08-17', '2027-04-03', every);
			expect(b[0].from).toBe('2026-08-17');
			expect(b.at(-1)!.to).toBe('2027-04-03');
			for (let i = 1; i < b.length; i++) expect(b[i].from).toBe(addDays(b[i - 1].to, 1));
		}
	});
	it('takes the days with a name', () => {
		expect(spanDays('7', '2026-12-26')).toEqual({ from: '2026-12-20', to: '2026-12-26' });
		expect(spanDays('last_month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
		expect(spanDays('last_quarter', '2026-02-05')).toEqual({ from: '2025-10-01', to: '2025-12-31' });
		expect(spanDays('this_year', '2026-02-05')).toEqual({ from: '2026-01-01', to: '2026-02-05' });
		expect([usualEvery('2026-12-01', '2026-12-31'), usualEvery('2026-12-01', '2027-01-01'), usualEvery('2026-01-01', '2026-12-31'), usualEvery('2020-01-01', '2026-12-31')]).toEqual(['day', 'week', 'month', 'quarter']);
	});
	it('writes a time as the day it was where the program is', () => {
		const la = dayIn('America/Los_Angeles'), kathmandu = dayIn('Asia/Kathmandu');
		expect([la('2026-12-26T07:59:59.000Z'), la('2026-12-26T08:00:00.000Z'), la('2026-12-26')]).toEqual(['2026-12-25', '2026-12-26', '2026-12-26']);
		// Kathmandu is 5 hours 45 minutes ahead.
		expect([kathmandu('2026-12-26T18:14:00Z'), kathmandu('2026-12-26T18:15:00Z')]).toEqual(['2026-12-26', '2026-12-27']);
	});
});

describe('numbers', () => {
	const late = { unit: 'percent' as const };
	it('a share of nothing is nothing, not 0%', () => {
		expect(total([], late)).toBe(null);
		expect(total([{ value: 1, of: 1 }, { value: 0, of: 1 }, { value: 0, of: 1 }, { value: 0, of: 1 }], late)).toBe(25);
		expect(total([{ value: 6, of: 1 }, { value: 3, of: 1 }], { average: true })).toBe(4.5);
		expect(total([], {})).toBe(0);
	});
	it('puts each row in its own stretch and leaves out what is on neither side', () => {
		const b = buckets('2026-12-01', '2026-12-14', 'week');
		expect(b).toHaveLength(3);
		expect(series([row('2026-12-01', 1), row('2026-12-06', 2), row('2026-12-07', 4), row('2026-12-14', 8), row('2026-11-30', 100), row('2026-12-15', 100)], b, {})).toEqual([3, 4, 8]);
		expect(series([], b, late)).toEqual([null, null, null]);
	});
	it('tells apart by name, the most first, with its share and what it was', () => {
		const p = split([row('d', 30, { in: { m: 1 } }), row('d', 50, { in: { m: 2 } }), row('d', 20, { in: { m: null } })], [row('d', 10, { in: { m: '1' } })], 'm', {});
		expect(p).toEqual([{ key: '2', value: 50, share: 0.5, was: 0 }, { key: '1', value: 30, share: 0.3, was: 10 }, { key: null, value: 20, share: 0.2, was: 0 }]);
		expect(split([row('d', 1, { of: 2, in: { m: 1 } })], null, 'm', late)).toEqual([{ key: '1', value: 50, share: null, was: null }]);
	});
	it('says how much it changed only when there was something before', () => {
		expect([changed(120, 100), changed(5, 0), changed(null, 5), changed(50, -100)]).toEqual([0.2, null, null, 1.5]);
		expect([isGood({ good: 'up' }, 0.2), isGood({ good: 'down' }, 0.2), isGood({}, 0.2), isGood({ good: 'up' }, 0)]).toEqual([true, false, null, null]);
		expect([changeWords(0.123), changeWords(-0.0456), changeWords(12)]).toEqual(['12%', '4.6%', 'over 10 times']);
	});
	it('writes each unit the same everywhere', () => {
		expect(written(123456, { unit: 'money' }, 'USD')).toBe('$1,234.56');
		expect(written(1500, { unit: 'money' }, 'JPY')).toBe(written(1500, { unit: 'money' }, 'JPY'));
		expect([written(12.345, { unit: 'percent' }, 'USD'), written(1, { unit: 'days' }, 'USD'), written(2.04, { unit: 'days' }, 'USD'), written(7.55, { unit: 'hours' }, 'USD'), written(1234, {}, 'USD'), written(null, {}, 'USD')]).toEqual(['12.3%', '1 day', '2 days', '7.6 h', '1,234', 'None']);
		expect(written(123456789, { unit: 'money' }, 'USD', true)).toBe('$1.2M');
	});
});

describe('the days a report counts', () => {
	const LA = 'America/Los_Angeles', now = new Date('2026-12-26T21:30:20Z'); // Saturday, 1:30 PM
	const wallOf = (d: Date) => toWall(d, LA);
	it('holds days that aren’t over against as many before, up to the same time', () => {
		const d = daysOf({ span: 'this_month' }, now, LA);
		expect([wallOf(d.now.from), d.now.to, wallOf(d.was!.from), wallOf(d.was!.to), d.about.was!.words]).toEqual(['2026-12-01T00:00', now, '2026-11-01T00:00', '2026-11-26T13:30', 'Nov 1 to Nov 26']);
		const week = daysOf({ span: '7' }, now, LA);
		expect([wallOf(week.now.from), wallOf(week.was!.from), wallOf(week.was!.to), week.about.was!.words]).toEqual(['2026-12-20T00:00', '2026-12-13T00:00', '2026-12-19T13:30', 'the 7 days before']);
	});
	it('holds a whole month against the whole one before, however long it was', () => {
		const d = daysOf({ span: 'last_month' }, now, LA);
		expect([wallOf(d.now.from), wallOf(d.now.to), wallOf(d.was!.from), wallOf(d.was!.to)]).toEqual(['2026-11-01T00:00', '2026-12-01T00:00', '2026-10-01T00:00', '2026-11-01T00:00']);
		// The 31st of a month held against a shorter one never runs into the month itself.
		const m = daysOf({ span: 'this_month' }, new Date('2026-03-31T18:00:00Z'), LA);
		expect([wallOf(m.was!.from).slice(0, 10), m.about.was!.to]).toEqual(['2026-02-01', '2026-02-28']);
	});
	it('holds them against last year, a named term, or nothing', () => {
		expect(daysOf({ span: 'this_month', was: 'year' }, now, LA).about.was).toMatchObject({ from: '2025-12-01', to: '2025-12-26' });
		expect(daysOf({ span: '30', was: 'none' }, now, LA).was).toBe(null);
		const term = daysOf({ from: '2026-08-24', to: '2026-12-31', wasDays: { from: '2026-01-20', to: '2026-05-15', name: 'Spring 2026' } }, now, LA);
		expect(term.about.was!.words).toBe('Spring 2026');
		expect(daysOf({ from: '2026-12-20', to: '2026-12-31', wasDays: { from: '2026-01-20', to: '2026-05-15', name: 'Spring 2026' } }, now, LA).about.was).toMatchObject({ to: '2026-01-26', words: 'the first 7 days of Spring 2026' });
	});
	it('makes nothing of days that can’t be read, and none of days still ahead', () => {
		for (const bad of [{ from: '2026-02-31', to: '2026-03-02' }, { from: '2026-12-26', to: '2026-12-01' }, { span: 'constructor' }, { from: '1900-01-01', to: '2026-12-01' }]) expect(daysOf(bad, now, LA).about.words).toBe('last 30 days');
		const ahead = daysOf({ from: '2027-02-01', to: '2027-02-10' }, now, LA);
		expect([ahead.was, ahead.about.stretches, +ahead.now.from - +ahead.now.to]).toEqual([null, [], 0]);
	});
	it('counts a day of 23 hours whole', () => {
		// The clocks go forward on March 8, 2026.
		const d = daysOf({ from: '2026-03-08', to: '2026-03-08', was: 'none' }, now, LA);
		expect((+d.now.to - +d.now.from) / 36e5).toBe(23);
	});
	it('never draws more than 400 marks', () => {
		expect(daysOf({ from: '2020-01-01', to: '2026-12-01', every: 'day' }, now, LA).about).toMatchObject({ every: 'week' });
		expect(daysOf({ from: '2020-01-01', to: '2026-12-01', every: 'day' }, now, LA).about.stretches.length).toBeLessThan(400);
	});
});
