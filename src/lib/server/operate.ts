// Asking the program to do something by the name of an operation (opencinecheck.com/docs/developers/api), as a member of staff: what the API answers
// from outside, for a plugin inside. The same table, the same checks, the same words, whether or not the API plugin is
// installed. What it can't do it throws, so a caller's transaction never commits half of it.
import { answered } from '../api-kit.ts';
import { EVENTS } from '../events.ts';
import { HANDLERS } from '../operations/handlers.ts';
import { allRoutes, allSchemas, type OpId, type Route } from '../operations/routes.ts';
import { rightsOf, SCOPES } from '../operations/scopes.ts';
import { areaOf, inputOf, outputOf, readArgs } from '../operations/shape.ts';
import type { ApiAnswer, ApiPerson, Operation } from '../plugin-api.ts';
import { staffPerson } from './app-sign-in.ts';
import { immediate, type Store } from './db.ts';
import { allPlugins, apiParts, hookContext, pluginEvents, runApiPart } from './plugins.ts';

/** About the connection, not about the program: nothing to ask from inside. */
const NOT_HERE = new Set([
	'about', 'openapi', 'connect', 'signOut', 'getMe', 'getHome', 'listHomeWidgets', 'getHomeWidget', 'arrangeHome', 'getSetup',
	'getSetupQuestions', 'suggestSetup', 'getSetupSuggestion'
]);

/** An operation that wasn't done, and why, in words. `status` and `code` are the API's. */
export class OperationRefused extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = 'OperationRefused';
		this.status = status;
		this.code = code;
	}
}

/** Everything there is to ask for now, in the order of the API's table. */
export async function operations(s?: Store): Promise<Operation[]> {
	const parts = await apiParts(s), schemas = allSchemas(parts), names = new Map(allPlugins().map((p) => [p.id, p.name]));
	const scopes = [...SCOPES, ...parts.scopes];
	return allRoutes(parts).filter((r) => !NOT_HERE.has(r.op) && r.visitor !== 'only').map((r) => ({
		op: r.op, summary: r.summary, description: r.description ?? '', area: r.plugin ? names.get(r.plugin) ?? r.plugin : areaOf(r.path), ...(r.plugin ? { plugin: r.plugin } : {}),
		writes: !!r.writes, undoes: !!r.undoes, ...(r.outside ? { outside: true as const } : {}), input: inputOf(r, schemas), output: outputOf(r, schemas),
		allowed: (can) => rightsOf({ id: 0, name: '', role: '', device: '', session: '', permissions: [], can }, scopes).mayUse(r)
	}));
}

/**
 * Do one, as somebody on the staff.
 * @param op Its name, like `createBooking`.
 * @param args Its id, its query and its body in one object, as an assistant's tool takes them.
 * @param staffId Whose role decides, and whose name is on it.
 * @returns What the API would answer. What changes something is one transaction, unless it hands something to another system.
 * @throws {OperationRefused} When it isn't there, isn't allowed or was refused. Nothing of it stays.
 */
export async function operate(op: string, args: Record<string, unknown>, staffId: number, s?: Store): Promise<unknown> {
	const parts = await apiParts(s), route = NOT_HERE.has(op) ? undefined : allRoutes(parts).find((r) => r.op === op && r.visitor !== 'only');
	if (!route) throw new OperationRefused(404, 'not_found', 'The program can’t do this now. The plugin it belongs to may not be installed.');
	const person = await staffPerson(staffId, s);
	if (!person) throw new OperationRefused(403, 'not_allowed', 'The person this is done as is no longer on the staff.');
	const { may, mayUse } = rightsOf(person, [...SCOPES, ...parts.scopes]);
	if (!mayUse(route)) throw new OperationRefused(403, 'not_allowed', `${person.name}’s role doesn’t allow this (${route.summary.toLowerCase()}).`);
	let read: ReturnType<typeof readArgs>;
	try { read = readArgs(route, args, allSchemas(parts)); } catch (e) { throw new OperationRefused(400, 'bad_request', (e as Error).message); }
	const work = async () => {
		const answer = await one(route, read, may, person, s);
		if (answer.status >= 400) {
			const e = (answer.json as { error?: { code?: string; message?: string } } | undefined)?.error;
			throw new OperationRefused(answer.status, e?.code ?? 'refused', e?.message ?? 'It couldn’t be done.');
		}
		return answer.json ?? null;
	};
	return route.writes && !route.outside ? immediate(work, s) : work();
}

async function one(route: Route, read: { id: number | null; query: URLSearchParams; body: string }, may: (scope: string) => boolean, person: ApiPerson, s?: Store): Promise<ApiAnswer> {
	const staffId = person.id, ctx = await hookContext(s, {}, staffId), origin = ctx.core.origin(), by = {};
	if (route.plugin) return runApiPart(route.op, { ...read, may, by, can: (p) => person.can(p) }, origin, staffId, s);
	const none = async () => { throw new Error('Not from inside.'); };
	return answered(async () => HANDLERS[route.op as OpId]({ ctx: { ...ctx, origin, person, runPart: none, connect: none, signOut: none }, ...read, key: null, apps: false, may, by }));
}

/** Everything that can happen now: the core's events, then those of the plugins that are on. A plugin can't claim one of
 *  the core's actions, so a change the core made never goes by a plugin's name. */
export async function eventsNow(s?: Store) {
	const core = new Set(EVENTS.flatMap((e) => e.actions));
	const more = (await pluginEvents(s)).map((e) => ({ ...e, actions: e.actions.filter((a) => !core.has(a)) })).filter((e) => e.actions.length);
	return [...EVENTS, ...more];
}
