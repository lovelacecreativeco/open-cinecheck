// docs/api/rest.md and the three beside it show every address of the API with a real request and its real answer (tests/api-examples.ts). It is
// run again here and compared, so an example that no longer happens fails. To write the page again:
//   UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ALSO, everyRoute, NOW, personNeeds, record, refOf, refusals, restPages, type Example, type Shape } from '../api-examples';
import { onPostgres } from '../fresh-db';
import { SCHEMAS } from '../../src/lib/operations/routes';
import { PLUGINS } from '../../src/plugins/registry';

const DIR = 'docs/api/';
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
	if (onPostgres()) return;
	for (const [file, page] of Object.entries(restPages(examples)).map(([f, p]) => [DIR + f, p])) {
		if (process.env.UPDATE_DOCS) writeFileSync(file, page);
		expect(existsSync(file) && readFileSync(file, 'utf8').replaceAll('\r\n', '\n') === page, `${file} is out of date: UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts`).toBe(true);
	}
});

it('who may ask is as the page says: someone whose role allows nothing is refused where it names a permission, and nowhere else', async () => {
	const said = await refusals();
	const wrong = everyRoute().filter((r) => said.has(r.op) && (said.get(r.op) === 403) !== (personNeeds(r) !== null)).map((r) => `${r.op}: ${said.get(r.op)}, needs ${personNeeds(r)}`);
	expect(said.size).toBeGreaterThan(50);
	expect(wrong).toEqual([]);
});
