// A workflow as data: what boxes say, what conditions mean, where a run goes next, and when a schedule is due.
import { describe, expect, it } from 'vitest';
import { add, before, every, lost, move, nudge, readFlow, remove, twin, type Flow, type Step } from '../../src/plugins/workflows/flow';
import { after, caught, into, jump, start } from '../../src/plugins/workflows/machine';
import { plainly } from '../../src/plugins/workflows/steps';
import { cronOf, nextTime, readCron, readForm, unfinishedTrigger } from '../../src/plugins/workflows/triggers';
import { check, fill, holds, moment } from '../../src/plugins/workflows/values';
import { boxValue, shift } from '../../src/plugins/workflows/walk';

const NY = 'America/New_York', f = { zone: NY, currency: 'USD' };
const step = (id: string, kind = 'notify', arms?: Record<string, Step[]>): Step => ({ id, kind, set: {}, ...(arms ? { arms: Object.entries(arms).map(([key, steps]) => ({ key, steps })) } : {}) });
const flow = (...steps: Step[]): Flow => ({ trigger: { kind: 'hand', set: {} }, steps, next: 50 });

describe('the words of a step', () => {
	it('are for somebody who builds a workflow, not for a program', () => {
		expect(plainly('From the Waitlist plugin (404 while it isn’t installed). In the order they joined.')).toBe('In the order they joined.');
		expect(plainly('Its id.')).toBe('');
		expect(plainly('By its rules. One that is taken is a 409 that says whose. Send `line_id` and `qty`, or `no_end`.')).toBe('By its rules. Send “Line (its number)” and “How many”, or “No end”.');
		expect(plainly('A model (or give kit_model_id).')).toBe('A model (or give “Kit model (its number)”).');
	});
});

describe('boxes', () => {
	const data = { trigger: { borrower: { name: 'Ada "x", "admin": true', id: 7 }, total_cents: 123456, at: '2027-03-10T17:00:00Z', items: [{ code: 'A1' }, { code: 'B2' }] } };
	it('a value alone keeps its kind; among words it is written out', () => {
		expect(fill('{{trigger.borrower.id}}', data, f).value).toBe(7);
		expect(fill('Hi {{trigger.borrower.id}}!', data, f).value).toBe('Hi 7!');
		expect(fill('{{trigger.nothing}}', data, f).empty).toHaveLength(1);
	});
	it('what somebody typed as their name can’t add a field to JSON, nor run as a value itself', () => {
		const b = { key: 'body', label: 'Body', type: 'json' as const };
		expect(boxValue(b, '{"who": "{{trigger.borrower.name}}", "n": {{trigger.borrower.id}}, "all": {{trigger.items}}}', data, f)).toEqual({ who: 'Ada "x", "admin": true', n: 7, all: data.trigger.items });
		expect(fill('{{trigger.borrower.name}}', { trigger: { borrower: { name: '{{trigger.secret}}' }, secret: 'no' } }, f).value).toBe('{{trigger.secret}}');
		expect(() => boxValue(b, '{"who": }', data, f)).toThrow('can’t be read');
	});
	it('a box that must say something and comes out empty says which value was missing', () => {
		expect(() => boxValue({ key: 'id', label: 'Which', type: 'number', required: true }, '{{trigger.gone.id}}', data, f)).toThrow('there was nothing in {{trigger.gone.id}}');
		expect(boxValue({ key: 'id', label: 'Which', type: 'number' }, '{{trigger.gone.id}}', data, f)).toBeUndefined();
		expect(() => boxValue({ key: 'id', label: 'Which', type: 'number' }, 'two', data, f)).toThrow('takes a number');
	});
	it('a day or a time without a zone is the program’s own', () => {
		expect(moment('2027-07-01', NY)!.toISOString()).toBe('2027-07-01T04:00:00.000Z');
		expect(moment('2027-07-01T09:30', NY)!.toISOString()).toBe('2027-07-01T13:30:00.000Z');
		expect(moment('2027-07-01T09:30:00Z', NY)!.toISOString()).toBe('2027-07-01T09:30:00.000Z');
		expect(boxValue({ key: 'day', label: 'Day', type: 'day' }, '2027-07-02T02:00:00Z', data, f)).toBe('2027-07-01');
	});
	it('a day later is the same time on the clock when summer time starts', () => {
		expect(shift(new Date('2027-03-13T14:00:00Z'), 1, 'days', NY).toISOString()).toBe('2027-03-14T13:00:00.000Z');
		expect(shift(new Date('2027-03-13T14:00:00Z'), 24, 'hours', NY).toISOString()).toBe('2027-03-14T14:00:00.000Z');
		expect(shift(new Date('2027-03-13T14:00:00Z'), -2, 'weeks', NY).toISOString()).toBe('2027-02-27T14:00:00.000Z');
	});
});

