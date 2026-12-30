// The sign page showed "## Payment … - Late returns …" as one paragraph while the PDF drew a
// heading and a list. Both now read the same line rules.
import { describe, expect, it } from 'vitest';
import { termsBlocks } from '../../src/lib/terms-blocks';

const SAMPLE = '## Payment\nPayment for INV-1 is due by Dec 23.\n- Late returns are billed a further day.\n- Damage is billed at repair cost.\n\nKeep the gear dry.\nAnd clean.';

describe('termsBlocks', () => {
	it('reads a heading, a paragraph, list items and a joined paragraph, in order', () => {
		expect(termsBlocks(SAMPLE)).toEqual([
			{ kind: 'h', text: 'Payment' },
			{ kind: 'p', text: 'Payment for INV-1 is due by Dec 23.' },
			{ kind: 'li', text: 'Late returns are billed a further day.' },
			{ kind: 'li', text: 'Damage is billed at repair cost.' },
			{ kind: 'p', text: 'Keep the gear dry. And clean.' }
		]);
	});
	it('a mixed block no longer runs together, and "#" without a space is text', () => {
		expect(termsBlocks('Intro\n- one\n#notheading').map((b) => b.kind)).toEqual(['p', 'li', 'p']);
		expect(termsBlocks('')).toEqual([]);
	});
	it('the PDF and the sign page share it', async () => {
		const fs = await import('node:fs');
		expect(fs.readFileSync('src/lib/server/document-pdf.ts', 'utf8')).toContain('termsBlocks(');
		expect(fs.readFileSync('src/plugins/agreement-ui/SectionText.svelte', 'utf8')).toContain('termsBlocks(');
	});
});
