// Reading an email: its headers, who it is from and to, and its words as plain text. An email is written by a stranger, so
// nothing in it is ever drawn as a page: HTML is turned into words here, pictures from outside are never fetched, and every
// piece has a largest size.
import addressparser from 'nodemailer/lib/addressparser';
import { str, type Value } from './imap.ts';

export interface Person { name: string; email: string }
/** One piece of an email: words, or a file. `part` is its place, as the server counts (1.2). */
export interface Part { part: string; type: string; charset: string; encoding: string; size: number; filename: string; attached: boolean; cid: string }

/** Bytes as text in the letters they were written in. Letters nobody knows are read as Western ones. */
export function letters(b: Buffer, charset = ''): string {
	const name = charset.trim().toLowerCase().replace(/^['"]|['"]$/g, '');
	if (!name || name === 'us-ascii' || name === 'ascii') return guess(b);
	try { return new TextDecoder(name).decode(b); } catch { return guess(b); }
}
function guess(b: Buffer): string {
	try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
const quoted = (s: string) => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
/** The bytes of a piece, out of the way it was wrapped to travel. */
export function unwrap(b: Buffer, encoding: string): Buffer {
	const e = encoding.toLowerCase();
	return e === 'base64' ? Buffer.from(b.toString('latin1').replace(/[^A-Za-z0-9+/]/g, ''), 'base64') : e === 'quoted-printable' ? quoted(b.toString('latin1').replace(/[ \t]+(?=\r?\n)/g, '')) : b;
}

/** Words of a header, with =?UTF-8?B?…?= read. */
export function headerWords(v: string): string {
	// Two in a row are one word cut in half: the space between them isn't there, and a letter may be cut in the middle.
	const joined = v.replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?]+\?[bq]\?)/gi, '$1');
	return joined.replace(/(?:=\?[^?]+\?[bq]\?[^?]*\?=)+/gi, (run) => {
		const got: Array<{ cs: string; b: Buffer }> = [];
		for (const m of run.matchAll(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi)) {
			const cs = m[1].split('*')[0].toLowerCase(), b = m[2].toLowerCase() === 'b' ? Buffer.from(m[3], 'base64') : quoted(m[3].replace(/_/g, ' ')), last = got[got.length - 1];
			if (last?.cs === cs) last.b = Buffer.concat([last.b, b]); else got.push({ cs, b });
		}
		return got.map((x) => letters(x.b, x.cs)).join('');
	});
}
const tidy = (s: string, max: number) => s.replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The headers that were asked for, by name in small letters. A name that comes twice keeps its first. */
export function headers(b: Buffer): Map<string, string> {
	const out = new Map<string, string>();
	for (const l of guess(b).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
		const at = l.indexOf(':');
		if (at > 0) { const k = l.slice(0, at).trim().toLowerCase(); if (!out.has(k)) out.set(k, l.slice(at + 1).trim()); }
	}
	return out;
}
/** A subject, one line of at most 300 letters. */
export const subjectOf = (v: string | undefined) => tidy(headerWords((v ?? '').slice(0, 5000)), 300);
/** Names and addresses in a header. One that isn't an address is left out. */
export function people(v: string | undefined, most = 100): Person[] {
	if (!v) return [];
	return addressparser(v.slice(0, 20_000), { flatten: true }).map((p) =>
		({ name: tidy(headerWords(p.name), 150), email: tidy(p.address, 254).toLowerCase() })).filter((p) => /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(p.email)).slice(0, most);
}
/** The ids in a Message-ID, In-Reply-To or References header. */
export const ids = (v: string | undefined) => (v?.match(/<[^<>\s]{1,400}>/g) ?? []).slice(-30);

