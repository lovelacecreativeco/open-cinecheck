// Writes three pages of the docs (Shared modules, Server modules, Shared components): what src/lib exports, read out of the code and the
// comments in it. Usage: node scripts/api-docs.ts   A test (tests/unit/docs.test.ts) fails when they are out of date.
// The docs' other pages about the code are written by hand, and the same test holds them to it. Where the docs are: docs-dir.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { filesUnder } from '../tests/docs-facts.ts';
import { DOCS, pageHead } from './docs-dir.ts';

const FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
/** A declaration longer than this is linked and not copied. */
const LONGEST = 40;
const clean = (t: string) => t.replaceAll('\r\n', '\n');

/** The words of a node's own TSDoc comment and its tags. */
function wordsOf(node: ts.Node): { text: string; params: [string, string][]; returns: string; throws: string[] } {
	const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc);
	const say = (c: string | ts.NodeArray<ts.JSDocComment> | undefined) => clean(ts.getTextOfJSDocComment(c) ?? '').replace(/^- /, '').trim();
	const out = { text: say(docs.at(-1)?.comment), params: [] as [string, string][], returns: '', throws: [] as string[] };
	for (const tag of docs.at(-1)?.tags ?? []) {
		if (ts.isJSDocParameterTag(tag)) out.params.push([tag.name.getText(), say(tag.comment)]);
		else if (ts.isJSDocReturnTag(tag)) out.returns = say(tag.comment);
		else if (ts.isJSDocThrowsTag(tag)) out.throws.push(say(tag.comment));
	}
	return out;
}

/** The comment a file starts with, when it is about the file and not about its first line of code. */
function introOf(file: string): string {
	const t = clean(readFileSync(file, 'utf8')), lines: string[] = [];
	for (const l of t.split('\n')) {
		if (!l.startsWith('//')) break;
		lines.push(l.replace(/^\/\/ ?/, ''));
	}
	return lines.join(' ').trim();
}

/** A page of the docs that is named becomes a link to it; anything else stays as it is. */
const asLink = (m: string) => (m === 'src/lib/plugin-api.md' ? `[${m}](/docs/developers/plugin-contract)` : m.startsWith('opencinecheck.com/') ? `[${m}](${m.slice('opencinecheck.com'.length)})` : m);
/** A file of the code, on the project's site. */
const SOURCE = 'https://github.com/lovelacecreativeco/open-cinecheck/blob/main/';

/** Escapes what Markdown would read in a comment: `<b>` would vanish. Code in backticks stays as it is, and a document
 *  that is named becomes a link to it. */
