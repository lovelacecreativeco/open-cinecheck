// The docs' pages of addresses (opencinecheck.com/docs/developers/rest) show every address of the API with a real request and
// its real answer (tests/api-examples.ts). It is run again here and compared, so an example that no longer happens fails.
// To write the pages again, with the docs' repository beside this one (scripts/docs-dir.ts):
//   UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALSO, everyRoute, NOW, personNeeds, record, refOf, refusals, restPages, type Example, type Shape } from '../api-examples';
import { DOCS } from '../../scripts/docs-dir';
import { onPostgres } from '../fresh-db';
import { SCHEMAS } from '../../src/lib/operations/routes';
import { PLUGINS } from '../../src/plugins/registry';

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());

it('every address has an example, which is what the API answers now', async () => {
	const examples: Example[] = await record();
	const ops = new Set(examples.filter((x) => x.status < 400).map((x) => x.op));
	expect(everyRoute().map((r) => r.op).filter((op) => !ops.has(op))).toEqual([]);
	// The table of fields and the answer are of one kind: nothing is answered that the page doesn't explain.
	const schemas = { ...Object.assign({}, ...PLUGINS.map((p) => p.apiSchemas ?? {})), ...SCHEMAS } as Record<string, Shape>;
	const walk = (v: unknown, x: Shape | undefined, at: string): string[] => {
		if (!x || v === null || typeof v !== 'object') return [];
		const ref = refOf(x);
		if (ref) return walk(v, schemas[ref], at);
		if (Array.isArray(v)) return v.flatMap((one) => walk(one, x.items, `${at}[]`));
		if (!x.properties) return [];
		return Object.entries(v).flatMap(([k, one]) => (k in x.properties! ? walk(one, x.properties![k], `${at}.${k}`) : [`${at}.${k}`]));
	};
	const untold = examples.filter((x) => x.status < 400 && x.op !== 'openapi').flatMap((x) => {
		const r = everyRoute().find((y) => y.op === x.op)!, data = (x.json as { data: unknown[] }).data;
		if (r.ok.list && !data.length) return [`${x.op}: an empty list shows nothing`];
		return (r.ok.list ? data : [x.json]).flatMap((one) => walk(one, schemas[r.ok.schema], x.op)).filter((at) => !ALSO[x.op]?.note?.includes(`\`${at.split('.').pop()}\``));
	});
	expect(untold).toEqual([]);
	// The pages are written on SQLite. Postgres gives other numbers to records and sorts a hyphen in a name another way.
	const pages = restPages(examples);
	if (onPostgres() || !DOCS) return;
	const dir = join(DOCS, 'developers/rest');
	if (process.env.UPDATE_DOCS) {
		mkdirSync(dir, { recursive: true });
		for (const [file, page] of Object.entries(pages)) writeFileSync(join(dir, file), page);
	}
	const again = 'UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts';
	for (const [file, page] of Object.entries(pages)) expect(readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n') === page, `${file} is out of date: ${again}`).toBe(true);
	expect(readdirSync(dir).filter((f) => !(f in pages)), 'pages of parts that are gone').toEqual([]);
});

it('who may ask is as the page says: someone whose role allows nothing is refused where it names a permission, and nowhere else', async () => {
	const said = await refusals();
	const wrong = everyRoute().filter((r) => said.has(r.op) && (said.get(r.op) === 403) !== (personNeeds(r) !== null)).map((r) => `${r.op}: ${said.get(r.op)}, needs ${personNeeds(r)}`);
	expect(said.size).toBeGreaterThan(50);
	expect(wrong).toEqual([]);
});
