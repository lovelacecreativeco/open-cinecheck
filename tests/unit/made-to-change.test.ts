// opencinecheck.com/docs/developers/extending, held to: the core doesn't know its plugins by name, and a plugin doesn't reach into another's code.
// What still does is listed here with why. The list may only get shorter: a new line fails, and so does one that is
// no longer true, so the list always says how far there is to go.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLUGINS } from '../../src/plugins/registry';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : /\.(ts|svelte)$/.test(f) ? [p] : []; });
const unix = (p: string) => relative('.', p).replace(/\\/g, '/');
const ids = PLUGINS.map((p) => p.id);
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');

/** The ways core code can name one plugin: asking if it is there, calling it, its tables, its page. */
export function namedIn(text: string, plugins: readonly string[] = ids): string[] {
	const found = new Set<string>();
	const one = plugins.map((i) => i.replace(/-/g, '[-_]')).join('|');
	for (const re of [
		new RegExp(`plugin\\??\\.id\\s*[!=]==?\\s*['"](${one})['"]`, 'g'),
		new RegExp(`\\.plugin\\s*[!=]==?\\s*['"](${one})['"]`, 'g'),
		new RegExp(`(?:\\bon|installed|enabled)\\.has\\(\\s*['"](${one})['"]`, 'g'),
		new RegExp(`(?:useService|settingsFor|isInstalled|core\\.use)\\(\\s*['"](${one})['"]`, 'g'),
		new RegExp(`plugin = '(${one})'`, 'g'),
		new RegExp(`\\bp_(${one})_[a-z]`, 'g'),
		new RegExp(`/p/(${one})(?![a-z-])`, 'g')
	])
		for (const m of text.matchAll(re)) found.add(plugins.find((i) => i.replace(/-/g, '_') === m[1].replace(/-/g, '_'))!);
	return [...found].sort();
}

/** Core files that name a plugin, and why they still do. */
const CORE: Record<string, { names: string[]; why: string }> = {
	'src/lib/server/sample.ts': { names: ['crm', 'pricing', 'storefront'], why: 'The sample of a working program has a price, a company and a shop: it fills those plugins in on purpose.' },
	'src/lib/server/sheet-undo.ts': { names: ['handoff', 'pricing', 'productions'], why: 'Words for what still points at a record that can’t be removed.' },
	'src/routes/admin/+page.server.ts': { names: ['crm', 'pricing', 'productions', 'rosters'], why: 'Today’s first steps for a rental house and a school. To go: a hook for a plugin’s own first steps.' },
	'src/routes/admin/+page.svelte': { names: ['crm', 'pricing', 'productions', 'rosters'], why: 'The same first steps.' },
	'src/routes/admin/bookings/[id]/+page.svelte': { names: ['pricing'], why: 'A line about the price when gear is let go.' },
	'src/routes/admin/borrowers/+page.server.ts': { names: ['portal'], why: 'Offers to invite people to their own page.' },
	'src/routes/admin/borrowers/new/+page.server.ts': { names: ['portal'], why: 'The same.' },
	'src/routes/admin/borrowers/[id]/+page.server.ts': { names: ['rosters'], why: 'Shows the student ID box where classes are imported.' },
	'src/routes/admin/settings/documents/+page.server.ts': { names: ['terms'], why: 'Says whether terms print at the end.' },
	'src/routes/admin/settings/documents/+page.svelte': { names: ['terms'], why: 'The same, with a link.' }
};
/** Plugins that use another's code (types don't count: they are gone when it runs). */
const ACROSS: Record<string, string> = {
	'student-workers → staffing': 'One number, the most hours a week, set from two pages by the same function.'
};

describe('made to be extended and changed', () => {
	it('the core names no plugin beyond the list, which only gets shorter', () => {
		const files = [...walk('src/lib'), ...walk('src/routes'), 'src/hooks.server.ts'].map(unix);
		// Starting points a person picks from (sets, the guide, templates) are lists of plugins: naming them is what they are.
		const lists = ['src/lib/plugin-sets.ts', 'src/lib/setup-guide.ts', 'src/lib/templates.ts'];
		const now = Object.fromEntries(files.filter((f) => !lists.includes(f)).map((f) => [f, namedIn(code(f))] as const).filter(([, n]) => n.length));
		expect(now).toEqual(Object.fromEntries(Object.entries(CORE).map(([f, x]) => [f, x.names])));
	});

	it('no plugin uses another plugin’s code beyond the list; shared helpers live beside them', () => {
		const found = new Set<string>();
		for (const id of ids) {
			const dir = `src/plugins/${id}`;
			for (const f of walk(dir)) for (const m of code(f).matchAll(/(import(?:\s+type)?)\s[^;]*?from\s*'((?:\.\.\/)+)([a-z-]+)\//g)) if (m[1] === 'import' && m[3] !== id && ids.includes(m[3])) found.add(`${id} → ${m[3]}`);
		}
		expect([...found].sort()).toEqual(Object.keys(ACROSS).sort());
	});

	it('would notice a new one', () => {
		expect(namedIn(`if (on.has('pricing')) x`)).toEqual(['pricing']);
		expect(namedIn(`sql\`SELECT 1 FROM p_student_workers_hours\``)).toEqual(['student-workers']);
		expect(namedIn(`href="/admin/p/crm"`)).toEqual(['crm']);
		expect(namedIn(`const status = 'maintenance'; key === 'terms'`)).toEqual([]);
	});

	it('CLAUDE.md and PRODUCT.md point at the rule', () => {
		for (const f of ['CLAUDE.md', 'PRODUCT.md']) expect(readFileSync(f, 'utf8')).toContain('opencinecheck.com/docs/developers/extending');
	});
});
