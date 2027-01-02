// Every bundled plugin has a part in opencinecheck.com/docs/developers/notes/plugin-outcomes (the CRM had none, and asks 1 and 15
// cite this file as their evidence). A heading names the plugin by its own name's first word, or shares one with
// others ("Stripe, PayPal").
import { describe, expect, it } from 'vitest';
import { DOCS, pageText } from '../../scripts/docs-dir';
import { PLUGINS } from '../../src/plugins/registry';

const firstCells = (DOCS ? pageText('developers/notes/plugin-outcomes') : '')
	.split('\n')
	.filter((l) => l.startsWith('### '))
	.map((l) => l.slice(4).trim().toLowerCase());
const word = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, ' ').trim().split(' ')[0];

describe.skipIf(!DOCS)('opencinecheck.com/docs/developers/notes/plugin-outcomes', () => {
	it('has a part for every bundled plugin', () => {
		const missing = PLUGINS.filter((p) => {
			const w = word(p.name);
			return !firstCells.some((c) => c.split(/,\s*/).some((part) => part.startsWith(w) || w.startsWith(word(part))));
		}).map((p) => p.name);
		expect(missing).toEqual([]);
	});
});
