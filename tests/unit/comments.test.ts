// The code says what it is for: every export of src/lib, src/routes and the hook has a comment, one that throws says
// what, a long one says what goes in and what comes back, and every component starts with its props
// (scripts/api-docs.ts makes the reference pages out of these).
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { headerOf } from '../../scripts/api-docs.ts';
import { filesUnder } from '../docs-facts.ts';

const source = (f: string, text = readFileSync(f, 'utf8')) => ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
const exported = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
/** The comment written for this statement, if there is one. */
const comment = (n: ts.Node, text: string) => (ts.getLeadingCommentRanges(text, n.getFullStart()) ?? []).map((c) => text.slice(c.pos, c.end)).filter((c) => c.startsWith('/**')).at(-1) ?? null;
const nameOf = (n: ts.Node) => (ts.isVariableStatement(n) ? n.declarationList.declarations.map((d) => d.name.getText()).join(', ') : (n as ts.DeclarationStatement).name?.getText() ?? '?');
/** What it throws itself: an error(), a redirect() or a new Error that no try of its own catches. Passing on what it caught doesn't count. */
function throws(n: ts.Node): boolean {
	let found = false;
	const walk = (x: ts.Node, caught: boolean): void => {
		if (ts.isTryStatement(x)) {
			walk(x.tryBlock, caught || !!x.catchClause);
			if (x.catchClause) walk(x.catchClause, caught);
			if (x.finallyBlock) walk(x.finallyBlock, caught);
			return;
		}
		if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === 'catch') return walk(x.expression.expression, true);
		if (!caught && ts.isThrowStatement(x) && ts.isNewExpression(x.expression)) found = true;
		if (!caught && ts.isCallExpression(x) && ts.isIdentifier(x.expression) && ['error', 'redirect'].includes(x.expression.text)) found = true;
		ts.forEachChild(x, (c) => walk(c, caught));
	};
	walk(n, false);
	return found;
}

const files = [...filesUnder('src/lib'), ...filesUnder('src/routes'), ...filesUnder('src/params'), 'src/hooks.server.ts'].filter((f) => (f.endsWith('.ts') && !f.endsWith('.d.ts')) || f.endsWith('.svelte'));
const all = files.flatMap((f) => {
	const whole = readFileSync(f, 'utf8').replaceAll('\r\n', '\n');
	// Of a component, what its module script exports.
	const text = f.endsWith('.svelte') ? (/<script[^>]*\bmodule\b[^>]*>([\s\S]*?)<\/script>/.exec(whole)?.[1] ?? '') : whole;
	return source(f, text).statements.filter((n) => exported(n) && !ts.isExportDeclaration(n)).map((n) => ({ at: `${f} ${nameOf(n)}`, node: n, says: comment(n, text), actions: nameOf(n) === 'actions' }));
});

it('every export has a comment that says what it is for', () => {
	expect(all.length).toBeGreaterThan(1000);
	expect(all.filter((x) => !x.says).map((x) => x.at)).toEqual([]);
});

it('every shared file starts with a line that says what it is', () => {
	expect(filesUnder('src/lib').filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && /^export /m.test(readFileSync(f, 'utf8')) && !/^\/\/ \S/.test(readFileSync(f, 'utf8')))).toEqual([]);
});

it('what throws says so', () => {
	expect(all.filter((x) => x.says && !x.actions && (ts.isFunctionDeclaration(x.node) || ts.isVariableStatement(x.node)) && throws(x.node) && !x.says.includes('@throws')).map((x) => x.at)).toEqual([]);
});

/** A function this long has more to it than its name and types say. */
const LONG = 15;
/** Named the same everywhere and explained once, at the top of opencinecheck.com/docs/developers/code/server-modules. */
const KNOWN = ['s', 'now', 'staffId'];
it('a long shared function says what each parameter is and what comes back', () => {
	const functions = all
		.filter((x) => x.at.startsWith('src/lib/'))
		.flatMap((x) => {
			if (ts.isFunctionDeclaration(x.node)) return [{ ...x, fn: x.node as ts.FunctionLikeDeclaration }];
			if (!ts.isVariableStatement(x.node)) return [];
			return x.node.declarationList.declarations.flatMap((d) => (d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) ? [{ ...x, fn: d.initializer as ts.FunctionLikeDeclaration }] : []));
		})
		.filter((x) => (x.fn.body?.getText().split('\n').length ?? 0) >= LONG);
	expect(functions.length).toBeGreaterThan(150);
	const missing = functions.flatMap(({ at, fn, says }) => {
		// One taken apart where it comes in has no name of its own: its `@param` may call it anything.
		const names = fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '\\w+')).filter((n) => !KNOWN.includes(n));
		const lost = names.filter((n) => !new RegExp(`@param ${n} \\S`).test(says ?? ''));
		// Nothing comes back: said by its type, or there is no `return` with a value in it.
		let answers = false;
		const walk = (n: ts.Node): void => {
			if (ts.isReturnStatement(n) && n.expression) answers = true;
			if (!ts.isFunctionLike(n)) ts.forEachChild(n, walk);
		};
		ts.forEachChild(fn.body!, walk);
		return [...lost.map((n) => `${at}: @param ${n}`), ...(answers && !/@returns \S/.test(says ?? '') ? [`${at}: @returns`] : [])];
	});
	expect(missing).toEqual([]);
});

