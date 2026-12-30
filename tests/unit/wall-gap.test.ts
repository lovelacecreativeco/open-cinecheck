// A time inside the spring-forward gap moves forward, never back.
import { describe, expect, it } from 'vitest';
import { fromWall } from '../../src/lib/format';
import { wall } from '../../src/plugins/kit';

describe('a time the clocks skip', () => {
	const LA = 'America/Los_Angeles';
	it('2:30 on the night the clocks go forward is 3:30 daylight time, in the core and the plugins', () => {
		expect(fromWall(2026, 3, 8, 2, 30, LA).toISOString()).toBe('2026-03-08T10:30:00.000Z');
		expect(wall(2026, 3, 8, 2, 30, LA).toISOString()).toBe('2026-03-08T10:30:00.000Z');
	});
	it('ordinary times and the night the clocks go back are as before', () => {
		expect(fromWall(2026, 3, 8, 1, 30, LA).toISOString()).toBe('2026-03-08T09:30:00.000Z');
		expect(fromWall(2026, 3, 8, 3, 30, LA).toISOString()).toBe('2026-03-08T10:30:00.000Z');
		expect(wall(2026, 7, 1, 9, 0, LA).toISOString()).toBe('2026-07-01T16:00:00.000Z');
		expect(['2026-11-01T08:30:00.000Z', '2026-11-01T09:30:00.000Z']).toContain(fromWall(2026, 11, 1, 1, 30, LA).toISOString());
	});
});
