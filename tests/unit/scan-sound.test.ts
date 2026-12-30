import { describe, expect, it } from 'vitest';
import { TONES, toneFor } from '../../src/lib/scan-sound';

describe('scan sounds', () => {
	it('yes, no and look-at-the-screen each have their own', () => {
		expect(toneFor({ ok: true })).toBe('ok');
		expect(toneFor({ ok: true, again: true })).toBe('look');
		expect(toneFor({ ok: false, held: true })).toBe('look');
		expect(toneFor({ ok: false })).toBe('no');
		expect(new Set(Object.values(TONES).map((t) => JSON.stringify(t))).size).toBe(3);
	});
});
