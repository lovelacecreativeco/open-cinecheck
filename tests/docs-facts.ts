// What the documents in docs/ must agree with, read out of the code by the TypeScript parser, so a page can't keep an
// address, a form's field or a setting that is gone, or miss one that is new (docs.test.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** Every file under a folder, with forward slashes. */
export const filesUnder = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name).replaceAll('\\', '/')])).sort();

export const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

/** The address a route file answers: src/routes/admin/items/[id]/+page.server.ts is /admin/items/[id]. */
export const addressOf = (file: string): string => '/' + file.replace(/^src\/routes\/?/, '').replace(/\/?\+[^/]*$/, '');

export interface ActionFacts {
	address: string;
	/** The part after `?/`; `default` has none. */
	name: string;
	/** The form's fields read by name in the action itself. */
	fields: string[];
	/** The functions the whole form is handed to, which read more fields. */
	handsFormTo: string[];
	permissions: string[];
	/** The statuses of fail(), error() and redirect(). */
	refuses: number[];
	redirects: string[];
}
export interface HandlerFacts { address: string; methods: string[] }

/** A form itself: a name it was put in, or `(await request.formData())` on the spot. */
const isForm = (n: ts.Node | undefined, forms: Set<string>): boolean => !!n && ((ts.isIdentifier(n) && forms.has(n.text)) || /^\(?await \w*\.?request\.formData\(\)\)?$/.test(n.getText()));
const literal = (n: ts.Node | undefined): string | null => (n && ts.isStringLiteralLike(n) ? n.text : null);

function readAction(address: string, name: string, body: ts.Node, helpers: Map<string, ts.Node>): ActionFacts {
	const a = { fields: new Set<string>(), hands: new Set<string>(), perms: new Set<string>(), refuses: new Set<number>(), redirects: new Set<string>() };
	const forms = new Set<string>(), seen = new Set<string>();
	const visit = (n: ts.Node): void => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && /\.formData\(\)/.test(n.initializer.getText())) forms.add(n.name.text);
		if (ts.isCallExpression(n)) {
			const callee = n.expression.getText(), args = n.arguments;
			const at = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
			if (['get', 'getAll', 'has'].includes(at) && ts.isPropertyAccessExpression(n.expression) && isForm(n.expression.expression, forms)) {
				const f = literal(args[0]);
				if (f) a.fields.add(f);
			}
			const formAt = args.findIndex((x) => isForm(x, forms));
			if (formAt >= 0) {
				const f = literal(args[formAt + 1]);
				if (['text', 'int'].includes(callee) && f) a.fields.add(f);
				else if (callee !== 'String') a.hands.add(callee);
			}
			// The shared guard for what only an administrator may do (roles.ts) answers with 403.
			if (callee === 'adminOnly') a.refuses.add(403);
			if (/^require\w*Perm/.test(callee)) a.perms.add(literal(args[1]) ?? args[1]?.getText() ?? '');
			if (['fail', 'error', 'redirect'].includes(callee) && args[0] && ts.isNumericLiteral(args[0])) {
				if (callee === 'redirect') a.redirects.add(args[1]?.getText() ?? '');
				else a.refuses.add(Number(args[0].text));
			}
			// A helper of the same file: what it reads is read by the action.
			const own = helpers.get(callee);
			if (own && !seen.has(callee)) {
				seen.add(callee);
				const params = (own as ts.FunctionLikeDeclaration).parameters ?? [];
				args.forEach((x, i) => { if (isForm(x, forms) && params[i]) forms.add(params[i].name.getText()); });
				visit(own);
				a.hands.delete(callee);
			}
		}
		ts.forEachChild(n, visit);
	};
	visit(body);
	return { address, name, fields: [...a.fields].sort(), handsFormTo: [...a.hands].filter((h) => !helpers.has(h)).sort(), permissions: [...a.perms].sort(), refuses: [...a.refuses].sort(), redirects: [...a.redirects].sort() };
}

