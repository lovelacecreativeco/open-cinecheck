// What an operation takes and answers, as one JSON Schema, and its arguments as the query and body its address reads.
// The MCP server's tools and a workflow's steps are both made from this. Pure.
import { SCHEMAS, type Route } from './routes.ts';

type Json = Record<string, unknown>;
/** Shapes as JSON Schema, by name. */
export type Schemas = Record<string, Record<string, unknown>>;

/** createBooking → create_booking */
export const toolName = (op: string) => op.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** An OpenAPI 3.0 schema as JSON Schema: references written out, `nullable` as a type. */
export function jsonSchema(x: unknown, schemas: Schemas = SCHEMAS): unknown {
	const read = (y: unknown) => jsonSchema(y, schemas);
	if (Array.isArray(x)) return x.map(read);
	if (!x || typeof x !== 'object') return x;
	const o = x as Json;
	if (typeof o.$ref === 'string') return read(schemas[o.$ref.split('/').pop()!]);
	const { nullable, ...rest } = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, read(v)])) as Json;
	return nullable && typeof rest.type === 'string' ? { ...rest, type: [rest.type, 'null'] } : rest;
}

/** Left out of tools: they are for a program that keeps a copy of everything. */
const SYNC_ONLY = 'updated_since';
const queryOf = (r: Route) => (r.query ?? []).filter((q) => q.name !== SYNC_ONLY);
const bodyOf = (r: Route, schemas: Schemas) => (r.body ? (jsonSchema(schemas[r.body], schemas) as { properties: Json; required?: string[] }) : null);


/**
 * What it takes: its id, its query and its body in one object.
 * @param r The operation.
 * @param schemas The shapes it may name.
 * @returns A JSON Schema that allows nothing else.
 */
export function inputOf(r: Route, schemas: Schemas = SCHEMAS): { type: 'object'; properties: Json; required?: string[]; additionalProperties: false } {
	const body = bodyOf(r, schemas);
	const hasId = r.path.includes('{id}');
	const properties: Json = {
		...(hasId ? { id: { type: 'integer', minimum: 1, description: r.idOf ?? 'Its id.' } } : {}),
		...Object.fromEntries(queryOf(r).map((q) => [q.name, { type: q.type, ...(q.format ? { format: q.format } : {}), ...(q.values ? { enum: q.values } : {}), description: q.description }])),
		...(body?.properties ?? {})
	};
	const required = [...(hasId ? ['id'] : []), ...queryOf(r).filter((q) => q.required).map((q) => q.name), ...(body?.required ?? [])];
	return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

/** What it answers, with every shape it names written out; a list is `{ data: […] }`. */
export function outputOf(r: Route, schemas: Schemas = SCHEMAS): Json {
	const one = jsonSchema({ $ref: `#/${r.ok.schema}` }, schemas) as Json;
	return r.ok.list ? { type: 'object', properties: { data: { type: 'array', items: one } } } : one;
}

/**
 * A tool's arguments as the query and body its address takes.
 * @param r The address the tool stands for.
 * @param args What the model sent.
 * @param schemas The answers' and bodies' shapes, the plugins' among them.
 * @returns The record's number, when the address names one, the query, and the body as JSON.
 * @throws `Bad` in words a model can act on.
 */
export function readArgs(r: Route, args: Json, schemas: Schemas = SCHEMAS): { id: number | null; query: URLSearchParams; body: string } {
	const names = Object.keys(inputOf(r, schemas).properties);
	const odd = Object.keys(args).filter((k) => !names.includes(k));
	if (odd.length) throw new Error(
		`${toolName(r.op)} doesn’t take ${odd.map((k) => `\`${k.slice(0, 40)}\``).join(', ')}. It takes ${names.length ? names.map((n) => `\`${n}\``).join(', ') : 'nothing'}.`
	);
	let id: number | null = null;
	if (r.path.includes('{id}')) {
		if (!Number.isInteger(args.id) || (args.id as number) < 1 || (args.id as number) > 2_000_000_000) throw new Error('`id` must be a whole number from 1.');
		id = args.id as number;
	}
	const query = new URLSearchParams();
	for (const q of queryOf(r)) if (args[q.name] !== undefined && args[q.name] !== null) query.set(q.name, String(args[q.name]));
	const props = bodyOf(r, schemas)?.properties;
	return { id, query, body: props ? JSON.stringify(Object.fromEntries(Object.entries(args).filter(([k]) => Object.hasOwn(props, k)))) : '' };
}


/** Which part of the program an operation is about, in the order they are listed. */
const AREAS: Array<[string, RegExp]> = [
	['Bookings', /^\/(bookings(\/\{id\}(\/(lines|gear|list|reopen|cancel))?)?|today)$/],
	['Handing over and taking back', /check-out$|check-in$|count-out$|count-in$|\/ready$|put-back$|hand-over$|dropped-off$/],
	['Gear', /^\/(models|items|categories|locations|lookup|availability|label-queue)/],
	['Kits', /^\/(kits|kit-models)/],
	['People', /^\/borrowers/],
	['Emails', /^\/(emails|auto-emails)/]
];
/** The part of the program one of the core's operations belongs to. */
export const areaOf = (path: string): string => AREAS.find(([, re]) => re.test(path))?.[0] ?? 'The program';