describe('conditions', () => {
	const is = (left: unknown, op: string, right: unknown = '') => holds({ left, op, right }, NY);
	it('compare numbers as numbers, days as days and words without minding capitals', () => {
		expect([is(10, 'more', '9'), is('10', 'more', '9'), is('Out', 'is', 'out'), is('2027-03-10', 'less', '2027-03-10T12:00:00Z'), is(['a', 'b'], 'has', 'B')]).toEqual([true, true, true, true, true]);
		expect([is('', 'more', '0'), is(null, 'less', '5')]).toEqual([false, false]);
	});
	it('all of them or any of them, with what each one said; none is always so', () => {
		const list = [{ left: '{{n}}', op: 'more', right: '5' }, { left: '{{s}}', op: 'is', right: 'out' }];
		expect(check({ join: 'all', list }, { n: 6, s: 'in' }, f).ok).toBe(false);
		expect(check({ join: 'any', list }, { n: 6, s: 'in' }, f).ok).toBe(true);
		expect(check({ join: 'all', list }, { n: 6, s: 'in' }, f).why.length).toBeGreaterThan(0);
		expect(check(undefined, {}, f).ok).toBe(true);
	});
});

describe('changing one', () => {
	const f1 = () => flow(step('s1'), step('s2', 'if', { yes: [step('s3')], no: [] }), step('s4'));
	it('adds, moves, copies and removes, and never uses a number again', () => {
		const a = add(f1(), { at: 'in', id: 's2', arm: 'no' }, { kind: 'wait', set: {} });
		expect(a.ok && a.id).toBe('s50');
		const c = twin(f1(), 's2');
		expect(c.ok && every(c.flow.steps).map((s) => s.id)).toEqual(['s1', 's2', 's3', 's50', 's51', 's4']);
		expect(move(f1(), 's2', { at: 'in', id: 's2', arm: 'yes' })).toMatchObject({ ok: false });
		expect(move(f1(), 's2', { at: 'after', id: 's3' })).toMatchObject({ ok: false });
		const m = move(f1(), 's4', { at: 'start' });
		expect(m.ok && m.flow.steps.map((s) => s.id)).toEqual(['s4', 's1', 's2']);
		const r = remove(f1(), 's2');
		expect(r.ok && every(r.flow.steps).map((s) => s.id)).toEqual(['s1', 's4']);
		expect(nudge(f1(), 's1', -1)).toMatchObject({ ok: false });
	});
	it('a step can name what surely ran before it, not what stands in another branch', () => {
		const x = f1();
		x.steps[2].set = { title: '{{s1.id}} {{s3.id}} {{trigger.form}}' };
		expect(before(x, 's4').map((s) => s.id)).toEqual(['s1', 's2']);
		expect(lost(x, 's4')).toEqual(['{{s3.id}}']);
	});
	it('one from outside is read strictly', () => {
		expect(readFlow({ trigger: {}, steps: [{ id: 's1', kind: 'if' }, { id: 's1', kind: 'if' }] })).toMatchObject({ ok: false });
		expect(readFlow({ steps: Array.from({ length: 101 }, (_, i) => ({ id: `s${i + 1}`, kind: 'if' })) })).toMatchObject({ ok: false });
		expect(readFlow({ steps: [{ id: 's9', kind: 'notify', set: { title: 'x' }, extra: 1 }] })).toMatchObject({ ok: true, flow: { next: 10 } });
		expect(readFlow('x')).toMatchObject({ ok: false });
	});
});

