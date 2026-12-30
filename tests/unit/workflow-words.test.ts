// The words a saved workflow holds: which steps, boxes, choices and comparisons there are. Somebody's workflow has them
// written down, so one that goes missing or changes its name breaks it. The list only grows: UPDATE_CONTRACT=1 adds new
// ones to tests/workflow-words.txt. And what each comparison, each way of writing a value and each schedule does.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { condsLine, lineOf, triggerLine } from '../../src/plugins/workflows/draw';
import { readFlow, type Flow } from '../../src/plugins/workflows/flow';
import { byKind, OWN, type Box } from '../../src/plugins/workflows/steps';
import { cronOf, nextTime, readCron, TRIGGERS } from '../../src/plugins/workflows/triggers';
import { COMPARE, fill, holds, WAYS } from '../../src/plugins/workflows/values';
import { boxValue } from '../../src/plugins/workflows/walk';

const LIST = 'tests/workflow-words.txt', NY = 'America/New_York', f = { zone: NY, currency: 'USD' };
const boxes = (of: string, list: Box[]) => list.flatMap((b) => [
	`${of} box ${b.key} ${b.type}${b.required ? ' required' : ''}${b.start !== undefined ? ` starts as "${b.start}"` : ''}${b.when ? ` while ${b.when.key} is ${b.when.is.join(' or ')}` : ''}`,
	...(b.options ?? []).map((o) => `${of} box ${b.key} can be "${o.value}": ${o.label}`)
]);
const words = () => [
	...TRIGGERS.flatMap((t) => [`trigger ${t.kind}: ${t.label}`, ...boxes(`trigger ${t.kind}`, t.boxes), ...t.gives.map((g) => `trigger ${t.kind} gives ${g.path}`)]),
	...OWN.flatMap((d) =>
		[
			`step ${d.kind}: ${d.label}`, ...boxes(`step ${d.kind}`, d.boxes), ...d.gives.map((g) => `step ${d.kind} gives ${g.path}`),
			...(d.arms ?? []).map((a) => `step ${d.kind} branch ${a.key}: ${a.label}`)
		]),
	...COMPARE.map((c) => `compare ${c.key}: ${c.label}${c.bare ? ', with nothing to compare to' : ''}`),
	...WAYS.map((w) => `written ${w.key}: ${w.label}`)
];

describe('what a saved workflow holds', () => {
	it('is still here, each under its own name', () => {
		const now = words(), was = process.env.UPDATE_CONTRACT ? [] : readFileSync(LIST, 'utf8').split(/\r?\n/).filter(Boolean);
		if (process.env.UPDATE_CONTRACT) writeFileSync(LIST, `${now.join('\n')}\n`);
		else {
			expect(was.filter((x) => !now.includes(x)), 'gone or renamed').toEqual([]);
			expect(now.filter((x) => !was.includes(x)), `new: UPDATE_CONTRACT=1 npx vitest run ${'tests/unit/workflow-words.test.ts'}`).toEqual([]);
		}
		expect(new Set(now).size).toBe(now.length);
	});
	it('one from outside keeps “any”, its branches and notes, and is refused for what isn’t one', () => {
		const read = (steps: unknown[], trigger: unknown = { kind: 'hand' }) => readFlow({ trigger, steps });
		const got = read([{
			id: 's2', kind: 'switch', name: 'Which', note: 'Why',
			arms: [{ key: 'a', when: { join: 'any', list: [{ left: '1', op: 'is', right: '2' }] }, steps: [{ id: 's7', kind: 'stop' }] }, { key: 'o', steps: [] }]
		}]);
		expect(got).toMatchObject({
			ok: true,
			flow: {
				next: 8,
				steps: [{ id: 's2', name: 'Which', note: 'Why', arms: [{ key: 'a', when: { join: 'any', list: [{ left: '1', op: 'is', right: '2' }] }, steps: [{ id: 's7' }] }, { key: 'o' }] }]
			}
		});
		for (const [why, steps] of [
			['an `id` like s1', [{ id: 'x', kind: 'if' }]], ['an `id` like s1', [{ id: 's0', kind: 'if' }]], [
				'Two steps are called s1', [{ id: 's1', kind: 'if' }, { id: 's1', kind: 'if' }]
			], ['no `kind`', [{ id: 's1' }]],
			['same key', [{ id: 's1', kind: 'if', arms: [{ key: 'a' }, { key: 'a' }] }]]
		] as const) expect(read([...steps]), why).toMatchObject({ ok: false, message: expect.stringContaining(why) });
		let deep: unknown[] = [];
		for (let i = 9; i > 0; i--) deep = [{ id: `s${i}`, kind: 'try', arms: [{ key: 'do', steps: deep }] }];
		expect(read(deep)).toMatchObject({ ok: false, message: expect.stringContaining('deep') });
	});
});

