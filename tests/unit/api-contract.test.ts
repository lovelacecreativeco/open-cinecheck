// The API's promise (opencinecheck.com/docs/developers/api, "What stays the same"): within v1 things are added, never taken away, renamed or given
// another type, because a phone app in someone's pocket is updated long after the server is. Every fact a program could
// rely on is in tests/api-contract.txt. Something missing from it fails here, always. Something new fails until it is
// written down: UPDATE_CONTRACT=1 npx vitest run tests/unit/api-contract.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ApiParts } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { SCOPES } from '../../src/plugins/api/keys';
import { allRoutes, allSchemas, openApi } from '../../src/lib/operations/routes';
import { contractFacts } from '../api-facts';

const FILE = 'tests/api-contract.txt';
const parts: ApiParts = {
	routes: PLUGINS.flatMap((p) => (p.apiRoutes ?? []).map((r) => ({ ...r, plugin: p.id }))),
	scopes: PLUGINS.flatMap((p) => p.apiScopes ?? []),
	schemas: Object.assign({}, ...PLUGINS.map((p) => p.apiSchemas ?? {})),
	off: []
};

describe('the API’s contract', () => {
	it('keeps every address, parameter and field it ever had, and writes down new ones', () => {
		const now = contractFacts(allRoutes(parts), allSchemas(parts));
		const kept = existsSync(FILE) ? readFileSync(FILE, 'utf8').split(/\r?\n/).filter(Boolean) : [];
		expect(kept.filter((f) => !now.includes(f)), 'programs rely on these: put them back, or add a new field beside the old one').toEqual([]);
		if (process.env.UPDATE_CONTRACT) return writeFileSync(FILE, now.join('\n') + '\n');
		expect(now.filter((f) => !kept.includes(f)), 'new: write them down with UPDATE_CONTRACT=1').toEqual([]);
	});

	it('notices a field taken away, renamed, made required or able to be empty', () => {
		const route = { op: 'x', method: 'POST' as const, path: '/x', scope: 'any', summary: '', body: 'In', ok: { status: 200, schema: 'Out' } };
		const facts = (inn: object, out: object) => contractFacts([route], { In: { type: 'object', ...inn }, Out: { type: 'object', ...out } });
		const str = { type: 'string' };
		const was = facts({ properties: { a: str } }, { properties: { b: str } });
		const lost = (f: string[]) => was.filter((x) => !f.includes(x)).length;
		expect(lost(facts({ properties: { a: str, c: str } }, { properties: { b: str, d: str } }))).toBe(0);
		expect(lost(facts({ required: ['a'], properties: { a: str } }, { properties: { b: str } }))).toBeGreaterThan(0);
		expect(lost(facts({ properties: { a: str } }, { properties: { b: { type: 'integer' } } }))).toBeGreaterThan(0);
		expect(lost(facts({ properties: { a: str } }, { properties: { b: { ...str, nullable: true } } }))).toBeGreaterThan(0);
		expect(lost(facts({ properties: { a: str } }, { properties: {} }))).toBeGreaterThan(0);
	});

	it('no plugin’s address, operation, scope or shape has the name of another’s', () => {
		const own = allRoutes(null);
		const once = (names: string[]) => expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
		once([...own, ...parts.routes].map((r) => r.op));
		once([...own, ...parts.routes].map((r) => `${r.method} ${r.path}`));
		once([...SCOPES, ...parts.scopes].map((c) => c.key));
		once([...Object.keys(allSchemas(null)), ...PLUGINS.flatMap((p) => Object.keys(p.apiSchemas ?? {}))]);
		const scopes = [...SCOPES, ...parts.scopes].map((c) => c.key) as string[];
		for (const r of parts.routes) expect(scopes.includes(r.scope ?? '') || r.scope === 'any', r.op).toBe(true);
	});

	it('every shape an address names is in the document, plugins’ included', () => {
		const doc = openApi('https://gear.example.org', '1', parts);
		for (const r of JSON.stringify(doc).match(/#\/components\/schemas\/(\w+)/g) ?? []) expect(doc.components.schemas).toHaveProperty(r.split('/').pop()!);
		expect(Object.keys(doc.paths)).toContain('/invoices');
	});
});
