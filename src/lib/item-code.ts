// Six-character item and kit codes like K7QM4X: five random characters and a check
// character, from an alphabet without the letters people misread (0/O, 1/I/L, U/V). Random, never counting up.
// The check character catches any one mistyped character and any two swapped neighbors.
// Pure: shared by the server, the label printer and the tests.

import { splitTap } from './tag-number.ts';

/** The letters and digits in a label's code. Without 0, 1, I, L, O, U and V, which are misread or misheard. */
export const ALPHABET = '23456789ABCDEFGHJKMNPQRSTWXYZ'; // 29 characters: a prime, so the check below works
/** How long a label's code is: short enough to type when it won't scan. */
export const CODE_LENGTH = 6;

const value = (c: string) => ALPHABET.indexOf(c);

/** The check character for the first five: a weighted sum mod 29 (weights 1–5, all different and below 29). */
export function checkChar(body: string): string {
	let sum = 0;
	for (let i = 0; i < body.length; i++) sum += (i + 1) * value(body[i]);
	return ALPHABET[sum % ALPHABET.length];
}

/** A new code from five random numbers (pass crypto-random bytes; anything is reduced into the alphabet). */
export function makeItemCode(random: ArrayLike<number>): string {
	let body = '';
	for (let i = 0; i < CODE_LENGTH - 1; i++) body += ALPHABET[random[i] % ALPHABET.length];
	return body + checkChar(body);
}

/** Six characters from the alphabet, any case: looks like one of our codes (it may still be mistyped). */
export const looksLikeItemCode = (raw: string) => new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`, 'i').test(raw.trim());

/** A well-formed code whose check character is right. */
export function isItemCode(raw: string): boolean {
	const s = raw.trim().toUpperCase();
	return looksLikeItemCode(s) && checkChar(s.slice(0, -1)) === s.slice(-1);
}

/** A scan as a message shows it: a tapped tag by its number, anything else as it is read. */
export const shownCode = (raw: string): string => {
	const tap = splitTap(raw);
	return (tap ? tap.number || normalizeScan(tap.written) : normalizeScan(raw)).slice(0, 64);
};

/**
 * What a scanner or a person typed, made comparable: trimmed, upper case, and the code out of a link if it is one.
 * @param raw What came out of the box.
 * @returns The code to look up. It may still be no code of ours.
 */
export function normalizeScan(raw: string): string {
	let s = raw.trim();
	// The link written on a tag (/g/<code>) holds a code of any length, an old label's with a slash in it too.
	const g = /^https?:\/\/[^\s/]+\/g\/([^\s/?#]+)\/?$/i.exec(s);
	if (g) {
		try {
			return decodeURIComponent(g[1]).trim().toUpperCase();
		} catch {
			return g[1].toUpperCase();
		}
	}
	// A label link (this app's QR holds an address ending in the code) scans as the code. Only a link: an old label
	// that holds a slash of its own (LIB/000123) is its whole text.
	const m = /^https?:\/\/[^\s]*\/([A-Za-z0-9]{6})\/?$/i.exec(s);
	if (m) s = m[1];
	return s.toUpperCase();
}
