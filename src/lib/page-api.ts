// What a person does on a plugin's page, as API addresses (src/lib/plugin-api.md "Adding to the API"). An address made here reads
// JSON, fills in the page's own form and runs the page's own action, so a program, an assistant and a workflow are held to
// the same rules and hear the same words as the person who presses the button. Lists and single records are read straight
// from the plugin's tables, by the columns it names. A plugin describes both and `withPageApi` adds them.
import type { ApiContext as Ctx } from './types/plugin-context.ts';
import { Bad, fault, fields, intParam, isoTime, isId, notFound, ok, page as pageOf, PAGE, paged } from './api-kit.ts';
import { toWall } from './wall.ts';
import type { ApiAnswer, ApiCall, ApiParam, ApiRoute, ApiScope, HookContext, PageContext, Plugin, PluginPage } from './plugin-api.ts';

type Json = Record<string, unknown>;
type Row = Json & { id: number };

/** One thing an address takes: which box of the page's form it fills, what it may hold, and how it is written there. */
export interface Box { box: string; schema: Json; required?: boolean; write(v: unknown, name: string, zone: string): string }
const box = (name: string, schema: Json, description: string, required: boolean, write: Box['write']): Box =>
	({ box: name, schema: { ...schema, ...(description ? { description } : {}) }, required, write });
const refuse = (name: string, words: string): never => { throw new Bad(`\`${name}\` must be ${words}.`, name); };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Text, at most `max` characters. */
export const textBox = (form: string, max: number, description = '', required = false) =>
	box(form, { type: 'string', maxLength: max }, description, required, (v, n) => (typeof v !== 'string' ? refuse(n, 'text') : v.length > max ? refuse(n, `at most ${max} characters`) : v));
/** A whole number from `min` to `max`. */
export const wholeBox = (form: string, min: number, max: number, description = '', required = false) =>
	box(
		form, { type: 'integer', minimum: min, maximum: max }, description, required,
		(v, n) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? String(v) : refuse(n, `a whole number from ${min} to ${max}`))
	);
/** The id of a record. `before` is what the page's own box puts in front of it (`m12` for a model). */
export const idBox = (form: string, description = '', required = false, before = '') =>
	box(form, { type: 'integer' }, description, required, (v, n) => (isId(v) ? `${before}${v}` : refuse(n, 'an id')));
/** Money, in whole cents. */
export const centsBox = (form: string, description = '', required = false) =>
	box(
		form, { type: 'integer', minimum: 0 }, description, required,
		(v, n) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1e11
			? `${Math.floor((v as number) / 100)}.${String((v as number) % 100).padStart(2, '0')}`
			: refuse(n, 'whole cents, 0 or more'))
	);
/** A moment, ISO 8601 with a time zone. */
export const timeBox = (form: string, description = '', required = false) => box(form, { type: 'string', format: 'date-time' }, description, required, (v, n, zone) => toWall(isoTime(v, n), zone));
/** A day, YYYY-MM-DD. */
export const dayBox = (form: string, description = '', required = false) =>
	box(form, { type: 'string', format: 'date' }, description, required, (v, n) => (typeof v === 'string' && DAY.test(v) ? v : refuse(n, 'a day like 2026-12-10')));
/** Yes or no: `no` leaves the box unticked. */
export const yesBox = (form: string, description = '', value = 'yes') =>
	box(form, { type: 'boolean' }, description, false, (v, n) => (typeof v === 'boolean' ? (v ? value : '') : refuse(n, 'true or false')));
/** One of a few words. */
export const oneBox = (form: string, values: readonly string[], description = '', required = false) =>
	box(form, { type: 'string', enum: [...values] }, description, required, (v, n) => (values.includes(v as string) ? (v as string) : refuse(n, `one of ${values.join(', ')}`)));

