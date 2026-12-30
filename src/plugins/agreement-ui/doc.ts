// The agreement's text format and the rich editor's page, both ways (browser side; the text half is pure).
// Text: "## Heading" opens a section, blank lines split paragraphs, "- " lines are a list, **bold** and *italic*.
// Page: h3 per section, p, ul > li, strong, em. Anything else pasted or typed is read as plain text.
import { runs, unruns, type Run } from './inline';

export type Block = { kind: 'h'; text: string } | { kind: 'p'; text: string } | { kind: 'ul'; items: string[] };

export function blocksOf(text: string): Block[] {
	const out: Block[] = [];
	let para: string[] = [];
	let list: string[] = [];
	const flush = () => {
		if (para.length) out.push({ kind: 'p', text: para.join(' ') });
		if (list.length) out.push({ kind: 'ul', items: list });
		para = [];
		list = [];
	};
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		const line = raw.trim();
		const h = /^##\s+(.+)$/.exec(line);
		if (h) { flush(); out.push({ kind: 'h', text: h[1] }); continue; }
		if (!line) { flush(); continue; }
		const li = /^[-*]\s+(.+)$/.exec(line);
		if (li && !/^\*\*/.test(line)) { if (para.length) flush(); list.push(li[1]); continue; }
		if (list.length) flush();
		para.push(line);
	}
	flush();
	return out;
}

export function textOf(blocks: Block[]): string {
	const one = (b: Block) => (b.kind === 'h' ? `## ${b.text}` : b.kind === 'p' ? b.text : b.items.map((i) => `- ${i}`).join('\n'));
	// A heading is followed directly by its first block; every other block is split from the one before by a blank line.
	return blocks.map((b, i) => (i === 0 ? '' : blocks[i - 1].kind === 'h' ? '\n' : '\n\n') + one(b)).join('').trim();
}

/** Runs from a page element: text nodes, with strong/b and em/i marking bold and italic. */
function runsFrom(node: Node, b = false, i = false): Run[] {
	if (node.nodeType === Node.TEXT_NODE) return [{ text: (node.textContent ?? '').replace(/\s+/g, ' '), b, i }];
	if (!(node instanceof HTMLElement)) return [];
	if (node.tagName === 'BR') return [{ text: ' ', b, i }];
	const tag = node.tagName;
	const nb = b || tag === 'STRONG' || tag === 'B';
	const ni = i || tag === 'EM' || tag === 'I';
	return [...node.childNodes].flatMap((c) => runsFrom(c, nb, ni));
}
const inline = (el: Node) => unruns(merge(runsFrom(el))).replace(/\s+/g, ' ').trim();
function merge(rs: Run[]): Run[] {
	const out: Run[] = [];
	for (const r of rs) {
		const last = out[out.length - 1];
		if (last && !!last.b === !!r.b && !!last.i === !!r.i) last.text += r.text;
		else out.push({ ...r });
	}
	return out;
}

/** The editor's page as blocks. */
export function blocksFromPage(root: HTMLElement): Block[] {
	const out: Block[] = [];
	for (const n of root.childNodes) {
		if (n instanceof HTMLElement && /^H[1-6]$/.test(n.tagName)) { const t = inline(n); if (t) out.push({ kind: 'h', text: t }); }
		else if (n instanceof HTMLElement && (n.tagName === 'UL' || n.tagName === 'OL')) {
			const items = [...n.querySelectorAll('li')].map(inline).filter(Boolean);
			if (items.length) out.push({ kind: 'ul', items });
		} else { const t = inline(n); if (t) out.push({ kind: 'p', text: t }); }
	}
	return out;
}

/** Fill the editor's page from blocks, with DOM calls only (no HTML strings). */
export function fillPage(root: HTMLElement, blocks: Block[]) {
	root.replaceChildren();
	const put = (el: HTMLElement, text: string) => {
		for (const r of runs(text)) {
			let n: Node = document.createTextNode(r.text);
			if (r.i) { const e = document.createElement('em'); e.append(n); n = e; }
			if (r.b) { const s = document.createElement('strong'); s.append(n); n = s; }
			el.append(n);
		}
		return el;
	};
	for (const b of blocks) {
		if (b.kind === 'h') root.append(put(document.createElement('h3'), b.text));
		else if (b.kind === 'p') root.append(put(document.createElement('p'), b.text));
		else { const ul = document.createElement('ul'); for (const i of b.items) ul.append(put(document.createElement('li'), i)); root.append(ul); }
	}
	if (!root.childNodes.length) root.append(document.createElement('p'));
}