/** The functions a file declares, by name. */
function helpersOf(src: ts.SourceFile): Map<string, ts.Node> {
	const m = new Map<string, ts.Node>();
	for (const s of src.statements) {
		if (ts.isFunctionDeclaration(s) && s.name) m.set(s.name.text, s);
		if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer && ts.isFunctionLike(d.initializer)) m.set(d.name.text, d.initializer);
	}
	return m;
}

/** The actions of `...name(…)`: the object a function of another file hands back, found by its import. */
function shared(address: string, x: ts.Expression, from: ts.SourceFile): ActionFacts[] {
	const name = (ts.isCallExpression(x) ? x.expression : x).getText();
	const own = from.statements.find((s) => ts.isVariableStatement(s) && s.declarationList.declarations[0].name.getText() === name);
	const at = from.statements.find((s) => ts.isImportDeclaration(s) && s.importClause?.getText().includes(name)) as ts.ImportDeclaration | undefined;
	const src = own ? from : parse((at!.moduleSpecifier as ts.StringLiteral).text.replace('$lib', 'src/lib') + '.ts');
	const helpers = helpersOf(src), found: ActionFacts[] = [];
	const root = own ?? src.statements.find((s) => (ts.isFunctionDeclaration(s) ? s.name?.text === name : ts.isVariableStatement(s) && s.declarationList.declarations[0].name.getText() === name));
	const visit = (n: ts.Node): void => {
		if ((ts.isPropertyAssignment(n) && ts.isArrowFunction(n.initializer)) || ts.isMethodDeclaration(n)) {
			if (/request|event|: Ev\b/.test(n.getText().slice(0, 120))) return void found.push(readAction(address, n.name.getText(), n, helpers));
		}
		ts.forEachChild(n, visit);
	};
	if (root) visit(root);
	if (!found.length) throw new Error(`${address}: the shared actions ${name} weren’t found`);
	return found;
}

/** Every form action of the core's pages. */
export function actions(): ActionFacts[] {
	const out: ActionFacts[] = [];
	for (const file of filesUnder('src/routes').filter((f) => f.endsWith('+page.server.ts'))) {
		const src = parse(file), helpers = helpersOf(src);
		for (const s of src.statements) {
			if (!ts.isVariableStatement(s)) continue;
			for (const d of s.declarationList.declarations) {
				if (d.name.getText() !== 'actions' || !d.initializer) continue;
				let o: ts.Expression = d.initializer;
				while (ts.isSatisfiesExpression(o) || ts.isAsExpression(o) || ts.isParenthesizedExpression(o)) o = o.expression;
				if (!ts.isObjectLiteralExpression(o)) throw new Error(`${file}: its actions aren’t a plain list`);
				for (const p of o.properties) {
					if (ts.isSpreadAssignment(p)) {
						// The plugin page: one action for each name its plugins use, listed with the plugins.
						if (/^Object\.fromEntries/.test(p.expression.getText())) continue;
						out.push(...shared(addressOf(file), p.expression, src));
						continue;
					}
					const name = p.name?.getText().replace(/^['"]|['"]$/g, '') ?? '…';
					const own = ts.isShorthandPropertyAssignment(p) ? helpers.get(name) : undefined;
					out.push(readAction(addressOf(file), name, own ?? p, helpers));
				}
			}
		}
	}
	return out;
}

/** Every +server.ts with the methods it answers. */
export const handlers = (): HandlerFacts[] =>
	filesUnder('src/routes').filter((f) => f.endsWith('+server.ts')).map((f) => ({
		address: addressOf(f),
		methods: parse(f).statements.flatMap((s) => (ts.isVariableStatement(s) ? s.declarationList.declarations.map((d) => d.name.getText()) : ts.isFunctionDeclaration(s) ? [s.name!.text] : ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause) ? s.exportClause.elements.map((e) => e.name.text) : [])).filter((n) => /^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|fallback)$/.test(n)).sort()
	}));