/** A kind of record an address answers with, and the two addresses that read it. */
export interface PageRecord {
	/** The name of its shape (`Incident`). */
	schema: string;
	/** In words, after "No": "incident". */
	word: string;
	table: string;
	/** Each field: how it is read (SQL on the table called `t`) and what it holds. `id` is always there. */
	fields: Record<string, [sql: string, schema: Json]>;
	/** Rows that are there to be read (SQL on `t`). */
	where?: string;
	/** Fields that take another look, filled in for the rows of one answer. */
	more?: { fields: Record<string, Json>; read(ctx: HookContext, rows: Row[]): Promise<void> };
	/** Reads one another way, for a record whose shape and addresses the plugin has already (then `fields` is empty). */
	one?(ctx: HookContext, id: number): Promise<Row | undefined>;
	/** The addresses: `GET path` and `GET path/{id}`. */
	path: string;
	list?: { op: string; summary: string; description?: string; only?: Record<string, { sql: string; param: Omit<ApiParam, 'name'> }> };
	get?: { op: string; summary: string; description?: string };
	/** Whose scope: `invoices` for `invoices:read`. Left out: the plugin's. */
	scope?: string;
	/** The right to read it, when the plugin's own page asks for more than using the plugin: `staffing.admin`. */
	permission?: string;
}
/** One button of a page, as an address. */
export interface PageAct {
	op: string;
	path: string;
	method?: 'POST' | 'PATCH' | 'DELETE';
	/** The page (`''` for the first) and the name of its action. */
	page: string;
	action: string;
	summary: string;
	description?: string;
	/** What it takes, by the name a program sends. */
	takes?: Record<string, Box>;
	/** The form's box for `{id}`. */
	id?: string;
	idOf?: string;
	/** What the form holds for what was left out: what is there now, or a tick the address itself stands for. */
	fill?(ctx: HookContext, id: number | null, sent: Json): Json | Promise<Json>;
	/** Boxes made from more than one of the things it was sent, written last. */
	join?(sent: Json): Json;
	/** The shape it answers with, one of the plugin's records; left out, the page's own words (`Said`). */
	answers?: string;
	/** Which record that is: the new one, or found from the id in the address. Left out: the address's own. */
	which?: 'made' | ((ctx: HookContext, id: number | null) => Promise<number | null>);
	/** Look at the page's answer first: an answer of its own, or null for the usual one. */
	look?(answer: Json, ctx: HookContext): ApiAnswer | null;
	undoes?: boolean;
	/** It emails at once, or waits for another system (`ApiRoute.outside`). */
	outside?: true;
	scope?: string;
}
/** One of the plugin's PDFs (`files`), as an address that answers with the shape `Paper`. A workflow's email can carry it. */
export interface PagePaper {
	op: string;
	/** With `{id}` in it. */
	path: string;
	summary: string;
	/** In words, after "No": "invoice". */
	word: string;
	/** Its name in the plugin's `files`, and what the id is called in its address (`id` when left out). */
	file: string;
	by?: string;
	/** Whose scope: `invoices` for `invoices:read`. Left out: the plugin's. */
	scope?: string;
}
/** Everything `withPageApi` adds: the plugin's scopes, the records it answers with, the buttons that become addresses and its papers. */
export interface PageApi { scope: string; scopes: ApiScope[]; records?: PageRecord[]; acts?: PageAct[]; papers?: PagePaper[] }

const readOne = async (ctx: HookContext, k: PageRecord, id: number | null) => (!id || !isId(id) ? undefined : k.one ? k.one(ctx, id) : (await rowsOf(ctx, k, 't.id = ?', [id], 1))[0]);
async function rowsOf(ctx: HookContext, k: PageRecord, where: string, values: unknown[], limit: number): Promise<Row[]> {
	const cols = Object.entries(k.fields).map(([name, [sql]]) => `${sql} AS "${name}"`);
	const rows = await ctx.db.all<Row>(`SELECT t.id AS id, ${cols.join(', ')} FROM ${k.table} t WHERE ${where}${k.where ? ` AND ${k.where}` : ''} ORDER BY t.id LIMIT ?`, ...values, limit);
	for (const r of rows) {
		r.id = Number(r.id);
		for (const [name, [, s]] of Object.entries(k.fields)) if (r[name] !== null) r[name] = s.type === 'boolean' ? !!Number(r[name]) : s.type === 'integer' ? Number(r[name]) : r[name];
	}
	await k.more?.read(ctx, rows);
	return rows;
}

function reads(k: PageRecord, scope: string, permission: string): ApiRoute[] {
	const out: ApiRoute[] = [], common = { method: 'GET' as const, scope: `${k.scope ?? scope}:read`, permission: k.permission ?? permission }, only = Object.entries(k.list?.only ?? {});
	if (k.list)
		out.push({
			...common, op: k.list.op, path: k.path, summary: k.list.summary, description: k.list.description, query: [
				...PAGE.slice(0, 2), ...only.map(([name, o]) => ({ name, ...o.param }))
			], ok: { status: 200, schema: k.schema, list: true },
			async run(ctx, { query }) {
				const { limit, after } = pageOf(query), where = ['t.id > ?'], values: unknown[] = [after];
				for (const [name, o] of only) {
					const v = o.param.type === 'integer' ? intParam(query, name) : query.get(name) || null;
					if (v === null) continue;
					if (o.param.values && !o.param.values.includes(String(v))) throw new Bad(`\`${name}\` is one of ${o.param.values.join(', ')}.`, name);
					where.push(o.sql);
					if (o.sql.includes('?')) values.push(v);
				}
				return ok(paged(await rowsOf(ctx, k, where.join(' AND '), values, limit + 1), limit));
			}
		});
	if (k.get)
		out.push({
			...common, op: k.get.op, path: `${k.path}/{id}`, summary: k.get.summary, description: k.get.description, idOf: `The ${k.word}.`,
			ok: { status: 200, schema: k.schema },
			run: async (ctx, { id }) => { const r = await readOne(ctx, k, id); return r ? ok(r) : notFound(k.word); }
		});
	return out;
}

