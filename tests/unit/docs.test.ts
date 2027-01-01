// The documents keep up with the code: every link opens, every picture is used, and every address, action, form field,
// permission, setting and command they name is there. The facts are read out of the code (docs-facts.ts).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { OWN_GUARD, routePermission } from '../../src/lib/permissions.ts';
import { ROUTES } from '../../src/lib/operations/routes.ts';
import { PLUGINS } from '../../src/plugins/registry.ts';
import { pages } from '../../scripts/api-docs.ts';
import { actionAnswers, actions, filesUnder, handlers, loadGives, loads, namesOf } from '../docs-facts.ts';

const PAGES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', ...filesUnder('docs').filter((f) => f.endsWith('.md'))];
const read = new Map(PAGES.map((f) => [f, readFileSync(f, 'utf8').replaceAll('\r\n', '\n')]));
/** A page without what stands in code: a link in an example isn't a link. */
const prose = (t: string) => t.replace(/^( *)```[\s\S]*?^\1```$/gm, '').replace(/`[^`\n]*`/g, (c) => ' '.repeat(c.length));
/** The name GitHub gives a heading's link. */
const slug = (h: string) => h.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
function anchors(file: string): Set<string> {
	const seen = new Map<string, number>(), out = new Set<string>();
	for (const [, h] of (read.get(file) ?? readFileSync(file, 'utf8')).replace(/^( *)```[\s\S]*?^\1```$/gm, '').matchAll(/^#{1,6} +(.+?) *$/gm)) {
		const s = slug(h), n = seen.get(s) ?? 0;
		seen.set(s, n + 1);
		out.add(n ? `${s}-${n}` : s);
	}
	return out;
}
const links = [...read].flatMap(([file, t]) => [...prose(t).matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)].map((m) => ({ file, to: m[1] ?? m[2] })));

describe('what the documents point at', () => {
	it('every number in a picture is explained beside it', () => {
		// The picture script draws them: `marks` of each picture, in order.
		const script = ts.createSourceFile('s', readFileSync('scripts/capture-docs-screenshots.ts', 'utf8'), ts.ScriptTarget.Latest, true);
		const sets = new Map<string, number>(), dots = new Map<string, number>();
		const count = (e: ts.Expression | undefined): number => !e ? 0 : ts.isIdentifier(e) ? (sets.get(e.text) ?? 0) : ts.isObjectLiteralExpression(e)
			? e.properties.reduce((n, p) => ts.isPropertyAssignment(p) && p.name.getText() === 'marks' && ts.isArrayLiteralExpression(p.initializer) ? p.initializer.elements.length : ts.isSpreadAssignment(p) ? count(p.expression) : n, 0) : 0;
		const look = (n: ts.Node) => {
			if (ts.isVariableDeclaration(n) && n.initializer) sets.set(n.name.getText(), count(n.initializer));
			if (ts.isCallExpression(n) && /^(take|lightAndDark)$/.test(n.expression.getText())) {
				const name = n.arguments[1].getText().replace(/['"`]|\$\{\w+\}/g, '');
				// Today is taken at both sizes in one loop, so its name stands in a variable.
				dots.set(name === 'name' ? (dots.has('02-today') ? '' : '02-today') : name, count(n.arguments[2]));
			}
			ts.forEachChild(n, look);
		};
		look(script);
		expect([...dots.values()].filter((n) => n > 0).length).toBeGreaterThan(12);
		const silent = [...read].flatMap(([file, t]) => t.split(/\n(?=#)/).flatMap((part) =>
			[...part.matchAll(/(?:src="|\]\()[^")]*screenshots\/([\w-]+)\.webp/g)].flatMap((m) =>
				Array.from({ length: dots.get(m[1]) ?? 0 }, (_, i) => i + 1).filter((n) => !part.includes(`(${n})`) && !part.includes(`**${n}**`)).map((n) => `${file}: ${m[1]} (${n})`))));
		expect(silent).toEqual([]);
	});

	it('every name of something in the code is one the code has', () => {
		const code = ['src', 'scripts', 'tests', 'migrations', 'examples', 'verify'].flatMap(filesUnder).filter((f) => /\.(ts|mjs|js|svelte|sql|css|html|json|txt|csv)$/.test(f))
			.concat('start.mjs', 'compose.yaml', 'Dockerfile', 'svelte.config.js', 'vite.config.ts', 'playwright.config.ts', 'package.json', 'tsconfig.json', '.env.example', '.github/workflows/test.yml')
			.filter((f) => f !== 'tests/unit/docs.test.ts').map((f) => readFileSync(f, 'utf8'));
		// Whole and as written: `payChoice` is not a name because the code has `payChoices`.
		const names = new Set(code.flatMap((t) => t.match(/[A-Za-z_$][\w$]*/g) ?? []));
		// Other people's names, and names the code puts together (ps_ and a plugin's id, a tool's from its address).
		const others = new Set(['group_concat', 'safeStorage', 'AppImage', 'OpenCineCheck', 'client_max_body_size', 'ComponentProps', 'get_booking', 'ps_portal_session', 'ps_storefront_cart', 'p_projects_', 'RateLimit']);
		const wrong = [...read].flatMap(([file, t]) => [...t.replace(/^( *)```[\s\S]*?^\1```$/gm, '').matchAll(/`([^`\n]+)`/g)].flatMap(([, c]) =>
			[...c.matchAll(/\b([a-z]+[A-Z][A-Za-z0-9]*|[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*|[a-z]+_[a-z_]+|[A-Z]{2,}_[A-Z_]+)\b/g)].map((m) => m[1]).filter((n) => !others.has(n) && !names.has(n)).map((n) => `${file}: ${n}`)));
		expect([...new Set(wrong)]).toEqual([]);
	});

	it('docs/api.md lists every address of the API, and what a key needs for it', () => {
		const real = [...ROUTES, ...PLUGINS.flatMap((p) => p.apiRoutes ?? [])].map((r) => `${r.method} ${r.path} ${(r as { visitor?: string }).visitor === 'only' ? 'website key' : (r.scope ?? 'none')}`);
		const said = [...read.get('docs/api.md')!.matchAll(/^\| (`[A-Z]+ \/.*?`) \| ([a-z: -]+) \|/gm)].flatMap(([, where, scope]) => [...where.matchAll(/`([A-Z]+ [^?`]+)/g)].map((m) => `${m[1]} ${scope}`));
		expect(said.sort()).toEqual([...real, 'POST /mcp any key'].sort());
	});

	it('every link inside the repository opens, heading included', () => {
		const broken: string[] = [];
		for (const { file, to } of links) {
			if (/^(https?:|mailto:)/.test(to)) continue;
			const [path, hash] = to.split('#');
			const at = path ? normalize(join(dirname(file), decodeURIComponent(path))).replaceAll('\\', '/') : file;
			if (!existsSync(at)) broken.push(`${file}: ${to}`);
			else if (hash && at.endsWith('.md') && !anchors(at).has(decodeURIComponent(hash))) broken.push(`${file}: ${to} (no such heading)`);
		}
		expect(broken).toEqual([]);
	});

	it('every picture says what it shows, and every picture taken is used', () => {
		const bare = [...read].flatMap(([file, t]) => [...prose(t).matchAll(/!\[([^\]]*)\]\(([^)]+)\)|<img\b[^>]*>/g)].filter((m) => (m[2] ? m[1].trim().length < 6 : !/alt="[^"]{4,}"/.test(m[0]))).map((m) => `${file}: ${m[2] ?? m[0]}`));
		expect(bare).toEqual([]);
		const used = new Set(links.map(({ file, to }) => normalize(join(dirname(file), to)).replaceAll('\\', '/')));
		expect(filesUnder('docs').filter((f) => /\.(png|svg|jpe?g|webp)$/.test(f) && !used.has(f))).toEqual([]);
	});

	it('a picture follows the reader’s screen and theme', () => {
		// Every picture the scripts take has a dark one, a phone's and a phone's dark one.
		const wrong = [...read].flatMap(([file, t]) => [...prose(t).matchAll(/<picture>[\s\S]*?<\/picture>|!\[[^\]]*\]\([^)]+\)|<img\b[^>]*>/g)].filter(([m]) => /(?:screenshots|assets\/readme)\//.test(m)).flatMap(([m]) => {
			const name = /(?:src="|\]\()([^")]*(?:screenshots|readme)\/[\w/-]+)\.webp/.exec(m)![1];
			const ends = /-phone$/.test(name) ? ['-dark'] : ['-dark', '-phone', '-phone-dark'];
			return ends.filter((e) => !m.includes(`srcset="${name}${e}.webp"`)).map((e) => `${file}: ${name}${e}`);
		}));
		expect(wrong).toEqual([]);
	});

	it('a page that is named is linked', () => {
		const bare = [...read].filter(([f]) => f !== 'README.md').flatMap(([file, t]) => {
			const words = t.replace(/^( *)```[\s\S]*?^\1```$|^#.*$|\[(?:[^[\]]|\[[^\]]*\])*\]\([^)]*\)/gm, '');
			return [...words.matchAll(/(?<![\w/.-])docs\/[\w/-]+\.md\b/g)].filter(([m]) => read.has(m) && m !== file).map(([m]) => `${file}: ${m}`);
		});
		expect(bare).toEqual([]);
	});

	it('every page can be found from the documentation’s first page', () => {
		const from = new Set(['docs/README.md']), todo = ['docs/README.md'];
		for (let f = todo.pop(); f; f = todo.pop())
			for (const l of links) {
				const to = l.file === f ? normalize(join(dirname(f), l.to.split('#')[0])).replaceAll('\\', '/') : '';
				if (read.has(to) && !from.has(to)) { from.add(to); todo.push(to); }
			}
		expect(PAGES.filter((p) => !from.has(p))).toEqual([]);
	});

	it('every message Troubleshooting quotes is one the program says', () => {
		const code = filesUnder('src').filter((f) => /\.(ts|svelte)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n').replace(/\$\{MIN_SECRET_KEY\}/g, '16');
		const quoted = [...read.get('docs/TROUBLESHOOTING.md')!.matchAll(/^(?:### [^“\n]*|\| )“([^”]+)”/gm)].flatMap((m) => m[1].split('…')).map((x) => x.trim()).filter(Boolean);
		expect(quoted.length).toBeGreaterThan(20);
		expect(quoted.filter((q) => !code.includes(q))).toEqual([]);
	});

	it('nothing is left to fill in', () => {
		const left = [...read].flatMap(([file, t]) => t.split('\n').flatMap((l, i) => (/\b(TODO|TBD|FIXME|XXX|lorem ipsum)\b/i.test(l) ? [`${file}:${i + 1}: ${l.trim()}`] : [])));
		expect(left).toEqual([]);
	});
});

const API = filesUnder('docs/api').filter((f) => f.endsWith('.md') && !/modules|components/.test(f));
/** One address's part of the reference, or one action's: from its heading to the next of the same kind. */
const part = (text: string, heading: string, level: string): string | null => {
	const at = `\n${text}`.indexOf(`\n${level} \`${heading}\`\n`);
	return at < 0 ? null : text.slice(at).split(new RegExp(`\\n#{2,${level.length}} `))[0 + (text.slice(at).startsWith('\n') ? 1 : 0)];
};
const section = (address: string, level = '##') => API.map((f) => part(read.get(f)!, address, level)).find((x) => x !== null) ?? null;
/** An address's whole section, actions included. */
const whole = (address: string) => {
	for (const f of API) {
		const t = `\n${read.get(f)!}`, at = t.indexOf(`\n## \`${address}\`\n`);
		if (at >= 0) return t.slice(at + 1).split(/\n## /)[0];
	}
	return null;
};
const permission = (address: string, method: string, action: string): string | null => {
	const p = address.replace(/^\/admin/, '') || '/';
	if (!address.startsWith('/admin') || OWN_GUARD[p] || p === '/signin') return null;
	return routePermission(p.replace(/\[\[?[^\]]+\]\]?/g, '1'), method, action);
};
const word = (x: string) => `\`${x}\``;

describe('the API reference', () => {
	it('has every page, what its load gives and who may open it', () => {
		const wrong: string[] = [], gives = loadGives();
		for (const a of loads().filter((x) => !x.includes('(layout)'))) {
			const s = section(a);
			if (!s) { wrong.push(`${a} isn’t there`); continue; }
			const said = /^It returns (.*)\.$/m.exec(s)?.[1].split(', ').sort() ?? [];
			if (said.join() !== (gives.get(a) ?? []).map(word).sort().join()) wrong.push(`${a} returns ${(gives.get(a) ?? []).join(', ')}`);
			const needs = permission(a, 'GET', '');
			if (needs ? !s.includes(`Needs ${word(needs)}`) : /\*\*Load\.\*\*.*Needs `(?!<plugin>)[a-z_.]+`\.$/m.test(s)) wrong.push(`${a} needs ${needs}`);
		}
		expect(wrong).toEqual([]);
		const layout = gives.get('/ (layout)')!;
		expect(layout.filter((x) => !read.get('docs/API_REFERENCE.md')!.includes(word(x)))).toEqual([]);
	});

	it('has every form action, its fields, its permission and what it refuses with', () => {
		const wrong: string[] = [];
		const all = actions();
		for (const a of all) {
			// A model's page and a kit model's page share the Pictures actions, written once.
			const s = whole(/^picture/.test(a.name) ? '/admin/models/[id]' : a.address);
			const t = s && s.split(/\n### /).find((x) => x.startsWith(a.name === 'default' ? `\`POST ${a.address}\`` : `\`?/${a.name}\``));
			if (!t) { wrong.push(`${a.address} ?/${a.name} isn’t there`); continue; }
			const same = /The fields are those of `\?\/(\w+)`/.exec(t);
			const table = same ? s.split(/\n### /).find((x) => x.startsWith(`\`?/${same[1]}\``))! : t;
			for (const f of a.fields) if (!table.includes(`| ${word(f)} |`)) wrong.push(`${a.address} ?/${a.name} reads ${f}`);
			const says = [...(/^- Refuses with (.*)$/m.exec(t)?.[1] ?? '').matchAll(/\b[45]\d\d\b/g)].map((m) => Number(m[0]));
			// A scan answers for a booking that isn't there before it gets to the helper that could say 404.
			const real = a.address === '/admin/bookings/[id]' && /^(scan(Add)?|ready)$/.test(a.name) ? a.refuses.filter((r) => r !== 404) : a.refuses;
			if (says.sort().join() !== real.sort().join()) wrong.push(`${a.address} ?/${a.name} refuses with ${real}, the page says ${says}`);
			const needs = permission(a.address, 'POST', a.name);
			if (needs && !t.includes(`Needs ${word(needs)}`)) wrong.push(`${a.address} ?/${a.name} needs ${needs}`);
		}
		expect(wrong).toEqual([]);
		const there = new Set(all.map((a) => `${a.address} ${a.name}`));
		// rest.md and those beside it are about /api/v1, which has no forms: api-examples.test.ts holds it.
		const extra = API.filter((f) => !/^docs\/api\/rest(-|\.)/.test(f)).flatMap((f) => read.get(f)!.split(/\n## /).flatMap((s) => {
			const address = /^`([^`]+)`/.exec(s)?.[1];
			return [...s.matchAll(/^### `(?:\?\/(\w+)|POST ([^`]+))`$/gm)].filter((m) => !there.has(`${address} ${m[1] ?? 'default'}`)).map((m) => `${f}: ${address} ${m[1] ?? m[2]}`);
		}));
		expect(extra).toEqual([]);
	});

	it('has every error code the API answers with', () => {
		const page = read.get('docs/api.md')!;
		const code = filesUnder('src').filter((f) => f.endsWith('.ts')).map((f) => readFileSync(f, 'utf8')).join('\n');
		const given = new Set([...code.matchAll(/(?:\bfault\(|\bjson\()([45]\d\d), (?:\{ error: \{ code: )?([^,\n]+)/g)].flatMap((m) => [...m[2].matchAll(/'([a-z_]+)'/g)].map((c) => `${m[1]} | \`${c[1]}\``)));
		expect(given.size).toBeGreaterThan(15);
		expect([...given].filter((g) => !page.includes(`| ${g} |`))).toEqual([]);
	});

	it('says of every form action what it answers, by the names in it', () => {
		const answers = actionAnswers(), wrong: string[] = [];
		const line = (s: string, name: string, address: string) => {
			const t = s.split(/\n### /).find((x) => x.startsWith(name === 'default' ? `\`POST ${address}\`` : `\`?/${name}\``));
			return t === undefined ? undefined : (/^- Answers (.*)$/m.exec(t)?.[1] ?? '');
		};
		for (const { address, name, top, inner, words } of answers) {
			// What a plugin's page answers is the plugin's; the home page's draft always goes on to another page.
			if (/\[plugin\]|\[\.\.\.short/.test(address) || (address === '/admin/settings/home' && name === 'draft')) continue;
			const s = section(/^picture/.test(name) ? '/admin/models/[id]' : address)!, own = line(s, name, address);
			const there = own && /^as for `(\w+)`/.exec(own)?.[1], says = there ? line(s, there, address)! : own;
			if (says === undefined) { wrong.push(`${address} ?/${name} isn’t there`); continue; }
			const shapes = [...says.matchAll(/`(\{[^`]*\})`/g)].map((m) => namesOf(m[1]));
			// A field that is only passed on may be named by another action's line (`{ scan }`, as for `scan`).
			const other = /as for `(\w+)`/.exec(says)?.[1], more = other ? [...line(s, other, address)!.matchAll(/`(\{[^`]*\})`/g)].map((m) => namesOf(m[1])) : [];
			const said = new Set(shapes.flatMap((x) => [...x.keys()]));
			for (const k of top) if (!said.has(k)) wrong.push(`${address} ?/${name} answers ${k}`);
			for (const k of said) if (!top.has(k) && !words.has(k)) wrong.push(`${address} ?/${name} never answers ${k}`);
			for (const [k, names] of inner) {
				const told = [...shapes, ...more].map((x) => x.get(k)).filter((x) => x && x.length).flat() as string[];
				if (!told.length) continue;
				for (const n of names) if (!told.includes(n)) wrong.push(`${address} ?/${name} answers ${k}.${n}`);
				for (const n of told) if (!names.has(n) && !words.has(n)) wrong.push(`${address} ?/${name} never answers ${k}.${n}`);
			}
		}
		expect(answers.length).toBeGreaterThan(100);
		expect(wrong).toEqual([]);
	});

	it('has every endpoint with its methods', () => {
		const missing = handlers().filter((h) => h.address !== '/api/v1/[...path]' && !section(`${h.methods.join(', ')} ${h.address}`));
		expect(missing).toEqual([]);
		expect(read.get('docs/API_REFERENCE.md')).toContain('src/routes/api/v1/[...path]/+server.ts');
	});

	it('has the shared modules and components as the code has them (node scripts/api-docs.ts writes them again)', () => {
		for (const [file, text] of pages()) expect(read.get(file) === text, `${file} is out of date: run node scripts/api-docs.ts`).toBe(true);
	});
});

const SOURCE = [...filesUnder('src'), 'start.mjs', 'compose.yaml', 'docker-compose.yml', 'Dockerfile', 'svelte.config.js', 'vite.config.ts'].filter((f) => /\.(ts|js|mjs|svelte|ya?ml)$|Dockerfile$/.test(f) && existsSync(f)).map((f) => readFileSync(f, 'utf8'));

describe('settings and commands', () => {
	it('every variable the code reads is in Configuration and .env.example', () => {
		const names = new Set(SOURCE.flatMap((t) => [...t.matchAll(/\benv(?:\.|\[')([A-Z][A-Z0-9_]+)/g)].map((m) => m[1])));
		for (const n of ['VITEST', 'TEST_CACHE_DIR']) names.delete(n);
		const config = read.get('docs/configuration.md')!, example = readFileSync('.env.example', 'utf8');
		expect([...names].filter((n) => !config.includes(word(n)))).toEqual([]);
		// Addresses of stand-ins for tests, and what a container sets itself, aren't for an owner's file.
		const notForOwners = /_(API|AUTH|TOKEN|GMAIL|GRAPH|LOGIN)_URL$|^PICTURES_TEST_ORIGIN$|MIGRATIONS_DIR$/;
		expect([...names].filter((n) => !notForOwners.test(n) && !new RegExp(`^#? ?${n}=`, 'm').test(example))).toEqual([]);
	});

	it('every variable the code, the tests and the scripts read is in Development’s table, and nothing else', () => {
		const files = ['src', 'scripts', 'tests', 'verify'].flatMap(filesUnder).concat('start.mjs', 'compose.yaml', 'Dockerfile', 'svelte.config.js', 'vite.config.ts', 'playwright.config.ts').filter((f) => /\.(ts|js|mjs|svelte|ya?ml)$|Dockerfile$/.test(f));
		const used = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\benv(?:\.|\[')([A-Z][A-Z0-9_]+)/g)].map((m) => m[1])));
		// Set by the test runner and by Windows, never by a person.
		for (const n of ['VITEST', 'LOCALAPPDATA']) used.delete(n);
		const page = read.get('docs/DEVELOPMENT.md')!, table = page.slice(page.indexOf('| For | Variables |'), page.indexOf('A new variable gets a line'));
		const listed = new Set([...table.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1]));
		// Read by the server SvelteKit's adapter writes, or by Node itself.
		const theirs = new Set(['HOST', 'PORT', 'BODY_SIZE_LIMIT', 'ADDRESS_HEADER', 'XFF_DEPTH', 'TZ']);
		expect([...used].filter((n) => !listed.has(n))).toEqual([]);
		expect([...listed].filter((n) => !used.has(n) && !theirs.has(n))).toEqual([]);
	});

	it('every npm script named is in package.json, and every script file is there', () => {
		const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts as Record<string, string>;
		const own = new Set(['install', 'ci', 'test', 'start', 'audit', 'version', 'rebuild', 'uninstall', 'outdated', 'ls', 'error']);
		const wrong = [...read].flatMap(([file, t]) => [
			// The desktop app is a plan, and its command with it.
			...(file === 'docs/desktop.md' ? [] : [...t.matchAll(/\bnpm run ([\w:-]+)/g)]).filter((m) => !scripts[m[1]]).map((m) => `${file}: npm run ${m[1]}`),
			...[...t.matchAll(/`npm ([a-z]+)/g)].filter((m) => m[1] !== 'run' && !own.has(m[1])).map((m) => `${file}: npm ${m[1]}`),
			...[...t.matchAll(/\bnode (?:--[\w=.-]+ )*((?:scripts|verify|tests)\/[\w./-]+\.(?:ts|mjs|js))/g)].filter((m) => !existsSync(m[1])).map((m) => `${file}: node ${m[1]}`)
		]);
		expect(wrong).toEqual([]);
	});

	it('every file of ours named in the text is there', () => {
		const gone = [...read].flatMap(([file, t]) => [...t.matchAll(/`((?:src|tests|scripts|docs|migrations|examples|static)\/[\w@+./[\]()=-]+\.[a-z]+)`/g)].filter((m) => !existsSync(m[1])).map((m) => `${file}: ${m[1]}`));
		expect([...new Set(gone)]).toEqual([]);
	});

	it('every test a comment points at is there', () => {
		const gone = ['src', 'scripts', 'verify'].flatMap(filesUnder).filter((f) => /\.(ts|mjs|js|svelte|css|sql)$/.test(f)).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\btests\/[\w./-]+\.(?:ts|mjs|txt)\b/g)].filter((m) => !existsSync(m[0])).map((m) => `${f}: ${m[0]}`));
		expect(gone).toEqual([]);
	});

	it('the plugins guide has every plugin', () => {
		const guide = read.get('docs/guides/plugins.md')!;
		expect(guide).toContain(`All ${PLUGINS.length},`);
		expect(PLUGINS.filter((p) => !guide.includes(p.name)).map((p) => p.name)).toEqual([]);
		const inside = read.get('docs/plugins-inside.md')!;
		expect(PLUGINS.filter((p) => !inside.includes(`\`src/plugins/${p.id}\``)).map((p) => p.id)).toEqual([]);
	});
});
