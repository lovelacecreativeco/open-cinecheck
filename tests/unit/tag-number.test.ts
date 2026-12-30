// The number in a tag, however a reader writes it (src/lib/tag-number.ts).
import { describe, expect, it } from 'vitest';
import { changesEachTap, keepTag, plainlyTag, readKind, tagKindOf, splitTap, tagBytes, tagForms, tagKey, tapText } from '../../src/lib/tag-number';

const hex = (n: number, seed: number) => {
	let x = seed * 2654435761 + 1;
	return Array.from({ length: n }, () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255).toString(16).toUpperCase().padStart(2, '0')).join('');
};
const pairs = (h: string) => h.match(/../g)!;

describe('one tag, however it is written', () => {
	it('reads the real shapes', () => {
		const nfc = '04A22B6A115C80';
		for (const w of ['04:A2:2B:6A:11:5C:80', '04-a2-2b-6a-11-5c-80', '04 A2 2B 6A 11 5C 80', '04.A2.2B.6A.11.5C.80', '0x04a22b6a115c80', ' 04a22b6a115c80 ', '805C116A2BA204', '80:5c:11:6a:2b:a2:04']) expect(tagKey(w), w).toBe(tagKey(nfc));
		// A desk reader's ten digits, from either end of the same four bytes.
		expect(tagKey('0077736810')).toBe(tagKey('04A22B6A'));
		expect(tagKey('1781244420')).toBe(tagKey('04A22B6A'));
		// An RFID tag's long number is never turned round.
		expect(tagKey('E28011700000020F1234ABCD')).toBe('E28011700000020F1234ABCD');
		expect(tagKey('CDAB34120F020000701180E2')).not.toBe(tagKey('E28011700000020F1234ABCD'));
	});
	it('at the edges: ten digits too big for four bytes, the longest number, and five bytes that look like ten digits', () => {
		expect(tagBytes('4294967295')).toBe('FFFFFFFF');
		expect(tagBytes('4294967296')).toBe('4294967296');
		const longest = 'AB'.repeat(32);
		expect(tagBytes(longest)).toBe(longest);
		expect(tagBytes(longest + 'AB')).toBeNull();
		// 12:34:56:78:90 is five bytes; its digits alone would be another tag's four.
		expect(tagForms('12:34:56:78:90')).not.toContain('1234567890');
		expect(tagForms('12:34:56:78:90')).toContain('12-34-56-78-90');
	});
	it('a long number in groups of four, or with its two control bytes before it, is the same tag', () => {
		const tag = 'E28011700000020F00004001';
		for (const w of ['E280 1170 0000 020F 0000 4001', 'e280-1170-0000-020f-0000-4001', '3000E28011700000020F00004001', '3400' + tag, '3000 E280 1170 0000 020F 0000 4001']) expect(tagKey(w), w).toBe(tag);
		expect(keepTag('3000' + tag)).toBe(tag);
		expect(tagForms(tag)).toContain('3000' + tag);
		// Only where the control bytes say exactly how long the number after them is.
		expect(tagKey('3800' + tag)).toBe('3800' + tag);
		expect(tagKey('E280117000000123456789AB0001')).toBe('E280117000000123456789AB0001');
		// Two short labels in one line are never one number.
		expect(tagBytes('1234 5678')).toBeNull();
		expect(tagBytes('AB12 CD34 EF56 AB78 CD90')).toBeNull();
	});
	it('says what a number is when it can only be one thing, and guesses when it was read as a tag', () => {
		expect(['E28011700000020F00004001', 'E2:80:11:70:00:00:02:0F:00:00:40:01', '04A22B6A115C80', '04:A2:2B:6A', 'E0040150A1B2C3D4'].map(tagKindOf)).toEqual(['rfid', 'rfid', 'nfc', 'nfc', 'nfc']);
		// An old label, a shop barcode, a maker's long barcode, a number of a length neither has.
		expect(['0000A123', '5012345678900', '012345678901234567890123', 'AABBCCDD11223344', 'K7QM4X'].map(tagKindOf)).toEqual(['', '', '', '', '']);
		expect(['AABBCCDD11223344', '04A22B6A', '0077736810', 'E0040150A1B2C3D4'].map(readKind)).toEqual(['rfid', 'nfc', 'nfc', 'nfc']);
	});
	it('leaves everything else alone', () => {
		for (const w of ['', 'K7QM4X', 'LIB/000123', '1234567', '04A22B', 'A tripod', '04:A2-2B:6A', '9999999999999', 'E'.repeat(66)]) expect(tagKey(w), w).toBeNull();
	});
	it('every way of writing a tag names that tag, and finds every other way', () => {
		for (let i = 1; i <= 400; i++) {
			const h = hex([4, 7, 8, 10, 12, 16][i % 6], i);
			const forms = tagForms(h);
			for (const f of forms) {
				expect(tagKey(f), `${f} of ${h}`).toBe(tagKey(h));
				expect(new Set(tagForms(f)), f).toEqual(new Set(forms));
			}
			expect(forms).toContain(pairs(h).join(':'));
			if (h.length <= 16) expect(forms).toContain(pairs(h).reverse().join(''));
		}
	});
	it('says which texts can only be a tag, and which change on every tap', () => {
		expect(plainlyTag('04A22B6A')).toBe(true);
		expect(plainlyTag('04:22:26:61')).toBe(true);
		// A shop barcode is digits too.
		expect(plainlyTag('12345678')).toBe(false);
		expect(plainlyTag('0012345678905')).toBe(false);
		expect(changesEachTap('08:3F:91:C2')).toBe(true);
		// Back to front, and as a desk reader's ten digits.
		expect(changesEachTap('C2913F08')).toBe(true);
		expect(changesEachTap('0134567890')).toBe(true);
		expect(changesEachTap('0812345678')).toBe(false);
		expect(changesEachTap('04A22B6A115C80')).toBe(false);
		expect(keepTag('04:a2:2b:6a')).toBe('04A22B6A');
		expect(keepTag('0077736810')).toBe('0077736810');
	});
	it('a tap carries the number and what is written on it', () => {
		expect(splitTap(tapText('04:a2:2b:6a', 'https://gear.example/g/K7QM4X'))).toEqual({ number: '04:a2:2b:6a', written: 'https://gear.example/g/K7QM4X' });
		expect(splitTap(tapText('', 'two\nlines'))).toEqual({ number: '', written: 'two lines' });
		expect(splitTap('K7QM4X')).toBeNull();
		expect(splitTap('tag:hello')).toBeNull();
	});
});