/** The page's context for somebody at the API. A key is nobody: it holds what its scopes say of this plugin, no more. */
function pageCtx(ctx: Ctx, call: ApiCall, plugin: string, manage: string): PageContext {
	const boss = call.can ? call.can(`${plugin}.admin`) : call.may(manage);
	const can = call.can ?? ((p: string) => p === `${plugin}.use` || (boss && p === `${plugin}.admin`));
	const core = Object.keys(call.by).length ? { ...ctx.core, audit: ((action, entity, id, data) => ctx.core.audit(action, entity, id, { ...data, ...call.by })) as typeof ctx.core.audit } : ctx.core;
	return {
		db: ctx.db, core, settings: ctx.settings, now: ctx.now, zone: ctx.zone, terms: ctx.terms ?? {}, program: ctx.program, can,
		url: new URL(`/p/${plugin}`, ctx.origin || 'http://localhost'), staffId: ctx.staffId as number, staffRole: boss ? 'admin' : 'staff'
	};
}

function paper(p: PagePaper, files: NonNullable<Plugin['files']>, plugin: string, api: PageApi): ApiRoute {
	const file = files[p.file];
	if (!file) throw new Error(`${plugin} has no file “${p.file}”.`);
	return {
		op: p.op, method: 'GET', path: p.path, scope: `${p.scope ?? api.scope}:read`, permission: `${plugin}.${file.admin ? 'admin' : 'use'}`, summary: p.summary, description: 'As the page prints it, in `base64`.', idOf: `The ${p.word}.`, ok: { status: 200, schema: 'Paper' },
		async run(ctx, call) {
			const c = pageCtx(ctx, call, plugin, `${api.scope}:manage`);
			c.url.searchParams.set(p.by ?? 'id', String(call.id));
			const out = await file.make(c);
			if (out.missing !== undefined) return notFound(p.word);
			// A paper that can't be made says why in words, as a file of text.
			if (out.type === 'text/plain') return fault(409, 'refused', String(out.body).slice(0, 300) || 'That paper can’t be made now.');
			return ok({ filename: out.filename, base64: Buffer.from(out.body as Uint8Array).toString('base64') });
		}
	};
}

