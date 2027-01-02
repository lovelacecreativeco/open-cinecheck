// Small helpers for an API route (opencinecheck.com/docs/developers/api, src/lib/plugin-api.md "Adding to the API"): reading what was sent, refusing it in
// words in the API's one shape, and answering a page of a list. Pure. The API plugin's own routes and every plugin's
// `apiRoutes` read their requests with these, so they all refuse the same mistake the same way.
import type { ApiAnswer, ApiCall } from './plugin-api.ts';

/** The largest id a database holds here. */
export const MAX_ID = 2_000_000_000;

/**
 * Whether whoever asks may see something that takes these rights: a person by their role, a key by its scopes (`profit.use`
 * is `profit:read` to a key, and any other right of a plugin its own scope: `booking-time.costs` is `booking-time-costs:read`).
 */
export const mayAll = (call: Pick<ApiCall, 'can' | 'may'>, permissions: readonly string[] | undefined): boolean =>
	(permissions ?? []).every((p) => (call.can ? call.can(p) : call.may(p.endsWith('.use') ? p.replace(/\.use$/, ':read') : p.includes('.') ? `${p.replaceAll('.', '-')}:read` : p)));

/** A refusal in the API's one shape. */
export const fault = (status: number, code: string, message: string, field?: string): ApiAnswer => ({ status, json: { error: { code, message, ...(field ? { field } : {}) } } });
/**
 * An answer that went well.
 * @param status 200, or 201 for something made.
 */
export const ok = (json: unknown, status = 200): ApiAnswer => ({ status, json });
/**
 * The answer for an id nothing has. It says what kind of thing was looked for.
 * @param what In words, after "No": "booking", "model".
 */
export const notFound = (what: string) => fault(404, 'not_found', `No ${what} has that id.`);

/** What is wrong with a request, and which part of it. Thrown while reading one; `answered` makes it a 400. */
export class Bad extends Error {
	readonly field: string;
	constructor(message: string, field: string) {
		super(message);
		this.field = field;
	}
}
/** Run a route, turning a mistake in the request into a 400 in words. */
export async function answered(work: () => ApiAnswer | Promise<ApiAnswer>): Promise<ApiAnswer> {
	try {
		return await work();
	} catch (e) {
		if (e instanceof Bad) return fault(400, 'bad_request', e.message, e.field);
		throw e;
	}
}

/**
 * Is this a record's id, small enough for either database to hold? Checked before it reaches a query, so a wild number
 * answers 404 and doesn't fail on Postgres.
 */
export const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) <= MAX_ID;

/**
 * A whole number in the address, or null when it wasn't given.
 * @throws Bad when it is there and isn’t a whole number from `min` to `max`.
 */
export function intParam(q: URLSearchParams, name: string, min = 1, max = MAX_ID): number | null {
	const v = q.get(name);
	if (v === null || v === '') return null;
	if (!/^\d{1,10}$/.test(v) || Number(v) < min || Number(v) > max) throw new Bad(`\`${name}\` must be a whole number from ${min} to ${max}.`, name);
	return Number(v);
}
/**
 * A parameter that is one of a few words.
 * @throws Bad when it is there and isn’t one of them.
 */
export function oneOf<T extends string>(q: URLSearchParams, name: string, values: readonly T[]): T | null {
	const v = q.get(name);
	if (v === null || v === '') return null;
	if (!(values as readonly string[]).includes(v)) throw new Bad(`\`${name}\` must be ${values.length === 1 ? values[0] : `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`}.`, name);
	return v as T;
}
/**
 * An ISO 8601 time with a date, a time and a zone (Z or ±hh:mm).
 * @throws Bad for anything else.
 */
export function isoTime(v: unknown, field: string): Date {
	const s = typeof v === 'string' ? v : '';
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s) || Number.isNaN(Date.parse(s)))
		throw new Bad(`\`${field}\` must be a time like 2026-12-10T09:00:00Z (a date, a time and a time zone).`, field);
	return new Date(s);
}
/** The same in the address, as UTC ISO text (the stored times compare as text), or null when it wasn't given. */
export function timeParam(q: URLSearchParams, name: string): string | null {
	const v = q.get(name);
	return v === null || v === '' ? null : isoTime(v, name).toISOString();
}

