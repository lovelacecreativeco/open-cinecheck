// This program is for any gear room: everything in src and the docs a new program reads is generic. A school or a rental
// house that keeps a version of its own can list the names that mustn't slip in here, one regular expression a line, in
// `.private-names` in the project's folder. Git leaves that file out, so the list itself is never published. Without one
// there is nothing to look for.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DOCS } from '../../scripts/docs-dir';

const LIST = '.private-names';
const banned = existsSync(LIST) ? readFileSync(LIST, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => new RegExp(l.trim(), 'i')) : [];
function files(dir: string): string[] {
	return readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? files(p) : /\.(ts|svelte|js|mjs|mdx?|css|html|json|sql|csv|yml|yaml)$/.test(n) ? [p] : [];
	});
}

describe('no department names', () => {
	it.skipIf(!banned.length)('none in the code, the docs, the examples, the samples or the tests', () => {
		const hits: string[] = [];
		const top = readdirSync('.').filter((n) => /\.(md|ts|js|mjs|json|yaml)$/.test(n) && n !== 'CLAUDE.local.md');
		for (const f of [...['src', '.github', 'examples', 'samples', 'migrations', 'scripts', 'tests', ...(DOCS ? [DOCS] : [])].flatMap(files), ...top]) {
			const text = readFileSync(f, 'utf8');
			for (const re of banned) if (re.test(text)) hits.push(`${f}: ${re}`);
		}
		expect(hits).toEqual([]);
	});
});