function act(a: PageAct, pages: Record<string, PluginPage>, plugin: string, api: PageApi): ApiRoute {
	const p = pages[a.page], run = p?.actions?.[a.action];
	if (!run) throw new Error(`${plugin} has no action “${a.action}” on its page “${a.page}”.`);
	const admin = !!p.admin || !!p.adminActions?.includes(a.action), scope = a.scope ?? api.scope, takes = Object.entries(a.takes ?? {}), k = api.records?.find((x) => x.schema === a.answers);
	const made = a.which === 'made';
	return {
		op: a.op, method: a.method ?? 'POST', path: a.path, scope: `${scope}:${admin ? 'manage' : 'write'}`, permission: admin
			? `${plugin}.admin`
			: p.permission ?? `${plugin}.use`, writes: true, ...(a.takes ? { refuses: [422] } : {}), ...(a.undoes ? { undoes: true } : {}), ...(a.outside ? { outside: true as const } : {}),
		summary: a.summary, ...(a.description ? { description: a.description } : {}), ...(a.idOf ? { idOf: a.idOf } : {}), ...(takes.length ? { body: bodyName(a.op) } : {}), ok: {
			status: made ? 201 : 200, schema: k?.schema ?? 'Said'
		},
		async run(ctx, call) {
			const sent = takes.length ? read(call.body, a.takes!) : {}, form = new FormData();
			for (const [name, v] of Object.entries((await a.fill?.(ctx, call.id, sent)) ?? {})) if (v !== null && v !== undefined && v !== false) form.set(name, String(v));
			for (const [name, b] of takes) if (sent[name] !== undefined) {
				const w = sent[name] === null ? '' : b.write(sent[name], name, ctx.zone);
				if (b.schema.type === 'boolean' && !w) form.delete(b.box); else form.set(b.box, w);
			}
			for (const [name, v] of Object.entries(a.join?.(sent) ?? {})) if (v !== null && v !== undefined) form.set(name, String(v));
			if (a.id) form.set(a.id, String(call.id ?? 0));
			const newest = async () => Number((await ctx.db.get<{ id: number | null }>(`SELECT max(id) AS id FROM ${k!.table}`))?.id ?? 0);
			const work = async (): Promise<ApiAnswer> => {
				const before = made && k ? await newest() : 0;
				const r = (await run({ ...pageCtx(ctx, call, plugin, `${scope}:manage`), form })) as Json;
				const own = a.look?.(r, ctx);
				if (own) return own;
				// An email that is waiting goes by itself: saying no would have it sent twice.
				if (r.ok === false && !r.waiting) return said(r, takes);
				if (!k) return ok({ message: String(r.message ?? 'Done.') });
				const last = made ? await newest() : 0;
				// Nothing new: the page went to the one that was there already.
				const id = made ? (typeof r.made === 'number' ? r.made : last > before ? last : Number(/[?&]id=(\d+)/.exec(String(r.redirect ?? ''))?.[1])) : typeof a.which === 'function' ? await a.which(ctx, call.id) : call.id;
				const row = await readOne(ctx, k, id);
				return row ? ok(row, made ? 201 : 200) : notFound(k.word);
			};
			// The record it made is the newest one only while nobody else is writing.
			return made ? ctx.core.transaction(work) : work();
		}
	};
}
/** The page's no, in the API's one shape: about a field it was sent, or about how things stand. */
function said(r: Json, takes: Array<[string, Box]>): ApiAnswer {
	const errors = Object.entries((r.errors ?? {}) as Record<string, string>), first = errors[0], name = first && takes.find(([, b]) => b.box === first[0])?.[0];
	const words = errors.length > 1 || (first && /^(Not |Check )/.test(String(r.message))) ? errors.map(([, w]) => w).join(' ') : String(r.message ?? 'That can’t be done now.');
	return errors.length ? fault(422, 'invalid', words, name) : fault(409, 'refused', words);
}
function read(body: string, takes: Record<string, Box>): Json {
	const none = !Object.values(takes).some((b) => b.required) && /^\s*(\{\s*\})?\s*$/.test(body), v = none ? {} : fields(body, Object.keys(takes));
	for (const [name, b] of Object.entries(takes)) if (b.required && (v[name] === undefined || v[name] === null || v[name] === '')) throw new Bad(`\`${name}\` is needed.`, name);
	return v;
}
const bodyName = (op: string) => `${op[0].toUpperCase()}${op.slice(1)}Body`;

/**
 * Add addresses for a plugin's pages to the plugin.
 * @param plugin The plugin, with its pages.
 * @param api Its scopes, the records it answers with, and which buttons and papers become addresses.
 * @returns The same plugin, with them added to its own `apiScopes`, `apiSchemas` and `apiRoutes`.
 * @throws When an address names a page, an action or a file the plugin doesn't have.
 */
export function withPageApi(plugin: Plugin, api: PageApi): Plugin {
	const pages = plugin.pages ?? {}, records = api.records ?? [], acts = api.acts ?? [];
	const schemas: Record<string, Json> = Object.fromEntries(
		records.filter((k) => !k.one).map((k) =>
			[k.schema, { type: 'object', properties: { id: { type: 'integer' }, ...Object.fromEntries(Object.entries(k.fields).map(([n, [, s]]) => [n, s])), ...k.more?.fields } }])
	);
	for (const a of acts) if (a.takes) {
		const need = Object.entries(a.takes).filter(([, b]) => b.required).map(([n]) => n);
		schemas[bodyName(a.op)] = { type: 'object', ...(need.length ? { required: need } : {}), properties: Object.fromEntries(Object.entries(a.takes).map(([n, b]) => [n, b.schema])) };
	}
	return {
		...plugin,
		apiScopes: [...(plugin.apiScopes ?? []), ...api.scopes],
		apiSchemas: { ...plugin.apiSchemas, ...schemas },
		apiRoutes: [
			...(plugin.apiRoutes ?? []), ...records.flatMap((k) => reads(k, api.scope, `${plugin.id}.use`)),
			...(api.papers ?? []).map((p) => paper(p, plugin.files ?? {}, plugin.id, api)), ...acts.map((a) => act(a, pages, plugin.id, api))
		]
	};
}