/**
 * A body that is one JSON object with only the fields its address takes, and at least one of them.
 * @throws Bad when it isn’t JSON, isn’t one object, holds a field that isn’t taken, or is empty.
 */
export function fields(body: string, names: readonly string[]): Record<string, unknown> {
	let v: unknown;
	try {
		v = JSON.parse(body);
	} catch {
		throw new Bad('Send JSON, with Content-Type: application/json.', 'body');
	}
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad('Send one JSON object.', 'body');
	const odd = Object.keys(v).find((k) => !names.includes(k));
	if (odd !== undefined) throw new Bad(`\`${odd.slice(0, 40)}\` isn’t taken here. Send any of: ${names.join(', ')}.`, odd.slice(0, 40));
	if (!Object.keys(v).length) throw new Bad(`Send at least one of: ${names.join(', ')}.`, 'body');
	return v as Record<string, unknown>;
}
/**
 * Reads a text out of a request's body, trimmed.
 * @param max The most characters.
 * @param required Refuse when it is missing or empty.
 * @returns The text, or undefined when it wasn't sent and needn't be: "not sent" leaves what is stored, "" clears it.
 * @throws Bad, which the API answers as a 400 that names the field.
 */
export function textField(v: Record<string, unknown>, name: string, max: number, required = false): string | undefined {
	const x = v[name];
	if (x === undefined && !required) return undefined;
	if (typeof x !== 'string') throw new Bad(`\`${name}\` must be text.`, name);
	if (x.trim().length > max) throw new Bad(`Keep \`${name}\` under ${max} characters.`, name);
	if (required && !x.trim()) throw new Bad(`\`${name}\` can’t be empty.`, name);
	return x.trim();
}
/**
 * A whole number in a body; `other` when it was left out (or null).
 * @throws Bad when it is there and isn’t a whole number from `min` to `max`.
 */
export function intField<T>(v: Record<string, unknown>, name: string, min: number, max: number, other: T): number | T {
	const x = v[name];
	if (x === undefined || x === null) return other;
	if (!Number.isInteger(x) || (x as number) < min || (x as number) > max) throw new Bad(`\`${name}\` must be a whole number from ${min} to ${max}.`, name);
	return x as number;
}

/** `limit`, `after` and `updated_since`, which every list takes. */
export function page(q: URLSearchParams): { limit: number; after: number; since: string | null } {
	return { limit: intParam(q, 'limit', 1, 200) ?? 50, after: intParam(q, 'after', 0) ?? 0, since: timeParam(q, 'updated_since') };
}
/** One page of rows: ask for one more than the limit, so it knows whether there is a next page. */
export function paged<T extends { id: number }>(rows: T[], limit: number): { data: T[]; next_after: number | null } {
	const data = rows.slice(0, limit);
	return { data, next_after: rows.length > limit ? data[data.length - 1].id : null };
}
/** What every list takes, for a route's `query`. */
export const PAGE = [
	{ name: 'limit', type: 'integer', description: 'How many to answer, 1 to 200 (50 when left out).' },
	{ name: 'after', type: 'integer', description: 'Only records with an id above this: pass the last answer’s `next_after` to read the next page.' },
	{
		name: 'updated_since', type: 'string', format: 'date-time',
		description: 'Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them.'
	}
] as const;

/** Letters typed to search by, for `LIKE ? ESCAPE '\'`. */
export const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The shapes most schemas are made of (OpenAPI 3.0). */
export const S = {
	id: { type: 'integer' },
	int: { type: 'integer' },
	str: { type: 'string' },
	yes: { type: 'boolean' },
	time: { type: 'string', format: 'date-time' }
} as const;
/** The same schema for a field that may be null (for the API's own description). */
export const nullable = (x: Record<string, unknown>) => ({ ...x, nullable: true });
/** The schema of a list of these. */
export const listOf = (x: Record<string, unknown>) => ({ type: 'array', items: x });
/** Points at a schema by its name, so each shape is described once. */
export const shape = (name: string) => ({ $ref: `#/components/schemas/${name}` });
/** The schema of `updated_at`, the same on every record that can be asked for by change. */
export const UPDATED = { type: 'string', format: 'date-time', nullable: true, description: 'When it last changed (what `updated_since` compares).' };
