// What a program could rely on in the API, one fact a line, so a list of them can be compared (api-contract.test.ts).
import type { Route } from '../src/lib/operations/routes';

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (x && typeof x === 'object' ? (x as Json) : {});

export function contractFacts(routes: readonly Route[], schemas: Record<string, Json>): string[] {
	const out: string[] = [];
	const inputs = new Set(routes.flatMap((r) => (r.body ? [r.body] : [])));
	for (const r of routes) {
		const at = `${r.method} ${r.path}`;
		out.push(`${at} is ${r.op}`, `${at} needs ${r.scope ?? 'no key'}`, `${at} answers ${r.ok.status} ${r.ok.list ? 'a list of ' : ''}${r.ok.schema}`);
		if (r.body) out.push(`${at} takes ${r.body}`);
		for (const q of r.query ?? []) {
			out.push(`${at} ?${q.name} ${q.type}`, ...(q.values ?? []).map((v) => `${at} ?${q.name} can be ${v}`));
			if (!q.required) out.push(`${at} ?${q.name} can be left out`);
		}
	}
	const walk = (path: string, x: unknown, input: boolean) => {
		const s = obj(x);
		const ref = typeof s.$ref === 'string' ? s.$ref : Array.isArray(s.allOf) ? (obj(s.allOf[0]).$ref as string) : null;
		out.push(`${path} is ${ref ? ref.split('/').pop() : (s.type ?? 'anything')}`);
		if (!input && !s.nullable) out.push(`${path} is never null`);
		// An answer may gain a word (opencinecheck.com/docs/developers/api tells programs to expect it); a word that was taken stays taken.
		for (const v of (s.enum as string[]) ?? []) out.push(`${path} can be ${v}`);
		if (s.items) walk(`${path}[]`, s.items, input);
		for (const [k, v] of Object.entries(obj(s.properties))) {
			walk(`${path}.${k}`, v, input);
			if (input && !((s.required as string[]) ?? []).includes(k)) out.push(`${path}.${k} can be left out`);
		}
	};
	for (const [name, s] of Object.entries(schemas)) walk(name, s, inputs.has(name));
	return [...new Set(out)].sort();
}
