import { afterEach, describe, expect, it } from 'vitest';
import { currentZone, parseLocal, setZone, startOfDay, toLocalInput, whenText } from '../../src/lib/format';

// Times are read and shown in the program's zone, not the zone of the server or the browser.
describe('program time zone', () => {
	const before = currentZone();
	afterEach(() => setZone(before));

	it('reads a typed time in the program zone', async () => {
		setZone('America/Los_Angeles');
		expect(parseLocal('2026-12-04T15:00')!.toISOString()).toBe('2026-12-04T23:00:00.000Z');
		setZone('America/New_York');
		expect(parseLocal('2026-12-04T15:00')!.toISOString()).toBe('2026-12-04T20:00:00.000Z');
	});

	it('round-trips through the form field across a daylight saving change', async () => {
		setZone('America/Los_Angeles');
		for (const v of ['2026-03-08T01:30', '2026-03-08T03:30', '2026-11-01T00:30', '2026-07-01T12:00']) expect(toLocalInput(parseLocal(v)!)).toBe(v);
	});

	it('starts the day at midnight in the program zone', async () => {
		setZone('Europe/London');
		expect(startOfDay(new Date('2026-07-01T23:30:00Z')).toISOString()).toBe('2026-07-01T23:00:00.000Z');
	});

	it('shows times in the program zone', async () => {
		setZone('UTC');
		expect(whenText('2026-12-04T15:00:00Z')).toMatch(/\b3 PM/);
	});

	it('ignores a zone that does not exist', async () => {
		setZone('UTC');
		setZone('Mars/Olympus');
		expect(currentZone()).toBe('UTC');
	});
});