const num = (v: Value | undefined) => Number(typeof v === 'string' ? v : 0) || 0;
/** `("charset" "utf-8" "name*0" "a" …)` as a map, with a long or foreign name put together. */
function settings(v: Value | undefined): Map<string, string> {
	const out = new Map<string, string>(), cut = new Map<string, Array<[number, string, boolean]>>();
	if (Array.isArray(v)) for (let i = 0; i + 1 < v.length; i += 2) {
		const k = str(v[i]).toLowerCase(), m = /^([^*]+)\*(?:(\d+)(\*)?)?$/.exec(k);
		if (!m) out.set(k, guess(Buffer.from(str(v[i + 1]), 'latin1')));
		else cut.set(m[1], [...(cut.get(m[1]) ?? []), [Number(m[2] ?? 0), str(v[i + 1]), m[2] === undefined || !!m[3]]]);
	}
	for (const [k, all] of cut) {
		all.sort((a, b) => a[0] - b[0]);
		const cs = all[0][2] ? /^([^']*)'[^']*'/.exec(all[0][1]) : null;
		const bytes = Buffer.concat(
			all.map(([, s, enc], i) => {
				const t = i === 0 && cs ? s.slice(cs[0].length) : s;
				return enc ? Buffer.from(t.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1') : Buffer.from(t, 'latin1');
			})
		);
		out.set(k, letters(bytes, cs?.[1] ?? 'utf-8'));
	}
	return out;
}
/** A file's name as somebody can save it: no folders, nothing a disk refuses. */
export const fileNameOf = (v: string) => tidy(headerWords(v), 200).replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '').slice(0, 120);

/** The pieces of an email, from the server's description of it (BODYSTRUCTURE). Those inside a forwarded email stay with it. */
export function partsOf(v: Value | undefined, at = ''): Part[] {
	if (!Array.isArray(v) || at.split('.').length > 20) return [];
	if (Array.isArray(v[0])) {
		const out: Part[] = [];
		for (let i = 0; i < v.length && Array.isArray(v[i]) && out.length < 200; i++) out.push(...partsOf(v[i], at ? `${at}.${i + 1}` : `${i + 1}`));
		return out;
	}
	const type = `${str(v[0])}/${str(v[1])}`.toLowerCase(), set = settings(v[2]);
	// What stands after the size differs by kind: text has its lines, a forwarded email its own envelope and pieces.
	const rest = v.slice(type.startsWith('text/') ? 8 : type === 'message/rfc822' ? 10 : 7),
		how = rest.find((x): x is Value[] => Array.isArray(x) && typeof x[0] === 'string' && /^(attachment|inline)$/i.test(x[0]));
	const name = settings(how?.[1]).get('filename') ?? set.get('name') ?? '';
	const attached = /^attachment$/i.test(str(how?.[0])) || !/^(text|multipart)\//.test(type) || !!name;
	return [{
		part: at || '1', type, charset: set.get('charset') ?? '', encoding: str(v[5]).toLowerCase() || '7bit', size: num(v[6]),
		filename: fileNameOf(name) || (attached ? (type === 'message/rfc822' ? 'email.eml' : `file-${at || '1'}`) : ''), attached,
		cid: str(v[3]).replace(/^<|>$/g, '')
	}];
}
/** The piece that holds the words: plain text where there is some, else HTML. */
export function wordsPart(parts: Part[]): Part | null {
	const said = parts.filter((p) => !p.attached);
	return said.find((p) => p.type === 'text/plain' && p.size > 0) ?? said.find((p) => p.type === 'text/html') ?? said.find((p) => p.type.startsWith('text/')) ?? null;
}

const NAMED: Record<string, string> = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
	lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', pound: '£', zwnj: '', zwj: '', shy: '', eacute: 'é',
	egrave: 'è', agrave: 'à', ccedil: 'ç', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', ntilde: 'ñ'
};
const entity = (_: string, e: string) => {
	const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : e[0] === '#' ? Number(e.slice(1)) : NaN;
	if (Number.isInteger(n)) return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '';
	return NAMED[e] ?? NAMED[e.toLowerCase()] ?? `&${e};`;
};
const BREAKS: Record<string, string> = {
	li: '\n• ', '/td': '  ', '/th': '  ', br: '\n', hr: '\n', '/div': '\n', '/tr': '\n', '/li': '\n', '/ul': '\n', '/ol': '\n',
	'/table': '\n', '/p': '\n\n', '/blockquote': '\n\n', '/h1': '\n\n', '/h2': '\n\n', '/h3': '\n\n', '/h4': '\n\n', '/h5': '\n\n',
	'/h6': '\n\n'
};
const SKIPPED = new Set(['script', 'style', 'title', 'template']);
const unescaped = (s: string) => s.replace(/&(#x?[0-9a-f]{1,6}|#\d{1,7}|\w{2,10});/gi, entity);
/**
 * HTML as words: paragraphs and lists on lines of their own, a link followed by where it really goes. It goes through the
 * page once, tag by tag, so a page made to be slow isn't.
 */
export function htmlWords(html: string): string {
	const s = html.slice(0, 1_500_000).replace(/<!--[\s\S]*?(?:-->|$)/g, '');
	const out: string[] = [];
	let at = 0, skip = '', link: { to: string; from: number } | null = null;
	for (const m of s.matchAll(/<(\/?[a-z][a-z0-9]*)\b([^>]*)(?:>|$)/gi)) {
		const tag = m[1].toLowerCase();
		if (!skip) out.push(unescaped(s.slice(at, m.index).replace(/\s+/g, ' ')));
		at = m.index + m[0].length;
		if (skip) { if (tag === `/${skip}`) skip = ''; continue; }
		if (SKIPPED.has(tag)) { skip = tag; continue; }
		if (tag === 'a') {
			const h = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[2].slice(0, 5000));
			link = { to: unescaped(h?.[1] ?? h?.[2] ?? h?.[3] ?? '').trim().slice(0, 500), from: out.length };
		} else if (tag === '/a' && link) {
			const said = out.slice(link.from).join('').trim(), bare = link.to.replace(/^mailto:/i, ''), short = (x: string) => x.replace(/^https?:\/\//i, '').replace(/\/$/, '');
			if (said && /^(https?:|mailto:)/i.test(link.to)) { if (short(said) === short(bare)) out.splice(link.from, Infinity, bare); else out.push(` (${bare})`); }
			link = null;
		} else if (BREAKS[tag]) out.push(BREAKS[tag]);
	}
	if (!skip) out.push(unescaped(s.slice(at).replace(/\s+/g, ' ')));
	return out.join('').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** The most letters of an email's words that are shown. */
export const LONGEST = 100_000;
/** A piece's words, ready to read. */
export function wordsOf(p: Part, b: Buffer): string {
	const s = letters(unwrap(b, p.encoding), p.charset).replace(/\r\n?/g, '\n');
	return (p.type === 'text/html' ? htmlWords(s) : s).replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, LONGEST);
}
/** The first words, for the list: without what is quoted, addresses or lines of dashes. */
export function firstWords(s: string): string {
	return tidy(answerOnly(s).said.replace(/\(?https?:\/\/\S+/g, ' ').replace(/[-_=*]{4,}/g, ' '), 160);
}

const BEGINS = [
	/^On .{6,200}\bwrote:\s*$/i, /^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}$/i, /^_{20,}$/,
	/^(Am|Le|El|Il|Op|Em) .{6,200}(schrieb|a écrit|escribió|ha scritto|schreef|escreveu)\s?.{0,80}:\s*$/i
];
/**
 * What this email says, apart from the earlier ones it carries along.
 * @returns `said`, and `before`: everything from the first quoted email on, empty when there is none.
 */
export function answerOnly(s: string): { said: string; before: string } {
	const l = s.split('\n');
	let last = l.length - 1;
	while (last >= 0 && (/^\s*>/.test(l[last]) || !l[last].trim())) last--;
	for (let i = 0; i < l.length; i++) {
		const two = `${l[i]} ${l[i + 1] ?? ''}`.trim(), starts = BEGINS.some((re) => re.test(l[i].trim())) || (/^(On|Am|Le|El|Il|Op|Em) /.test(l[i]) && BEGINS.some((re) => re.test(two)));
		const quote = i > last && /^\s*>/.test(l[i]);
		const outlook = /^(\*?From:\*?|Von:|De :) /i.test(l[i]) && l.slice(i + 1, i + 6).some((x) => /^\*?(Subject|Betreff|Objet)\s?:/i.test(x.trim()));
		if ((starts || quote || outlook) && l.slice(0, i).join('').trim()) return { said: l.slice(0, i).join('\n').trim(), before: l.slice(i).join('\n').trim() };
	}
	return { said: s.trim(), before: '' };
}