const components = filesUnder('src/lib/components').filter((f) => f.endsWith('.svelte'));
it('every component starts with what it is for, each of its props and an example', () => {
	const missing = components.flatMap((f) => {
		const head = headerOf(f);
		if (!head) return [`${f}: no header`];
		const code = [...readFileSync(f, 'utf8').matchAll(/<script(?![^>]*module)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
		const props: string[] = [];
		const walk = (n: ts.Node): void => {
			if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer?.getText().startsWith('$props('))
				props.push(...n.name.elements.filter((e) => !e.dotDotDotToken).map((e) => (e.propertyName ?? e.name).getText()));
			ts.forEachChild(n, walk);
		};
		walk(source('x.ts', code));
		const out = props.filter((p) => !head.includes(`\n| \`${p}\``)).map((p) => `${f}: ${p} isn’t in the header`);
		return /```svelte\n[\s\S]*?</.test(head) ? out : [...out, `${f}: no example`];
	});
	expect(missing).toEqual([]);
});

/** Every name a value of this type has in it, three levels down, with the words it can be. */
function namesIn(checker: ts.TypeChecker, type: ts.Type, deep = 0, seen = new Set<ts.Type>()): string[] {
	if (seen.has(type) || deep > 3) return [];
	seen.add(type);
	const t = checker.getAwaitedType(type) ?? type;
	return (t.isUnionOrIntersection() ? t.types : [t]).flatMap((p) => {
		const inside = (list: readonly ts.Type[]) => list.flatMap((x) => namesIn(checker, x, deep + 1, seen));
		if (p.isStringLiteral()) return [p.value];
		if (checker.isArrayType(p) || checker.isTupleType(p) || ['Map', 'Set'].includes(p.symbol?.name)) return inside(checker.getTypeArguments(p as ts.TypeReference));
		const index = p.getStringIndexType() ?? p.getNumberIndexType();
		return [...inside([...(p.aliasTypeArguments ?? []), ...(index ? [index] : [])]), ...p.getProperties().flatMap((s) => [s.name, ...(s.valueDeclaration ? inside([checker.getTypeOfSymbolAtLocation(s, s.valueDeclaration)]) : [])])];
	});
}
it('what a function says it answers with is in what it answers with', () => {
	const at = filesUnder('src/lib').filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
	const config = ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.json', ts.sys.readFile).config, ts.sys, '.');
	const program = ts.createProgram(at, { ...config.options, noEmit: true, skipLibCheck: true }), checker = program.getTypeChecker();
	let looked = 0;
	const wrong = at.flatMap((f) => program.getSourceFile(f)!.statements.flatMap((n) => {
		const fn = ts.isFunctionDeclaration(n) ? n : ts.isVariableStatement(n) ? n.declarationList.declarations[0].initializer : null;
		const says = ts.getJSDocTags(n).filter(ts.isJSDocReturnTag).map((d) => ts.getTextOfJSDocComment(d.comment) ?? '').join(' ');
		if (!says || !fn || !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return [];
		looked++;
		// `core` is what a plugin calls the whole answer of coreFor. A function that a comment points at is one the file has.
		const functions = [...program.getSourceFile(f)!.text.matchAll(/\bfunction (\w+)/g)].map((m) => m[1]);
		const has = new Set([...functions, 'core', ...namesIn(checker, checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(fn)!)), ...fn.parameters.flatMap((p) => p.name.getText().match(/\w+/g) ?? []), 'null', 'true', 'false', 'undefined']);
		return [...says.matchAll(/`([A-Za-z_][\w.]*)`/g)].map((m) => m[1].split('.').pop()!).filter((x) => !has.has(x)).map((x) => `${f} ${nameOf(n)}: ${x}`);
	}));
	expect(looked).toBeGreaterThan(150);
	expect(wrong).toEqual([]);
});