/** Every page and layout that loads something on the server. */
export const loads = (): string[] =>
	filesUnder('src/routes').filter((f) => /\+(page|layout)\.server\.ts$/.test(f)).filter((f) => parse(f).statements.some((s) => (ts.isVariableStatement(s) ? s.declarationList.declarations.some((d) => d.name.getText() === 'load') : ts.isFunctionDeclaration(s) && s.name?.text === 'load'))).map((f) => (f.includes('+layout') ? `${addressOf(f)} (layout)` : addressOf(f)));

/** What each load hands its page, by name. A return that isn't a plain list of names is left out. */
export function loadGives(): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const f of filesUnder('src/routes').filter((x) => /\+(page|layout)\.server\.ts$/.test(x))) {
		const src = parse(f), names = new Set<string>();
		const visit = (n: ts.Node, top: ts.Node): void => {
			if (n !== top && ts.isFunctionLike(n)) return; // a function inside returns its own
			if (ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression)) for (const p of n.expression.properties) if (p.name) names.add(p.name.getText());
			ts.forEachChild(n, (c) => visit(c, top));
		};
		const load = helpersOf(src).get('load');
		if (load) {
			visit(load, load);
			out.set(f.includes('+layout') ? `${addressOf(f)} (layout)` : addressOf(f), [...names].sort());
		}
	}
	return out;
}

export interface AnswerFacts {
	address: string;
	name: string;
	/** The names in what it answers, and those inside each. */
	top: Set<string>;
	inner: Map<string, Set<string>>;
	/** Every name in the file: the checker folds an answer with a field more into the one without it. */
	words: Set<string>;
}
/** What each form action answers, as the type checker sees it. */
export function actionAnswers(): AnswerFacts[] {
	const files = filesUnder('src/routes').filter((f) => f.endsWith('+page.server.ts'));
	const config = ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.json', ts.sys.readFile).config, ts.sys, '.');
	const program = ts.createProgram(files, { ...config.options, noEmit: true, skipLibCheck: true }), checker = program.getTypeChecker();
	const parts = (t: ts.Type) => (t.isUnion() ? t.types : [t]).filter((x) => x.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection));
	const plain = (t: ts.Type) => !checker.isArrayType(t) && !t.getCallSignatures().length && !t.getStringIndexType();
	return files.flatMap((file) => program.getSourceFile(file)!.statements.flatMap((s) => {
		if (!ts.isVariableStatement(s) || s.declarationList.declarations[0].name.getText() !== 'actions') return [];
		const words = new Set(program.getSourceFile(file)!.text.match(/[A-Za-z_]\w*/g));
		return checker.getTypeAtLocation(s.declarationList.declarations[0].name).getProperties().flatMap((p) => {
			const call = checker.getTypeOfSymbol(p).getCallSignatures()[0];
			if (!call) return [];
			const back = checker.getReturnTypeOfSignature(call), top = new Set<string>(), inner = new Map<string, Set<string>>();
			for (const one of parts(checker.getAwaitedType(back) ?? back)) {
				const data = one.symbol?.name === 'ActionFailure' ? checker.getTypeOfSymbol(one.getProperty('data')!) : one;
				for (const field of parts(data).flatMap((x) => x.getProperties())) {
					top.add(field.name);
					for (const n of parts(checker.getTypeOfSymbol(field)).filter(plain).flatMap((x) => x.getProperties())) inner.set(field.name, (inner.get(field.name) ?? new Set()).add(n.name));
				}
			}
			return [{ address: addressOf(file), name: p.name, top, inner, words }];
		});
	}));
}

/** The names in a shape as the pages write one, `{ ok, scan: { message, at? } }`, each with those inside it. */
export function namesOf(shape: string): Map<string, string[]> {
	const out = new Map<string, string[]>();
	let deep = 0, last = '';
	for (const [, open, close, name] of shape.slice(1, -1).matchAll(/(\{)|(\})|'[^']*'|\b([A-Za-z_]\w*)\b\??(?!')/g)) {
		if (open) deep++;
		else if (close) deep--;
		else if (name && deep === 0 && !['true', 'false'].includes(name)) out.set((last = name), out.get(name) ?? []);
		else if (name && deep === 1) out.get(last)!.push(name);
	}
	return out;
}
