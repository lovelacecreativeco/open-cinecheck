import { describe, expect, it } from 'vitest';
import { blocksOf, textOf } from '../../src/plugins/agreement-ui/doc';
import { runs, unruns } from '../../src/plugins/agreement-ui/inline';
import { sectionsOf } from '../../src/lib/signing';

describe('the rich editor’s text format', () => {
	const text = '## Taking care\nKeep it **dry** and *locked*.\n\nAsk first.\n\n## Lists\n- one\n- two **bold**';
	it('reads blocks and writes the same text back', async () => {
		expect(textOf(blocksOf(text))).toBe(text);
		expect(sectionsOf(textOf(blocksOf(text))).map((s) => s.heading)).toEqual(['Taking care', 'Lists']);
	});
	it('reads bold and italic as runs, never HTML', async () => {
		expect(runs('a **b** *c* <i>d</i>')).toEqual([{ text: 'a ' }, { text: 'b', b: true }, { text: ' ' }, { text: 'c', i: true }, { text: ' <i>d</i>' }]);
		expect(unruns(runs('x **y** *z*'))).toBe('x **y** *z*');
	});
});