const inText = (t: string) => t.replace(/\n(?!\n|\s*[-*] )\s*/g, ' ').replace(/`[^`]*`|<(?=[a-zA-Z/!])|\*(?=\S)|opencinecheck\.com\/docs\/[\w/-]+(?:#[\w-]+)?|src\/lib\/plugin-api\.md/g, (m) => (m === '<' ? '&lt;' : m === '*' ? '\\*' : asLink(m)));

class Reader {
	program: ts.Program;
	checker: ts.TypeChecker;
	constructor(files: string[]) {
		this.program = ts.createProgram(files, {
			target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, skipLibCheck: true,
			noEmit: true, allowImportingTsExtensions: true, allowArbitraryExtensions: true, types: ['node'], paths: { '$lib/*': ['./src/lib/*'], '$plugins/*': ['./src/plugins/*'] }
		});
		this.checker = this.program.getTypeChecker();
	}
	/** A type in few words: an object without a name shows the names in it. */
	short(type: ts.Type, node: ts.Node, deep = 0): string {
		const full = this.checker.typeToString(type, node, FLAGS);
		if (full.length <= 90 || deep > 2) return full.length <= 160 ? full : 'object';
		const args = this.checker.isArrayType(type) || type.symbol?.name === 'Promise' ? this.checker.getTypeArguments(type as ts.TypeReference) : [];
		if (args.length === 1) {
			const inner = this.short(args[0], node, deep + 1);
			return type.symbol.name === 'Promise' ? `Promise<${inner}>` : / \| /.test(inner) && !inner.startsWith('{') ? `(${inner})[]` : `${inner}[]`;
		}
		// A constant's own words or list say less here than what kind of thing it is.
		if (type.flags & ts.TypeFlags.StringLike) return 'string';
		if (this.checker.isTupleType(type)) {
			const kinds = [...new Set(this.checker.getTypeArguments(type as ts.TypeReference).map((x) => {
				const names = x.flags & ts.TypeFlags.Object && !x.aliasSymbol && x.symbol?.name.startsWith('__') ? x.getProperties().map((p) => p.name) : [];
				return names.length ? `{ ${names.join(', ')} }` : this.short(this.checker.getBaseTypeOfLiteralType(x), node, deep + 1);
			}))];
			return kinds.length === 1 ? `${kinds[0]}[]` : `(${kinds.join(' | ')})[]`;
		}
		if (type.isUnion()) return [...new Set(type.types.map((x) => this.short(x, node, deep + 1)))].join(' | ');
		const names = type.getProperties().map((p) => p.name);
		return names.length ? `{ ${names.join(', ')} }` : 'object';
	}
	signature(name: string, f: ts.SignatureDeclaration): string {
		const params = f.parameters.map((p) => {
			const n = clean(p.name.getText()).replace(/\s+/g, ' '), type = p.type ? clean(p.type.getText()).replace(/\s+/g, ' ') : this.short(this.checker.getTypeAtLocation(p), p);
			return `${p.dotDotDotToken ? '...' : ''}${n}${p.questionToken || p.initializer ? '?' : ''}: ${type}`;
		});
		const s = this.checker.getSignatureFromDeclaration(f), back = f.type ? clean(f.type.getText()).replace(/\s+/g, ' ') : s ? this.short(this.checker.getReturnTypeOfSignature(s), f) : 'void';
		const generics = f.typeParameters?.length ? `<${f.typeParameters.map((g) => g.getText()).join(', ')}>` : '';
		return `${name}${generics}(${params.join(', ')}): ${back}`;
	}
	/** Everything a file exports, in its order, as Markdown. */
	exportsOf(file: string): string[] {
		const source = this.program.getSourceFile(file);
		if (!source) throw new Error(`${file} can’t be read.`);
		const out: string[] = [];
		for (const st of source.statements) {
			if (!(ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))) {
				if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
					const from = (st.moduleSpecifier as ts.StringLiteral).text;
					out.push(`Also passes on ${st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements.map((e) => `\`${e.name.text}\``).join(', ') : 'everything'} from \`${from}\`.`);
				}
				continue;
			}
			const w = wordsOf(st);
			const more = [...w.params.map(([n, t]) => `- \`${n}\`: ${inText(t)}`), ...(w.returns ? [`- Returns ${inText(w.returns)}`] : []), ...w.throws.map((t) => `- Throws ${inText(t)}`)];
			const block = (head: string) => out.push([`**\`${head}\`**${w.text ? `<br>\n${inText(w.text)}` : ''}`, ...(more.length ? [more.join('\n')] : [])].join('\n\n'));
			if (ts.isFunctionDeclaration(st)) block(this.signature(st.name?.text ?? 'default', st));
			else if (ts.isVariableStatement(st))
				for (const d of st.declarationList.declarations) {
					const f = d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) ? d.initializer : null;
					const name = d.name.getText(), value = d.initializer && clean(d.initializer.getText());
					if (f) block(this.signature(name, f));
					else block(value && value.length <= 60 && !value.includes('\n') && !value.includes('`') ? `${name} = ${value}` : `${name}: ${d.type ? clean(d.type.getText()).replace(/\s+/g, ' ') : this.short(this.checker.getTypeAtLocation(d), d)}`);
				}
			else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
				const code = clean(st.getText()).replace(/^export /, ''), rows = code.split('\n').length;
				block(`${ts.isInterfaceDeclaration(st) ? 'interface' : 'type'} ${st.name.text}`);
				if (rows <= LONGEST) out.push('```ts\n' + code.split('\n').map((l) => folded(l)).join('\n') + '\n```');
				else out.push(`Its ${rows} lines are in the file.`);
			} else if (ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) block(`${ts.isClassDeclaration(st) ? 'class' : 'enum'} ${st.name?.text}`);
		}
		return out;
	}
}