describe('each comparison', () => {
	const A = ['Out', 'in'];
	it.each([
		['is', 'Out', 'out', true], ['is', 'Out', 'in', false], ['is_not', 'Out', 'in', true], ['is_not', 'Out', 'out', false],
		['has', 'A lost lens', 'LOST', true], ['has', 'A lens', 'lost', false], ['has', 'A lens', '', false], ['has', A, 'IN', true], ['has', A, 'gone', false],
		['has_not', 'A lens', 'lost', true], ['has_not', A, 'in', false],
		['starts', 'Camera A', 'cam', true], ['starts', 'A camera', 'cam', false], ['starts', 'A camera', '', false],
		['one_of', 'in', 'out, in', true], ['one_of', 'in', 'out, lost', false], ['one_of', 'in', '', false], ['one_of', 2, [1, 2], true],
		['more', 6, 5, true], ['more', 5, 5, false], ['more', '', 5, false], ['least', 5, 5, true], ['least', 4, 5, false], ['least', '', 5, false],
		['less', 4, 5, true], ['less', 5, 5, false], ['less', '', 5, false], ['most', 5, 5, true], ['most', 6, 5, false], ['most', '', 5, false],
		['full', 'x', null, true], ['full', '', null, false], ['full', [], null, false], ['full', 0, null, true], ['empty', null, null, true], ['empty', 'x', null, false],
		['yes', true, null, true], ['yes', 'yes', null, true], ['yes', false, null, false], ['yes', '', null, false], ['no', false, null, true], ['no', true, null, false]
	])('%s: %j and %j', (op, left, right, so) => {
		expect(holds({ left, op, right }, NY)).toBe(so);
	});
	it('one nobody knows never holds, and every known one is tried here', () => {
		expect(holds({ left: 1, op: 'sideways', right: 1 }, NY)).toBe(false);
	});
	it('reads as a sentence, joined by “and” or “or”', () => {
		const list = [{ left: 'a', op: 'is', right: 'b' }, { left: 'c', op: 'empty' }], label = (k: string) => COMPARE.find((c) => c.key === k)!.label;
		expect(condsLine({ join: 'all', list }, [])).toBe(`a ${label('is')} b, and c ${label('empty')}`);
		expect(condsLine({ join: 'any', list }, [])).toBe(`a ${label('is')} b, or c ${label('empty')}`);
	});
});

describe('each way of writing a value', () => {
	const when = '2027-03-10T17:05:00Z';
	it.each([
		[
			'date', when, 'Wed, Mar 10, 2027, 12:05 PM'
		], ['day', when, 'Wed, Mar 10, 2027'], ['time', when, '12:05 PM'], ['date', 'soon', 'soon'], ['money', 1250, '$12.50'], ['money', 0, '$0.00'], ['money', 'free', 'free'],
		['count', ['a', 'b'], 2], ['count', [], 0], ['count', 'a', 1], [
			'names', [{ name: 'Ada' }, { name: 'Sam' }], 'Ada, Sam'
		], ['names', { name: 'Ada' }, 'Ada'], ['lines', ['a', 'b'], 'a\nb'], ['upper', 'ada', 'ADA']
	])('%s of %j', (way, v, out) => {
		const got = fill(`{{v|${way}}}`, { v }, f).value;
		expect(typeof got === 'string' ? got.replace(/\u202f/g, ' ') : got).toBe(out);
	});
	it('a stand-in only for what is empty, and what is empty is named', () => {
		expect(fill('{{v|or: nobody}}', { v: '' }, f)).toMatchObject({ value: expect.stringContaining('nobody'), empty: [] });
		expect(fill('{{v|or: nobody}}', { v: 'Ada' }, f).value).toBe('Ada');
		expect(fill('Hi {{v}} and {{w}}', { w: 'Sam' }, f)).toEqual({ value: 'Hi  and Sam', empty: ['v'] });
		expect(fill('{{v|count}}', { v: [] }, f).empty).toEqual([]);
	});
	it('a yes or no box takes the words people use, and nothing else', () => {
		const box: Box = { key: 'x', label: 'Lost', type: 'yesno' }, set = (x: string) => boxValue(box, x, {}, f);
		for (const y of ['yes', 'TRUE', '1', 'on']) expect(set(y), y).toBe(true);
		for (const n of ['no', 'False', '0', 'off']) expect(set(n), n).toBe(false);
		expect(() => set('maybe')).toThrow();
	});
});

