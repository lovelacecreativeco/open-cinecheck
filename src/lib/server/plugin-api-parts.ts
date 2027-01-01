// The API addresses plugins add, and running one. One of the parts of plugins.ts.
import type { Plugin } from '../plugin-api.ts';
import { answered, fault } from '../api-kit.ts';
import type { ApiAnswer, ApiCall, ApiHost, ApiParts, ApiRequest } from '../plugin-api.ts';
import { type Store } from './db.ts';
import { AREA_OF, MENU_AREAS } from '../left-bar.ts';
import type { MenuGroup } from '../plugin-api.ts';
import { allPlugins, enabledPlugins, ctxFor } from './plugin-state.ts';

const API_OP = /^[a-z][A-Za-z0-9]{2,60}$/;
const API_PATH = /^(\/[a-z0-9][a-z0-9-]{0,40}|\/\{id\}){1,6}$/;
/** The routes of one plugin that can be answered: named, reached and run as ApiRoute says. */
const goodRoutes = (p: Plugin) =>
	(Array.isArray(p.apiRoutes) ? p.apiRoutes : []).filter(
		(r) => r && API_OP.test(r.op) && API_PATH.test(r.path) && r.path.split('{id}').length <= 2 && ['GET', 'POST', 'PATCH', 'DELETE'].includes(r.method) && (r.scope === null
			|| typeof r.scope === 'string') && typeof r.run === 'function' && !!r.ok?.schema &&
			// A header of its own only: never the caller's key, their cookies or where they come from.
			(r.headers ?? []).every((h) => /^x-[a-z][a-z-]{0,30}$/.test(h.name))
	);

/** What installed plugins add to the API (`apiRoutes`, `apiScopes`, `apiSchemas`). The first plugin to name an address,
 *  an operation, a scope or a shape has it. The plugin that answers the API puts its own before these. */
export async function apiParts(s?: Store): Promise<ApiParts> {
	const areaName = (g: MenuGroup) => MENU_AREAS.find((a) => a.key === AREA_OF[g])!.label;
	const on = (await enabledPlugins(s)).map((x) => x.plugin);
	const out: ApiParts = { routes: [], scopes: [], schemas: {}, off: [] };
	for (const p of on) {
		for (const { run: _run, ...r } of goodRoutes(p)) if (!out.routes.some((x) => x.op === r.op || (x.method === r.method && x.path === r.path))) out.routes.push({ ...r, plugin: p.id });
		for (const c of p.apiScopes ?? []) if (/^[a-z][a-z0-9-]{1,30}:[a-z]{2,20}$/.test(c?.key) && !out.scopes.some((x) => x.key === c.key)) out.scopes.push({
			key: c.key, label: String(c.label).slice(0, 80), hint: String(c.hint ?? '').slice(0, 300), permission: c.permission, area: areaName(p.menu?.[0]?.group ?? 'program')
		});
		for (const [name, shape] of Object.entries(p.apiSchemas ?? {})) if (/^[A-Z][A-Za-z0-9]{1,60}$/.test(name) && !Object.hasOwn(out.schemas, name)) out.schemas[name] = shape;
	}
	for (const p of allPlugins()) if (!on.some((x) => x.id === p.id)) for (const r of goodRoutes(p)) out.off.push({ method: r.method, path: r.path, plugin: p.name });
	return out;
}

/** Run one of those routes as its own plugin: its settings, its tables, and the person signed in from an app (or none). */
export async function runApiPart(op: string, call: ApiCall, origin: string, staffId: number | null, s?: Store): Promise<ApiAnswer> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		const r = goodRoutes(plugin).find((x) => x.op === op);
		if (r) return answered(async () => r.run({ ...(await ctxFor(s, settings, staffId)), origin }, call));
	}
	return fault(404, 'not_found', 'No such address.');
}

/**
 * A request to /api/v1/… (opencinecheck.com/docs/developers/api): answered by the first installed plugin with an `api` handler, or null when
 * none is installed. An app's token signs in the person it was made for, so what they do is on the record as theirs; a
 * key is the handler's to check.
 * @param req The request as read: its method, path, headers and body.
 * @param origin The address of this server, for links in the answer.
 * @returns The status, headers and body to send.
 */
export async function apiRequest(req: ApiRequest, origin: string, s?: Store): Promise<ApiAnswer | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (typeof plugin.api !== 'function') continue;
		const apps = await import('./app-sign-in.ts');
		const token = /^Bearer\s+(cca_\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
		const person = token ? await apps.staffForApp(token, new Date(), s) : null;
		const host: ApiHost = {
			origin,
			person,
			runPart: (op, call) => runApiPart(op, call, origin, person?.id ?? null, s),
			connect: async (code, device) => {
				const r = await apps.connectApp(code, device, new Date(), s);
				const who = r && (await apps.staffForApp(r.token, new Date(), s));
				return r && who ? { token: r.token, expires: r.expires, person: who } : null;
			},
			signOut: async () => void (person && (await apps.endApp(person.session, person.id, person.id, s)))
		};
		return await plugin.api({ ...(await ctxFor(s, settings, person?.id ?? null)), ...host }, req);
	}
	return null;
}