const WIDE = 100;
/** Where a line of code can break, outside its comments, words in quotes and brackets: the places of `|`, and of the
 *  widest `{ … }` with those of the `;` in it. */
function breaks(line: string): { bars: number[]; open: number; close: number; ends: number[] } {
	const bars: number[] = [], stack: Array<{ at: number; ends: number[] }> = [];
	let best = { open: -1, close: -1, ends: [] as number[] };
	/** The end of what starts here, or of the line when it goes on in the next one. */
	const past = (what: string, from: number) => (line.indexOf(what, from) + 1 || line.length + 1) + what.length - 2;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (line.startsWith('/*', i)) i = past('*/', i);
		else if (line.startsWith('//', i)) break;
		else if ("'\"`".includes(c)) i = past(c, i + 1);
		else if (line.startsWith('=>', i)) i++;
		else if ('{([<'.includes(c)) stack.push({ at: i, ends: [] });
		else if ('})]>'.includes(c)) {
			const s = stack.pop();
			if (s && c === '}' && i - s.at > best.close - best.open && s.ends.length) best = { open: s.at, close: i, ends: s.ends };
		} else if (c === ';') stack.at(-1)?.ends.push(i);
		else if (c === '|' && !stack.length) bars.push(i);
	}
	return { bars, ...best };
}
/** A line of a type too wide to read on a page, over several: one field, or one choice, on each. */
function folded(line: string): string {
	if (line.length <= WIDE || /^\s*(\*|\/\/)/.test(line)) return line;
	const pad = /^\s*/.exec(line)![0], deeper = pad + '  ', { bars, open, close, ends } = breaks(line);
	const cut = (s: string, at: number[]) => [...at, s.length].map((e, i) => s.slice(i ? at[i - 1] + 1 : 0, e).trim()).filter(Boolean);
	const start = /^\s*type [^=]+=/.exec(line)?.[0];
	if (start && bars.length) return [start, ...cut(line.slice(start.length).replace(/;$/, ''), bars.map((b) => b - start.length)).map((p) => folded(`${deeper}| ${p}`))].join('\n') + ';';
	if (open < 0) return line;
	// A comment before a field stands on its own line above it.
	const fields = cut(line.slice(open + 1, close), ends.map((e) => e - open - 1)).flatMap((p) => {
		const note = /^\/\*.*?\*\/\s*/.exec(p)?.[0] ?? '';
		return [...(note ? [deeper + note.trim()] : []), folded(`${deeper}${p.slice(note.length)};`)];
	});
	return [line.slice(0, open + 1), ...fields, pad + line.slice(close)].join('\n');
}

