// Finding someone by a typed student ID is limited per staff account: ten misses in a minute, then a short pause until
// that minute is up. Another account is not held back, and a worker scanning a queue of new students waits a minute
// at most, not an hour.
import { describe, expect, it } from 'vitest';
import { ID_MISSES, ID_WINDOW_MS, noteStudentIdMiss, studentIdTriesLeft } from '../../src/lib/server/student-ids';

describe('student ID lookups', () => {
	it('pause after ten misses in a minute, for that account only, and start again after the minute', () => {
		const t = 1_000_000;
		expect(ID_WINDOW_MS).toBe(60_000);
		for (let i = 0; i < ID_MISSES; i++) {
			expect(studentIdTriesLeft(901, t)).toBe(true);
			noteStudentIdMiss(901, t);
		}
		expect(studentIdTriesLeft(901, t + 1000)).toBe(false);
		expect(studentIdTriesLeft(902, t + 1000)).toBe(true);
		expect(studentIdTriesLeft(901, t + 60_001)).toBe(true);
	});
	it('let ten misses spread over more than a minute through', () => {
		const t = 5_000_000;
		for (let i = 0; i < ID_MISSES * 3; i++) {
			expect(studentIdTriesLeft(903, t + i * 7_000)).toBe(true);
			noteStudentIdMiss(903, t + i * 7_000);
		}
	});
});
