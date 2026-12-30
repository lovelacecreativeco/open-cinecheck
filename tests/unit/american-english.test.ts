// CineCheck is written in American English (Dec 4: "colours" should be "colors"). This fails on a British
// spelling anywhere in src: words people read and comments alike. Code names are left alone (a word after - . : _ $ #
// or / or before ( or _, and ALL-CAPS constants), so `normalise()`, `w.GREY` and aria-labelledby never trip it.
// "Cancelled" and "cancellation" are fine in American English and aren't listed.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BRITISH: Record<string, string> = {
	colour: 'color', colours: 'colors', coloured: 'colored', colouring: 'coloring', recolour: 'recolor', recolours: 'recolors',
	grey: 'gray', greyed: 'grayed', centre: 'center', centred: 'centered', customise: 'customize', customised: 'customized',
	customising: 'customizing', behaviour: 'behavior', behaviours: 'behaviors', neighbour: 'neighbor', neighbours: 'neighbors',
	neighbourhood: 'neighborhood', normalise: 'normalize', normalised: 'normalized', recognise: 'recognize', recognised: 'recognized',
	recognises: 'recognizes', organise: 'organize', organised: 'organized', organisation: 'organization', honour: 'honor',
	honoured: 'honored', enrolment: 'enrollment', serialise: 'serialize', serialised: 'serialized', labelled: 'labeled',
	labelling: 'labeling', favour: 'favor', favourite: 'favorite', catalogue: 'catalog', licence: 'license', analyse: 'analyze',
	programme: 'program', travelled: 'traveled', modelled: 'modeled', cheque: 'check', defence: 'defense', whilst: 'while'
};
const WORD = new RegExp(`(?<![-.:_$#/\\w])(${Object.keys(BRITISH).sort((a, b) => b.length - a.length).join('|')})(?![\\w(])`, 'gi');

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? files(p) : /\.(ts|svelte|js|css|html|json)$/.test(n) ? [p] : [];
	});
}

describe('American English', () => {
	it('src has no British spellings', async () => {
		const found: string[] = [];
		for (const f of files('src')) {
			readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
				for (const m of line.matchAll(WORD)) if (m[1] !== m[1].toUpperCase()) found.push(`${f}:${i + 1} “${m[1]}” → “${BRITISH[m[1].toLowerCase()]}”`);
			});
		}
		expect(found, found.join('\n')).toEqual([]);
	});
});
