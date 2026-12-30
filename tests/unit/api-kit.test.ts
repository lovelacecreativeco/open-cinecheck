// How the API reads a request (src/lib/api-kit.ts): each mistake is a 400 that names the field, and nothing else is.
import { describe, expect, it } from 'vitest';
import { answered, fields, intField, intParam, isoTime, MAX_ID, ok, oneOf, PAGE, page, paged, textField, timeParam } from '../../src/lib/api-kit';

const q = (s: string) => new URLSearchParams(s);
/** The field a mistake is said to be in, or what came back when there is none. */
const wrong = async (work: () => unknown) => {
	const r = await answered(() => ok(work()));
	return r.status === 200 ? { fine: r.json } : (r.json as { error: { code: string; field: string } }).error.code === 'bad_request' && r.status === 400 ? (r.json as { error: { field: string } }).error.field : 'not a 400';
};

describe('reading a request', () => {
	it('numbers and words in the address', async () => {
		expect(intParam(q(''), 'n')).toBeNull();
		expect(intParam(q('n='), 'n')).toBeNull();
		expect(intParam(q(`n=${MAX_ID}`), 'n')).toBe(MAX_ID);
		for (const bad of ['0', '-1', '1.5', 'x', '1e3', String(MAX_ID + 1), '99999999999']) expect(await wrong(() => intParam(q(`n=${bad}`), 'n')), bad).toBe('n');
		expect(oneOf(q('k=a'), 'k', ['a', 'b'])).toBe('a');
		expect(await wrong(() => oneOf(q('k=c'), 'k', ['a', 'b']))).toBe('k');
	});
	it('times need a date, a time and a zone', async () => {
		expect(isoTime('2026-12-10T09:00:00-08:00', 't').toISOString()).toBe('2026-12-10T17:00:00.000Z');
		expect(timeParam(q('t='), 't')).toBeNull();
		for (const bad of ['2026-12-10', '2026-12-10T09:00', '2026-13-10T09:00:00Z', 'tomorrow', 5]) expect(await wrong(() => isoTime(bad, 't')), String(bad)).toBe('t');
	});
	it('a body is one object with only the fields its address takes', async () => {
		expect(fields('{"a":1}', ['a', 'b'])).toEqual({ a: 1 });
		for (const bad of ['', '[]', 'null', '"a"', '{', '{}']) expect(await wrong(() => fields(bad, ['a'])), bad).toBe('body');
		expect(await wrong(() => fields('{"a":1,"c":2}', ['a']))).toBe('c');
		expect(textField({ a: ' hi ' }, 'a', 2)).toBe('hi');
		expect(textField({}, 'a', 2)).toBeUndefined();
		for (const [v, must] of [[{ a: 'hey' }, false], [{ a: 5 }, false], [{ a: ' ' }, true], [{}, true]] as const) expect(await wrong(() => textField(v, 'a', 2, must)), JSON.stringify(v)).toBe('a');
		expect(intField({ n: null }, 'n', 1, 5, 'none')).toBe('none');
		expect(intField({ n: 5 }, 'n', 1, 5, null)).toBe(5);
		for (const n of [0, 6, 1.5, '3']) expect(await wrong(() => intField({ n }, 'n', 1, 5, null)), String(n)).toBe('n');
	});
	it('a list says where its next page starts, and what it takes is what is read', async () => {
		expect(page(q(''))).toEqual({ limit: 50, after: 0, since: null });
		expect(page(q('limit=200&after=7&updated_since=2026-12-10T09:00:00Z'))).toEqual({ limit: 200, after: 7, since: '2026-12-10T09:00:00.000Z' });
		expect(await wrong(() => page(q('limit=201')))).toBe('limit');
		expect(PAGE.map((p) => [p.name, p.type])).toEqual([['limit', 'integer'], ['after', 'integer'], ['updated_since', 'string']]);
		const rows = [{ id: 3 }, { id: 5 }, { id: 9 }];
		expect(paged(rows, 2)).toEqual({ data: [{ id: 3 }, { id: 5 }], next_after: 5 });
		expect(paged(rows, 3)).toEqual({ data: rows, next_after: null });
	});
	it('a fault that isn’t the request’s is not called one', async () => {
		await expect(answered(() => { throw new Error('broken'); })).rejects.toThrow('broken');
	});
});
