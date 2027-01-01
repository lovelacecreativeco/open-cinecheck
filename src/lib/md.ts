// Turns a guide's Markdown into blocks the page draws (src/lib/components/Markdown.svelte). Only what src/lib/guides use:
// headings, paragraphs, lists, tables, code, notes and pictures. No HTML is ever passed through, so nothing here needs
// {@html}: every piece of text goes to the page as text.

/** A run of words: plain, bold, code, or a link. */
export interface Bit { text: string; bold?: boolean; code?: boolean; href?: string }
/** One block of a guide. */
export type MdBlock =
	| { type: 'heading'; level: 2 | 3; id: string; bits: Bit[] }
	| { type: 'text'; bits: Bit[] }
	| { type: 'list'; ordered: boolean; items: Bit[][] }
	| { type: 'table'; head: Bit[][]; rows: Bit[][][] }
	| { type: 'code'; text: string };

/** A heading's own anchor, as GitHub makes it, so a guide's own links work in both places. */
export const slug = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
const plain = (bits: Bit[]) => bits.map((b) => b.text).join('');

/**
 * Bold, code and links in one line of text. Anything else is text as it stands.
 * @param line The line.
 * @param link Turns a link's address in the file into one that works in the app; null leaves only its words.
 * @returns The runs, in order.
 */
export function bitsOf(line: string, link: (href: string) => string | null): Bit[] {
	const out: Bit[] = [];
	const add = (b: Bit) => { if (b.text) out.push(b); };
	const re = /`([^`]+)`|(?<!\\)\*\*(.+?)\*\*|(?<!\\)\*([^*\s][^*]*)(?<!\\)\*|!?\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/g;
	let at = 0;
	for (const m of line.matchAll(re)) {
		add({ text: line.slice(at, m.index) });
		at = m.index + m[0].length;
		if (m[1] !== undefined) add({ text: m[1], code: true });
		else if (m[2] !== undefined) for (const b of bitsOf(m[2], link)) add({ ...b, bold: true });
		else if (m[3] !== undefined) for (const b of bitsOf(m[3], link)) add(b);
		else if (!m[0].startsWith('!')) { const href = link(m[5]); for (const b of bitsOf(m[4], () => null)) add(href ? { ...b, href } : b); }
	}
	add({ text: line.slice(at) });
	return out.map((b) => (b.code ? b : { ...b, text: b.text.replace(/\\([\\`*_{}[\]()#+.!|-])/g, '$1') }));
}

const LIST = /^(\s*)(?:[-*]|(\d+)\.)\s+(.*)$/;
const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

/**
 * Reads a guide.
 * @param source The file, as it is.
 * @param link As in `bitsOf`.
 * @returns Its title and its blocks. The contents list at the top is left out: the page makes its own.
 */
export function readMd(source: string, link: (href: string) => string | null): { title: string; blocks: MdBlock[] } {
	const lines = source.replace(/\r\n/g, '\n').replace(/<picture>[\s\S]*?<\/picture>/g, '').replace(/<!--[\s\S]*?-->/g, '').split('\n');
	const blocks: MdBlock[] = [], seen = new Map<string, number>();
	let title = '', i = 0;
	const stop = (l: string) => !l.trim() || /^(#{1,6} |```|\|)/.test(l) || LIST.test(l);
	while (i < lines.length) {
		const l = lines[i];
		if (!l.trim() || /^<\/?[a-z]/i.test(l.trim())) { i++; continue; }
		if (l.startsWith('```')) {
			const from = ++i;
			while (i < lines.length && !lines[i].startsWith('```')) i++;
			blocks.push({ type: 'code', text: lines.slice(from, i++).join('\n') });
			continue;
		}
		const h = /^(#{1,6}) (.*)$/.exec(l);
		if (h) {
			const bits = bitsOf(h[2], link);
			i++;
			if (h[1].length === 1) { title = plain(bits); continue; }
			const base = slug(plain(bits)), n = seen.get(base) ?? 0;
			seen.set(base, n + 1);
			blocks.push({ type: 'heading', level: h[1].length === 2 ? 2 : 3, id: n ? `${base}-${n}` : base, bits });
			continue;
		}
		if (l.trimStart().startsWith('|')) {
			const from = i;
			while (i < lines.length && lines[i].trimStart().startsWith('|')) i++;
			const rows = lines.slice(from, i).filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map((r) => cells(r).map((c) => bitsOf(c, link)));
			blocks.push({ type: 'table', head: rows[0], rows: rows.slice(1) });
			continue;
		}
		const first = LIST.exec(l);
		if (first) {
			const items: string[] = [];
			while (i < lines.length && lines[i].trim()) {
				const m = LIST.exec(lines[i]);
				if (m) items.push(m[3]);
				else if (/^\s/.test(lines[i])) items[items.length - 1] += ` ${lines[i].trim()}`;
				else break;
				i++;
			}
			const own = items.every((x) => /^\[[^\]]*\]\(#[^)]*\)$/.test(x));
			if (!own) blocks.push({ type: 'list', ordered: !!first[2], items: items.map((x) => bitsOf(x, link)) });
			continue;
		}
		const from = i++;
		while (i < lines.length && !stop(lines[i])) i++;
		blocks.push({ type: 'text', bits: bitsOf(lines.slice(from, i).map((x) => x.trim()).join(' ').replace(/^> ?/, ''), link) });
	}
	return { title, blocks };
}

/** The words of a guide, for its search: each heading with what stands under it. */
export function partsOf(blocks: readonly MdBlock[]): Array<{ id: string; heading: string; text: string }> {
	const out: Array<{ id: string; heading: string; text: string }> = [{ id: '', heading: '', text: '' }];
	for (const b of blocks) {
		if (b.type === 'heading') { out.push({ id: b.id, heading: plain(b.bits), text: '' }); continue; }
		const words = b.type === 'text' ? plain(b.bits) : b.type === 'list' ? b.items.map(plain).join(' ') : b.type === 'code' ? b.text : [b.head, ...b.rows].map((r) => r.map(plain).join(' ')).join(' ');
		out[out.length - 1].text += ` ${words}`;
	}
	return out.filter((p) => p.heading || p.text.trim());
}
