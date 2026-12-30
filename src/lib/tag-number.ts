// The number inside an NFC or RFID tag, in the ways readers write it. A tag holds bytes; one reader types 04A22B6A115C80,
// another 04:A2:2B:6A:11:5C:80, another the bytes back to front, and some desk readers the first four as a 10-digit
// number. All of those are one tag here. Pure: shared by the server, the pages and the tests.
//
// Two texts are the same tag when `tagKey` gives them the same key, so "the same tag" can never lead from one tag to
// another by way of a third.

const MIN = 4; // bytes: the shortest NFC number
const MAX = 32; // bytes: 64 characters, the longest code kept
/** Numbers of up to this many bytes are read back to front by some readers. An RFID tag's longer number never is. */
const TURNED = 8;

const PAIRED = /^[0-9A-F]{2}([: .-])[0-9A-F]{2}(?:\1[0-9A-F]{2})*$/;
/** A long number in groups of four, as many handhelds show it. Six groups or more, so two short labels are never one. */
const FOURS = /^[0-9A-F]{4}([: .-])[0-9A-F]{4}(?:\1[0-9A-F]{4}){4,}$/;
const BARE = /^(?:[0-9A-F]{2})+$/;
const DECIMAL = /^\d{10}$/;
const TOP = 0xffffffff;

const clean = (text: string) => text.trim().toUpperCase().replace(/^0X(?=[0-9A-F])/, '');
const pairs = (hex: string) => hex.match(/../g) ?? [];
const turned = (hex: string) => pairs(hex).reverse().join('');
/** An RFID label's number is this many hex digits or more (12 bytes); an NFC tag's is 4, 7, 8 or 10 bytes. */
const LONG = 24;
/** Some readers put a tag's two control bytes before its number. They say how many two-byte words the number has (with
 *  or without the bit for more memory), so they are taken off only where that is exactly what follows. */
const control = (hex: string) => (hex.length % 4 ? [] : [hex.length / 4 << 11, (hex.length / 4 << 11) | 0x400].map((w) => w.toString(16).toUpperCase().padStart(4, '0')));
function bareNumber(hex: string): string {
	while (hex.length >= LONG + 4 && control(hex.slice(4)).includes(hex.slice(0, 4))) hex = hex.slice(4);
	return hex;
}

/** The tag's bytes as hex in the order written, or null when the text isn't a tag's number. */
export function tagBytes(text: string): string | null {
	const s = clean(text);
	// Ten digits are what a desk reader types for four bytes, when four bytes can hold them.
	if (DECIMAL.test(s) && Number(s) <= TOP) return Number(s).toString(16).toUpperCase().padStart(8, '0');
	const hex = PAIRED.test(s) || FOURS.test(s) ? s.replace(/[: .-]/g, '') : BARE.test(s) ? s : '';
	return hex.length >= MIN * 2 && hex.length <= MAX * 2 ? bareNumber(hex) : null;
}

/** One key for every way of writing one tag's number, or null when the text isn't one. */
export function tagKey(text: string): string | null {
	const b = tagBytes(text);
	if (!b || b.length > TURNED * 2) return b;
	const r = turned(b);
	return r < b ? r : b;
}

/**
 * Every way this tag's number may have been written down, itself first; empty when the text isn't one.
 * @param text The number as one reader wrote it.
 * @returns Forms to look for in the codes on file.
 */
export function tagForms(text: string): string[] {
	const b = tagBytes(text);
	if (!b) return [];
	const key = tagKey(text);
	const out = new Set<string>([clean(text)]);
	for (const h of b.length <= TURNED * 2 ? [b, turned(b)] : [b]) {
		const forms = [h, pairs(h).join(':'), pairs(h).join('-'), pairs(h).join('.')];
		if (h.length === 8) forms.push(String(parseInt(h, 16)).padStart(10, '0'));
		if (h.length >= LONG && h.length % 4 === 0) {
			const fours = h.match(/..../g)!;
			forms.push(fours.join(':'), fours.join('-'), fours.join('.'), ...control(h).map((c) => c + h));
		}
		// 0x before any of the plain ones: kept that way by an older version.
		forms.push(...forms.filter((x) => BARE.test(x) && !DECIMAL.test(x)).map((x) => `0X${x}`));
		// Ten hex digits that are all numbers read as a desk reader's four bytes, another tag: left out.
		for (const f of forms) if (tagKey(f) === key) out.add(f);
	}
	return [...out];
}

/** Written so that it can only be a tag's number: with a letter A to F, or with colons. Eight or fourteen plain digits
 *  are a shop barcode as easily, so those are only read as a tag where a person said they are one. */
