// Charts load one after another (src/lib/in-turn.ts): never two at once, in order, and one that fails or is no longer
// wanted never holds up or stops the rest.
import { expect, it } from 'vitest';
import { line } from '../../src/lib/in-turn';

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

it('runs one at a time, in order, past a failure', async () => {
	const go = line();
	const said: string[] = [];
	let now = 0, most = 0;
	const job = (name: string, ms: number, fail = false) => go(async () => {
		most = Math.max(most, ++now);
		said.push(name);
		await wait(ms);
		now--;
		if (fail) throw new Error(name);
		return name;
	});
	const all = await Promise.allSettled([job('a', 12), job('b', 1, true), job('c', 6), job('d', 0)]);
	expect(all.map((x) => x.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
	expect(said).toEqual(['a', 'b', 'c', 'd']);
	expect(most).toBe(1);
	expect(await job('e', 0)).toBe('e');
});

it('a job no longer wanted is never started, and the next one still is', async () => {
	const go = line();
	const stop = new AbortController();
	let ran = false;
	const first = go(() => wait(5));
	const gone = go(async () => { ran = true; }, stop.signal);
	const next = go(async () => 'next');
	stop.abort();
	await first;
	await expect(gone).rejects.toThrow();
	expect(await next).toBe('next');
	expect(ran).toBe(false);
});