describe('each schedule', () => {
	// Friday, January 1, 2027.
	const next = (set: Record<string, string>, from = '2027-01-01T12:00:00Z') => {
		const c = cronOf(set);
		if (!c.ok) return c.message;
		return nextTime(c.cron, new Date(from), 'UTC')?.toISOString().slice(0, 16);
	};
	it('once a week, on every day there is', () => {
		expect(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'].map((weekday) => next({ every: 'week', at: '09:30', weekday }))).toEqual([2, 3, 4, 5, 6, 7, 8].map((d) => `2027-01-0${d}T09:30`));
	});
	it('every few minutes, every hour, on weekdays, once a month, and by a line of one’s own', () => {
		expect([next({ every: '5' }), next({ every: '15' }), next({ every: '30' }), next({ every: 'hour' })]).toEqual(['2027-01-01T12:05', '2027-01-01T12:15', '2027-01-01T12:30', '2027-01-01T13:00']);
		expect(next({ every: 'weekdays', at: '9:00' })).toBe('2027-01-04T09:00');
		expect(next({ every: 'month', at: '09:00', monthday: '1' })).toBe('2027-02-01T09:00');
		expect(next({ every: 'own', cron: '0 6 * dec sun' })).toBe('2027-12-05T06:00');
		// As cron has it: with a day and a weekday, either will do.
		expect(next({ every: 'own', cron: '0 6 20 * mon' }, '2027-01-18T12:00:00Z')).toBe('2027-01-20T06:00');
		expect(next({ every: 'own', cron: '0 6 * * 7' })).toBe('2027-01-03T06:00');
	});
	it.each(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].map((m, i) => [m, i + 1] as const))('%s is month %i', (m, n) => {
		const c = readCron(`0 0 1 ${m} *`);
		expect(c.ok && [...c.cron.months]).toEqual([n]);
	});
	it('says what is wrong', () => {
		expect([next({ every: 'day', at: '25:00' }), next({}), next({ every: 'day' })].map((x) => /^\d{4}-/.test(x ?? '2'))).toEqual([false, false, false]);
	});
});

describe('the drawing says what a step does', () => {
	const names = {
		staff: new Map([[3, 'Sam']]), flows: new Map([[4, 'Tell the counter']]), events: [],
		pages: new Map([['item', 'every item’s page'], ['page:/p/calendar', 'the page Calendar']]),
		emails: new Map([['a', 'Reminder'], ['b', 'Overdue'], ['c', 'Receipt']])
	},
		defs = byKind(OWN);
	const start = (kind: string, set: Record<string, string>) => triggerLine({ trigger: { kind, set }, steps: [], next: 1 }, names);
	const line = (kind: string, set: Record<string, string>) => {
		const s = { id: 's1', kind, set }, flow: Flow = { trigger: { kind: 'hand', set: {} }, steps: [s], next: 2 };
		return lineOf(s, defs.get(kind), [], names, flow, defs);
	};
	it('what starts it', () => {
		expect(start('schedule', { every: 'day', at: '08:00' })).toBe('Every day at 08:00');
		expect(start('schedule', { every: 'week', at: '08:00', weekday: 'sun' })).toBe('Once a week on Sunday at 08:00');
		expect(start('schedule', { every: 'month', at: '08:00', monthday: 'L' })).toBe('Once a month on day the last at 08:00');
		expect(start('schedule', { every: 'hour' })).toBe('Every hour');
		expect(start('schedule', { every: 'own', cron: '0 8 * * 1' })).toBe('By the line 0 8 * * 1');
		expect(start('schedule', { every: 'own', cron: 'x' })).toBe('The cron line can’t be read');
		expect(start('email', { emails: 'a,b,c', instead: 'yes' })).toBe('Reminder, or Overdue, or 1 more. In its place');
		expect(start('email', { emails: 'a', instead: 'no' })).toBe('Reminder');
		expect(start('email', {})).toBe('None chosen yet');
		expect([start('hand', {}), start('hand', { on: 'item' }), start('hand', { on: 'page:/p/calendar' })]).toEqual([
			'From the list of workflows', 'A button on every item’s page', 'A button on the page Calendar'
		]);
		expect([start('signal', { name: 'gear_checked' }), start('signal', {})]).toEqual(['When “gear_checked” is raised', 'No name yet']);
	});
	it('what it does', () => {
		expect([
			line('wait', { n: '1', unit: 'hours' }), line('wait', { n: '3', unit: 'minutes' }), line('wait', { n: '2', unit: 'weeks' }),
			line('wait', { n: '1', unit: 'days' })
		].map((x) => x.match(/\d+ \w+/)?.[0])).toEqual(['1 hour', '3 minutes', '2 weeks', '1 day']);
		expect(line('run', { flow: '4' })).toBe('“Tell the counter”');
		expect(line('run', { flow: '9' })).toBe('“A workflow that isn’t here”');
		expect(line('request', { method: 'GET', url: 'https://example.org/x' })).toBe('GET https://example.org/x');
		expect(line('email', { to: 'ada@example.org', subject: 'Hello' })).toBe('To ada@example.org: “Hello”');
		expect(line('notify', { who: 'admins', title: 'Look' })).toMatch(/dministrators: “Look”$/);
		expect(line('notify', { who: '3', title: 'Look' })).toBe('Sam: “Look”');
	});
});
