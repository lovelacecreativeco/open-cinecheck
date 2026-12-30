// Rental terms typed in a plain box, read as headings, paragraphs and points.

/** A heading, a paragraph or a point of a list. */
export type TermsBlock = { kind: 'h' | 'p' | 'li'; text: string };

/**
 * Splits typed terms into headings, paragraphs and points, the way people type them in a plain box.
 * @param text The words as typed.
 * @returns In order: a heading (`h`), a paragraph (`p`) or a point (`li`).
 */
export function termsBlocks(text: string): TermsBlock[] {
	const out: TermsBlock[] = [];
	let para: string[] = [];
	const flush = () => {
		if (para.length) out.push({ kind: 'p', text: para.join(' ') });
		para = [];
	};
	for (const raw of String(text ?? '').split('\n')) {
		const line = raw.trim();
		if (!line) flush();
		else if (/^##\s+/.test(line)) { flush(); out.push({ kind: 'h', text: line.replace(/^##\s+/, '') }); }
		else if (/^[-*]\s+/.test(line)) { flush(); out.push({ kind: 'li', text: line.replace(/^[-*]\s+/, '') }); }
		else para.push(line);
	}
	flush();
	return out;
}
