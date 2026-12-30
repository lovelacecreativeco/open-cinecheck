// Two files may load each other as long as neither reads the other's names while it is still loading: whichever is second
// has none yet, so a table's name becomes "undefined" or the server doesn't start, by who happened to be first.
import { expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import ts from 'typescript';

type Read = { name: string; from: string; line: number };
const under = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? under(`${d}/${f}`) : [`${d}/${f}`]));
const files = under('src').filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
const target = (file: string, spec: string) => {
	const p = spec.startsWith('$lib') ? `src/lib${spec.slice(4)}` : spec.startsWith('.') ? posix.join(dirname(file), spec) : null;
	return p === null ? null : ([p, `${p}.ts`, `${p}/index.ts`].find((c) => c.endsWith('.ts') && existsSync(c)) ?? null);
};

/** What a file loads, the functions it declares (those exist before anything runs), and the names it reads while it loads. */
function look(file: string) {
	const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
	const loads = new Set<string>(), names = new Map<string, string>(), reads: Read[] = [], functions = new Set<string>();
	const walk = (n: ts.Node): void => {
		if (ts.isFunctionLike(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
		const p = n.parent, label = (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p)) && p.name === n;
		if (ts.isIdentifier(n) && names.has(n.text) && !label) reads.push({ name: n.text, from: names.get(n.text)!, line: src.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
		ts.forEachChild(n, walk);
	};
	for (const st of src.statements) {
		if (ts.isFunctionDeclaration(st)) { if (st.name) functions.add(st.name.text); continue; }
		const spec = (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier ? target(file, (st.moduleSpecifier as ts.StringLiteral).text) : null;
		if (ts.isExportDeclaration(st)) { if (spec && !st.isTypeOnly) loads.add(spec); continue; }
		if (!ts.isImportDeclaration(st)) { walk(st); continue; }
		const c = st.importClause;
		if (!spec || (c && c.phaseModifier === ts.SyntaxKind.TypeKeyword)) continue;
		const b = c?.namedBindings, got = [c?.name, ...(b ? (ts.isNamespaceImport(b) ? [b.name] : b.elements.filter((e) => !e.isTypeOnly).map((e) => e.name)) : [])].filter((x) => !!x);
		for (const x of got) names.set(x.text, spec);
		if (!c || got.length) loads.add(spec);
	}
	return { loads, reads, functions };
}

it('no file reads a name of a file that is waiting for it', () => {
	const all = new Map(files.map((f) => [f, look(f)]));
	expect(all.size).toBeGreaterThan(400);
	const reach = new Map<string, Set<string>>();
	const reached = (from: string) => {
		const had = reach.get(from);
		if (had) return had;
		const seen = new Set<string>(), next = [from];
		while (next.length) for (const d of all.get(next.pop()!)?.loads ?? []) if (!seen.has(d)) { seen.add(d); next.push(d); }
		reach.set(from, seen);
		return seen;
	};
	const early = [...all].flatMap(([f, a]) => a.reads.filter((r) => !all.get(r.from)?.functions.has(r.name) && reached(r.from).has(f)).map((r) => `${f}:${r.line} reads ${r.name} of ${r.from}`));
	expect(early, 'move the name to a file of its own that loads neither').toEqual([]);
});