const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const first = (t: string) => /^(.*?[.!?])(\s+[A-Z“"`]|$)/s.exec(t)?.[1] ?? t;

/** What a search engine shows under each page's title. */
const ABOUT: Record<string, string> = {
	'Shared modules': 'What src/lib exports, for the server and the browser alike.',
	'Server modules': 'What src/lib/server exports: the database, the rules and the jobs.',
	'Shared components': 'What the pages are made of, one component at a time.'
};

function modulePage(reader: Reader, title: string, lead: string, dir: string, files: string[]): string {
	const rows = files.map((f) => ({ f, name: f.replace(`${dir}/`, ''), intro: introOf(f), items: reader.exportsOf(f) })).filter((x) => x.items.length);
	return [
		pageHead(title, ABOUT[title]).trimEnd(), lead,
		'Written by `node scripts/api-docs.ts` from the code and the comments in it: change those, not this page. A type in short form, like `{ id, name }`, gives the names in an object whose type has no name of its own.',
		'| File | What it is |\n| --- | --- |\n' + rows.map((r) => `| [\`${r.name}\`](#${slug(r.name)}) | ${inText(first(r.intro)).replaceAll('|', '\\|')} |`).join('\n'),
		...rows.flatMap((r) => [`## \`${r.name}\``, `[Source](${SOURCE}${r.f}). ${inText(r.intro)}`.trim(), ...r.items])
	].join('\n\n') + '\n';
}

/** A component's header: the `@component` comment its file starts with. */
export const headerOf = (file: string): string | null => /^\s*<!--\s*@component\s*\n([\s\S]*?)-->/.exec(clean(readFileSync(file, 'utf8')))?.[1].replace(/^\t/gm, '').trim() ?? null;

function componentPage(files: string[]): string {
	const name = (f: string) => f.replace('src/lib/components/', '');
	// A document that is named becomes a link to it, but not in an example.
	const linked = (t: string) => t.replace(/```[\s\S]*?```|`[^`]*`|opencinecheck\.com\/docs\/[\w/-]+(?:#[\w-]+)?|src\/lib\/plugin-api\.md/g, asLink);
	return [
		pageHead('Shared components', ABOUT['Shared components']).trimEnd(),
		'What the pages are made of. Import one from `$lib/components/…`. A new page uses these before anything new is drawn: they carry the keyboard, the phone and the dark look with them. [DESIGN.md](' + SOURCE + 'DESIGN.md) says how they should look together.',
		'Written by `node scripts/api-docs.ts` from the comment each component starts with: change that, not this page.',
		'| Component | What it is |\n| --- | --- |\n' + files.map((f) => `| [\`${name(f)}\`](#${slug(name(f))}) | ${linked(first((headerOf(f) ?? '').split('\n\n')[0].replace(/\n/g, ' '))).replaceAll('|', '\\|')} |`).join('\n'),
		...files.flatMap((f) => [`## \`${name(f)}\``, `[Source](${SOURCE}${f})`, linked(headerOf(f) ?? '')])
	].join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/** The three pages as the code has them now: where each is in the docs, to its text. */
export function pages(): Map<string, string> {
	const all = filesUnder('src/lib').filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
	const reader = new Reader(all);
	const shared = all.filter((f) => !f.startsWith('src/lib/server/')), server = all.filter((f) => f.startsWith('src/lib/server/'));
	return new Map([
		['developers/code/modules.md', modulePage(reader, 'Shared modules', 'What `src/lib` exports. These files run on the server and in the browser alike, so nothing in them reads the database or a secret. The ones only the server may load are in [Server modules](/docs/developers/code/server-modules); what a page is drawn with is in [Shared components](/docs/developers/code/components). `now` means the same in every function: the time to reckon with, which is this moment when it is left out.', 'src/lib', shared)],
		['developers/code/server-modules.md', modulePage(reader, 'Server modules', 'What `src/lib/server` exports. SvelteKit refuses to send these files to a browser.\n\nThree names mean the same in every function, so the comments don\'t explain them again:\n\n- `s` is the store: the transaction you are in. Leave it out to use the database itself.\n- `now` is the time to reckon with. Leave it out for this moment.\n- `staffId` is who is doing it, for the audit log. It is null when nobody is signed in (a public page, a job).', 'src/lib/server', server)],
		['developers/code/components.md', componentPage(filesUnder('src/lib/components').filter((f) => f.endsWith('.svelte')))]
	]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (!DOCS) throw new Error('The docs’ repository isn’t beside this one. Say where it is with DOCS_DIR.');
	for (const [file, text] of pages()) {
		writeFileSync(join(DOCS, file), text);
		console.log(`wrote ${file}, ${text.split('\n').length} lines`);
	}
}
