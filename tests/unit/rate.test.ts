// The in-memory rate limit (src/lib/server/rate.ts): over random hits on a few keys, no key is ever allowed more than
// `max` times inside one window, and a hit after the window ends is allowed again. Seeded.
import { describe, expect, it } from 'vitest';
import { allow } from '../../src/lib/server/rate';

function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

describe('rate limit', () => {
	it('never more than max in a window, per key; a new window starts fresh', () => {
		for (let seed = 1; seed <= 40; seed++) {
			const r = rng(seed);
			const max = 1 + Math.floor(r() * 5);
			const win = 1000;
			const keys = ['a', 'b', 'c'].map((k) => `rate-test-${seed}-${k}`);
			let now = 1_000_000 * seed;
			// The windows each key opened, with how many hits were allowed in it.
			const open = new Map<string, { until: number; ok: number }>();
			for (let i = 0; i < 300; i++) {
				now += Math.floor(r() * 120);
				const k = keys[Math.floor(r() * keys.length)];
				const ok = allow(k, max, win, now);
				const w = open.get(k);
				if (!w || w.until <= now) {
					expect(ok, `seed ${seed}: the first hit of a window is allowed`).toBe(true);
					open.set(k, { until: now + win, ok: 1 });
				} else if (ok) {
					w.ok++;
					expect(w.ok, `seed ${seed}: allowed past ${max} in one window`).toBeLessThanOrEqual(max);
				} else expect(w.ok, `seed ${seed}: refused before the limit`).toBe(max);
			}
		}
	});
});