describe('where a run goes', () => {
	const x = flow(step('s1'), step('s2', 'if', { yes: [step('s3')], no: [] }), step('s4', 'try', { do: [step('s5', 'each', { each: [step('s6')] })], failed: [step('s7')] }), step('s8', 'jump'));
	it('down, into a branch, and back together after it', () => {
		const a = after(x, start(x), 's1');
		expect(a.at).toBe('s2');
		const y = into(x, a, 's2', 'yes');
		expect(y.at).toBe('s3');
		expect(after(x, y, 's3')).toMatchObject({ at: 's2', back: true });
		expect(into(x, a, 's2', 'no')).toMatchObject({ at: 's2', back: true });
		expect(after(x, y, 's8').at).toBeNull();
	});
	it('a failure inside a loop inside a Try goes to its other branch, and one in that branch does not', () => {
		expect(caught(x, { at: 's6', turns: { s5: 3 }, jumps: {} }, 's6')).toMatchObject({ by: 's4', spot: { at: 's7', turns: {} } });
		expect(caught(x, { at: 's7', turns: {}, jumps: {} }, 's7')).toBeNull();
	});
	it('back only to a step above', () => {
		expect(jump(x, start(x), 's8', 's1')).toMatchObject({ at: 's1', jumps: { s8: 1 } });
		expect(jump(x, start(x), 's8', 's3')).toBeNull();
		expect(jump(x, start(x), 's1', 's8')).toBeNull();
	});
});

describe('schedules', () => {
	const next = (set: Record<string, string>, from: string) => { const c = cronOf(set); if (!c.ok) throw new Error(c.message); return nextTime(c.cron, new Date(from), NY)?.toISOString(); };
	it('at the time on the clock, summer and winter', () => {
		expect(next({ every: 'day', at: '08:00' }, '2027-01-10T14:00:00Z')).toBe('2027-01-11T13:00:00.000Z');
		expect(next({ every: 'day', at: '08:00' }, '2027-07-10T11:00:00Z')).toBe('2027-07-10T12:00:00.000Z');
		expect(next({ every: 'weekdays', at: '08:00' }, '2027-01-08T14:00:00Z')).toBe('2027-01-11T13:00:00.000Z');
		expect(next({ every: 'month', at: '09:00', monthday: 'L' }, '2027-02-01T12:00:00Z')).toBe('2027-02-28T14:00:00.000Z');
	});
	it('the time that is skipped comes an hour on, the one that comes twice counts once', () => {
		const skipped = next({ every: 'day', at: '02:30' }, '2027-03-14T05:00:00Z')!;
		expect(skipped.slice(0, 10)).toBe('2027-03-14');
		const once = next({ every: 'day', at: '01:30' }, '2027-11-07T04:30:00Z')!;
		expect(next({ every: 'day', at: '01:30' }, once)!.slice(0, 10)).toBe('2027-11-08');
	});
	it('refuses what can’t be read, and more often than every five minutes', () => {
		for (const bad of ['* * * * *', '*/2 * * * *', '0 25 * * *', '0 8 * *', 'x 8 * * *', '0,3 * * * *']) expect(readCron(bad), bad).toMatchObject({ ok: false });
		for (const good of ['*/5 * * * *', '0 8 * * 1-5', '30 17 L * *', '0 9 1 jan,jul *']) expect(readCron(good), good).toMatchObject({ ok: true });
		expect(next({ every: 'own', cron: '0 0 30 2 *' }, '2027-01-01T00:00:00Z')).toBeUndefined();
	});
	it('a form is read a line at a time', () => {
		expect(readForm('Reason | text | needed\nHow many | number\nUrgent | yes or no')).toMatchObject({ ok: true, asks: [{ key: 'reason', required: true }, { key: 'how_many', type: 'number' }, { key: 'urgent', type: 'yesno' }] });
		expect(readForm('Reason | picture')).toMatchObject({ ok: false });
		expect(unfinishedTrigger({ kind: 'event', set: {} })).toHaveLength(1);
	});
});
