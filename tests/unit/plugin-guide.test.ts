// src/lib/plugin-api.md says in tables what a hook is told, what a plugin can ask of the core and of other plugins, and what
// comes back. This holds them to the code: nothing left out, nothing made up, and every name is one the code has.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(f, 'utf8');
const guide = read('src/lib/plugin-api.md');
/** The words of one `## ` section of the guide. */
const section = (title: string) => {
	const at = guide.indexOf(`\n## ${title}`);
	expect(at, title).toBeGreaterThan(0);
	return guide.slice(at + 1, guide.indexOf('\n## ', at + 1));
};
const tree = (f: string) => ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true);
const ticks = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

const known = new Map<string, Map<string, string>>();
/** Every service of a plugin with the code that answers it. */
function services(id: string): Map<string, string> {
	if (known.has(id)) return known.get(id)!;
	const files = readdirSync(`src/plugins/${id}`).filter((f) => f.endsWith('.ts')).map((f) => tree(`src/plugins/${id}/${f}`));
	const main = files.find((f) => f.fileName.endsWith('/index.ts'))!;
	// A plugin that is only its own half of a shared one (the chat alerts) offers what that file says.
	const shared = /^import \{[^}]*\} from '\.\.\/(chat-alerts)\.ts';$/m.exec(main.text);
	if (shared) files.push(tree(`src/plugins/${shared[1]}.ts`));
	const fns = new Map<string, string>(), out = new Map<string, string>();
	for (const f of files)
		for (const s of f.statements) {
			if (ts.isFunctionDeclaration(s) && s.name) fns.set(s.name.text, s.getText());
			if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (d.initializer && ts.isArrowFunction(d.initializer)) fns.set(d.name.getText(), d.getText());
		}
	const look = (n: ts.Node) => {
		if (ts.isPropertyAssignment(n) && n.name.getText() === 'provides' && ts.isObjectLiteralExpression(n.initializer))
			for (const p of n.initializer.properties) {
				const own = p.getText();
				// With the functions it hands its arguments to, and the ones those hand them to.
				const calls = new Set<string>();
				const follow = (text: string) => { for (const m of text.matchAll(/\b(\w+)\b/g)) if (fns.has(m[1]) && !calls.has(m[1])) { calls.add(m[1]); follow(fns.get(m[1])!); } };
				follow(own);
				out.set(p.name!.getText(), [own, ...[...calls].map((c) => fns.get(c)!)].join('\n'));
			}
		ts.forEachChild(n, look);
	};
	look(shared ? files[files.length - 1] : main);
	known.set(id, out);
	return out;
}

const api = tree('src/lib/plugin-api.ts').statements.filter((s): s is ts.InterfaceDeclaration | ts.TypeAliasDeclaration => ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s));
const named = (name: string) => api.find((s) => s.name.text === name);
/** The code of a type with that of every type of ours it names. */
function shape(text: string, seen = new Set<string>()): string {
	for (const [n] of text.matchAll(/\b[A-Z]\w+\b/g)) if (n !== 'CoreApi' && !seen.has(n) && named(n)) { seen.add(n); shape(named(n)!.getText(), seen); }
	return [text, ...[...seen].map((n) => named(n)!.getText())].join('\n');
}
const core = () => (named('CoreApi') as ts.InterfaceDeclaration).members;

describe('the plugin guide', () => {
	it('says what each hook is told, field for field', () => {
		const hooks = api.map((s) => s.getText()).join('\n');
		const rows = [...section('The interface').matchAll(/^\| (.*?) \((\w+)\) \| (.*) \|$/gm)];
		expect(rows.length).toBeGreaterThan(10);
		for (const [, who, type, fields] of rows) {
			expect(ticks(fields), type).toEqual((named(type) as ts.InterfaceDeclaration).members.map((m) => m.name!.getText() + (m.questionToken ? '?' : '')));
			for (const h of ticks(who)) expect(hooks, h).toMatch(new RegExp(`\\b${h}\\?\\(ctx: (?:Hook|Staff)Context[^,]*, e: ${type}\\)`));
		}
		// Every event of ours a hook gets is in the table; the payment one is in its own section.
		const told = new Set([...hooks.matchAll(/\(ctx: (?:Hook|Staff)Context[^,]*, e: (\w+)\)/g)].map((m) => m[1]));
		expect([...told].filter((t) => !rows.some((r) => r[2] === t))).toEqual(['PaymentEvent']);
	});

	it('says what comes back from ctx.core in names the answer has', () => {
		const rows = [...section('What a plugin can ask the core').matchAll(/^\| (`\w+`(?:, `\w+`)*) \| (.*) \|$/gm)];
		expect(rows.length).toBeGreaterThan(30);
		const wrong = rows.flatMap(([, calls, answer]) => ticks(calls).flatMap((c) => {
			const m = core().find((x) => x.name!.getText() === c);
			if (!m) return [`${c} is not a call`];
			const text = shape(m.getText().slice(m.getText().indexOf('Promise<')));
			return [...answer.matchAll(/\{ ([^}]*) \}/g)].flatMap((x) => x[1].split(', ')).filter((n) => !new RegExp(`\\b${n}(\\??:|')`).test(text)).map((n) => `${c}: ${n}`);
		}));
		expect(wrong).toEqual([]);
	});

	it('lists every call of ctx.core, and none that is not there', () => {
		const real = core().map((m) => m.name!.getText() + (m.questionToken ? '?' : ''));
		const rows = section('What a plugin can ask the core').split('\n').filter((l) => l.startsWith('| `'));
		const said = new Set(rows.flatMap((l) => ticks(l.split(' | ')[0])).map((c) => c.match(/^(\w+\??)[.(]/)?.[1]).filter((c): c is string => !!c));
		expect(real.length).toBeGreaterThan(60);
		expect(real.filter((n) => !said.has(n)), 'not in the guide').toEqual([]);
		expect([...said].filter((n) => !real.includes(n)), 'not in the code').toEqual([]);
	});

	it('lists every service a plugin offers, with arguments the service reads', () => {
		const said = new Map<string, string[]>(), wrong: string[] = [];
		for (const [, id, names, args = ''] of section('Services plugins offer each other').matchAll(/^\| \*\*([a-z-]+)\*\* (.*?)(?: \((.*)\))? \| .*\|$/gm)) {
			const code = services(id);
			said.set(id, [...(said.get(id) ?? []), ...ticks(names)]);
			for (const a of ticks(args)) {
				const arg = a.replace('?', '');
				if (!ticks(names).some((n) => new RegExp(`\\b${arg}\\b`).test(code.get(n) ?? ''))) wrong.push(`${id}.${names}: ${arg}`);
			}
		}
		const real = readdirSync('src/plugins').filter((d) => existsSync(`src/plugins/${d}/index.ts`)).map((d) => [d, [...services(d).keys()]] as const).filter(([, s]) => s.length);
		expect(wrong).toEqual([]);
		expect(Object.fromEntries([...said].map(([p, s]) => [p, [...s].sort()]))).toEqual(Object.fromEntries(real.map(([p, s]) => [p, [...s].sort()])));
	});
});
