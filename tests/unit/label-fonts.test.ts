import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { LABEL_FONTS, WEIGHT_NAMES, fontFile, nearestWeight, type FontKey } from '../../src/lib/label-fonts';

const require = createRequire(import.meta.url);

describe('label fonts', () => {
	it('every font and weight on the list has its file in the app, and a name', () => {
		for (const font of Object.keys(LABEL_FONTS) as FontKey[]) {
			for (const w of LABEL_FONTS[font].weights) {
				expect(existsSync(require.resolve(fontFile(font, w))), `${font} ${w}`).toBe(true);
				expect(WEIGHT_NAMES[w], `${font} ${w}`).toBeTruthy();
			}
		}
	});
	it('picks the nearest weight a font has', () => {
		expect(nearestWeight('atkinson-hyperlegible', 900)).toBe(700);
		expect(nearestWeight('ibm-plex-mono', 500)).toBe(400);
		expect(nearestWeight('outfit', 900)).toBe(900);
	});
});