export const plainlyTag = (text: string) => tagBytes(text) !== null && (/[A-F:]|^0X/i.test(text.trim()) || COUNTED.test(text.trim()));
/** RFID labels numbered in a row start with a long run of zeros; no barcode is that length and starts so. */
const COUNTED = /^0000(?:\d{20}|\d{28})$/;

/** What a number that can only be a tag's is, whoever kept it (a page's box, a sheet, a program): a long one is an RFID
 *  tag's, one of an NFC tag's own lengths an NFC tag's. '' where it could as well be another code: eight letters and
 *  digits are an old label as easily. */
export function tagKindOf(text: string): '' | 'nfc' | 'rfid' {
	const b = plainlyTag(text) ? tagBytes(text)! : '';
	if (b.length >= LONG) return 'rfid';
	// 0x says it is a number read from something, not a label.
	if (b && /^\s*0X/i.test(text)) return readKind(b);
	return b.length === 14 || b.length === 20 || (b.length === 16 && /^E0|E0$/.test(b)) || (b.length === 8 && text.includes(':')) ? 'nfc' : '';
}
/** What a number that was read as a tag is, by its length: the best guess, which a person can put right. */
export const readKind = (text: string): 'nfc' | 'rfid' => {
	const b = tagBytes(text) ?? '';
	return b.length >= LONG || (b.length === 16 && !/^E0|E0$/.test(b)) ? 'rfid' : 'nfc';
};

/** Could this number be either kind of tag? A long one is always an RFID tag's. RFID numbers come in whole two-byte
 *  words, so an NFC tag's 7 bytes are never one. */
export const eitherKind = (text: string) => {
	const b = tagBytes(text) ?? '';
	return b.length > 0 && b.length < LONG && b.length % 4 === 0;
};
/** The kind of a number somebody says is a tag's (a sheet's heading, a word before it): what they say, where it can be. */
export const saidKind = (text: string, said: 'nfc' | 'rfid'): 'nfc' | 'rfid' => (eitherKind(text) ? said : (tagBytes(text) ?? '').length >= LONG ? 'rfid' : 'nfc');

/** A word before a number that says what it is: `rfid:…`, `epc: …`, `nfc:…`. Null when there is none, or no tag's number after it. */
export function sayWord(text: string): { number: string; said: 'nfc' | 'rfid' } | null {
	const m = /^\s*(rfid|epc|nfc)\s*:\s*(.+)$/i.exec(text);
	return m && tagBytes(m[2]) ? { number: m[2].trim(), said: m[1].toLowerCase() === 'nfc' ? 'nfc' : 'rfid' } : null;
}
/** Digits alone whose last one adds up as a shop barcode's does. */
const barcode = (d: string) => /^(?:\d{8}|\d{12}|\d{14})$/.test(d) && [...d].reverse().reduce((n, x, i) => n + Number(x) * (i % 2 ? 3 : 1), 0) % 10 === 0;
/** Is this what a tag gives, when it is read at a desk where barcodes are read too? Of a length tags have, and no barcode. */
export function readsAsTag(text: string): boolean {
	const b = tagBytes(text) ?? '';
	return !barcode(text.trim()) && ([8, 14, 16, 20].includes(b.length) || b.length >= LONG);
}

/** Four bytes that start with 08 are made up fresh on every tap (phones and bank cards do it), so they name nothing. A
 *  reader that writes a number back to front, or as ten digits, says the same ones another way. */
export const changesEachTap = (text: string) => /^(?:08.{6}|.{6}08)$/.test(tagBytes(text) ?? '');

/** How a tag's number is kept: its bytes as plain hex, or ten digits as they were typed. */
export const keepTag = (text: string) => (DECIMAL.test(clean(text)) ? clean(text) : (tagBytes(text) ?? clean(text)));

// A tap with a phone gives two things: the tag's number, and what is written on it (a link this app put there). Both
// travel in one line, so a tap goes through the same box and the same queue as any scan.
const TAP = /^tag:([0-9a-f:. -]*)\|([\s\S]*)$/i;
/**
 * What a tapped tag puts in the scan box: its number and what is written on it. The server decides what it means, so
 * an old page and a new tag still work together.
 */
export const tapText = (number: string, written = '') => `tag:${number.replace(/[^0-9a-f:. -]/gi, '')}|${written.replace(/[\r\n]+/g, ' ').trim()}`;
/** The two halves of a tap, or null when the text is an ordinary scan. */
export function splitTap(raw: string): { number: string; written: string } | null {
	const m = TAP.exec(raw.trim());
	return m ? { number: m[1].trim(), written: m[2].trim() } : null;
}

/** The address on a tag: opened by any phone, it finds the piece by its label's code (src/routes/g). */
export const tagPath = (code: string) => `/g/${encodeURIComponent(code)}`;
