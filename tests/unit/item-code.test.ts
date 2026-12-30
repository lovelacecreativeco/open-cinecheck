import { describe, expect, it } from 'vitest';
import { ALPHABET, checkChar, isItemCode, makeItemCode, normalizeScan } from '../../src/lib/item-code';

describe('item codes', () => {
	it('makes valid codes', async () => {
		for (let i = 0; i < 500; i++) {
			const code = makeItemCode(Array.from({ length: 5 }, () => Math.floor(Math.random() * 256)));
			expect(code).toHaveLength(6);
			expect(isItemCode(code)).toBe(true);
			expect(isItemCode(code.toLowerCase())).toBe(true);
		}
	});
	it('catches every single mistyped character', async () => {
		const code = makeItemCode([1, 2, 3, 4, 5]);
		for (let i = 0; i < 6; i++)
			for (const c of ALPHABET) {
				if (c === code[i]) continue;
				expect(isItemCode(code.slice(0, i) + c + code.slice(i + 1))).toBe(false);
			}
	});
	it('catches swapped neighbors', async () => {
		const body = 'K7QM4';
		const code = body + checkChar(body);
		for (let i = 0; i < 5; i++) {
			const s = code.split('');
			if (s[i] === s[i + 1]) continue;
			[s[i], s[i + 1]] = [s[i + 1], s[i]];
			expect(isItemCode(s.join(''))).toBe(false);
		}
	});
	it('reads a scan', async () => {
		expect(normalizeScan('  k7qm4x\n')).toBe('K7QM4X');
		expect(normalizeScan('https://example.org/a/k7qm4x')).toBe('K7QM4X');
	});
});
