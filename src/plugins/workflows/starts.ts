// Starting a workflow from outside itself: somebody presses its button (and answers what it asks first), or another
// system posts to its address.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { IncomingAnswer, PublicContext } from '../../lib/plugin-api.ts';
import { parseDay } from '../kit.ts';
import { advance, startRun, type RunRow } from './engine.ts';
import { flowRow, K, parse, R, secretFits, versionRow, type FlowRow } from './store.ts';
import { readForm, type Ask } from './triggers.ts';


/** What somebody has to answer before this one starts. */
export const asksOf = (flow: string): Ask[] => { const r = readForm(parse(flow).trigger.set.form); return r.ok ? r.asks : []; };

/** The answers, as their kind of value; or the first that is missing or wrong. */
export function readAnswers(asks: Ask[], said: (key: string) => string, zone: string): { ok: true; form: Record<string, unknown> } | { ok: false; field: string; message: string } {
	const form: Record<string, unknown> = {};
	for (const a of asks) {
		const v = said(a.key).trim().slice(0, 2000);
		const no = (message: string) => ({ ok: false as const, field: a.key, message });
		if (a.type === 'yesno') { form[a.key] = /^(yes|true|on|1)$/i.test(v); continue; }
		if (!v) { if (a.required) return no(`Answer “${a.label}”.`); form[a.key] = null; continue; }
		if (a.type === 'number' && !/^-?\d{1,12}(?:\.\d{1,6})?$/.test(v)) return no(`“${a.label}” takes a number.`);
		if (a.type === 'day' && !parseDay(v, zone)) return no(`“${a.label}” takes a day.`);
		form[a.key] = a.type === 'number' ? Number(v) : v;
	}
	return { ok: true, form };
}

/**
 * Starts one by hand: one that is made for it, or one on a schedule once more, before its time (its next time stays as it was).
 * @param i.press A key of this press, so a form that is sent twice starts it once.
 * @param i.admin Whether this person may publish workflows.
 */
export async function byHand(
	ctx: Ctx, id: number, i: { press: string; kind?: string; about?: number | null; admin: boolean; said: (key: string) => string }
): Promise<{ ok: true; run: number } | { ok: false; field?: string; message: string }> {
	const flow = await flowRow(ctx.db, id), v = await versionRow(ctx.db, flow?.version_id ?? null);
	if (!flow || !v || flow.status !== 'active' || !['hand', 'schedule'].includes(flow.starts)) return { ok: false, message: 'That workflow isn’t one to start by hand, or it is off.' };
	if (flow.starts === 'schedule') {
		if (!i.admin) return { ok: false, message: 'Only somebody who may publish workflows can run this one before its time.' };
		const r = await startRun(ctx, flow, { once: `h${ctx.staffId ?? 0}:${i.press.slice(0, 60)}`, trigger: { at: ctx.now.toISOString() }, by: ctx.staffId });
		return r ? { ok: true, run: r.id } : { ok: false, message: 'It was turned off just now.' };
	}
	const set = parse(v.flow).trigger.set;
	if (set.who === 'admins' && !i.admin) return { ok: false, message: 'Only somebody who may publish workflows can start this one.' };
	const kind = i.kind ?? '', about = i.about ?? null;
	if (kind && kind !== (set.on ?? '')) return { ok: false, message: 'That workflow doesn’t start from this page.' };
	const form = readAnswers(asksOf(v.flow), i.said, ctx.zone);
	if (!form.ok) return form;
	const r = await startRun(ctx, flow, { once: `h${ctx.staffId ?? 0}:${i.press.slice(0, 60)}`, trigger: { form: form.form }, kind, id: about, by: ctx.staffId });
	return r ? { ok: true, run: r.id } : { ok: false, message: 'It was turned off just now.' };
}
/** Goes on with a run right away instead of at the next minute, and waits a moment for it, so the page it leads to
 *  mostly shows what happened. What isn't done by then goes on by itself. */
export async function soon(ctx: Parameters<typeof advance>[0], run: number, how: Promise<{ ok: true } | { ok: false; message: string }>) {
	const r = await how;
	if (r.ok) await Promise.race([
		advance(ctx, run, { until: Date.now() + 5000 }).catch((e: Error) => console.error(`[workflows] run ${run}: ${e.message}`)),
		new Promise((done) => setTimeout(done, 2500))
	]);
	return r;
}
/** The workflows whose button stands on a record's page, for somebody to press. */
export async function buttonsFor(ctx: Pick<Ctx, 'db'>, kind: string): Promise<Array<Pick<FlowRow, 'id' | 'name'>>> {
	const rows = await ctx.db.all<{ id: number; name: string; live: string }>(
		`SELECT f.id, f.name, v.flow AS live FROM p_workflows_flows f JOIN p_workflows_versions v ON v.id = f.version_id WHERE f.status = 'active' AND f.starts = 'hand' ORDER BY f.name, f.id LIMIT 200`
	);
	return rows.filter((r) => parse(r.live).trigger.set.on === kind).map(({ id, name }) => ({ id: Number(id), name }));
}

/** The most one call may bring, and calls a minute for one workflow. */
const BODY_MAX = 256_000, A_MINUTE = 60;
/** Another system's call: `POST /in/workflows/start?w=12` with `Authorization: Bearer <secret>`. */
export async function fromWeb(ctx: PublicContext & { method: string; body: string; headers: Record<string, string> }): Promise<IncomingAnswer> {
	const say = (status: number, code: string, message: string): IncomingAnswer => ({ status, type: 'application/json', body: JSON.stringify({ error: { code, message } }) });
	const id = Number(/^\d{1,9}$/.exec(ctx.url.searchParams.get('w') ?? '')?.[0] ?? 0), flow = id ? await flowRow(ctx.db, id) : undefined;
	const said = /^Bearer\s+(\S{10,200})$/i.exec(ctx.headers.authorization ?? '')?.[1] ?? ctx.headers['x-workflow-secret'] ?? '';
	// One answer for a workflow that isn't here and a wrong secret, so nobody can find out which there are.
	if (!flow || !secretFits(flow.hook_hash, said)) return say(401, 'unauthorized', 'The secret is wrong.');
	if (ctx.method !== 'POST') return say(405, 'method', 'Post to this address.');
	if (Buffer.byteLength(ctx.body) > BODY_MAX) return say(413, 'too_large', 'At most 256 KB.');
	if (flow.status !== 'active' || flow.starts !== 'web') return say(409, 'off', 'This workflow is off.');
	let given: unknown = null;
	if (ctx.body.trim()) try { given = JSON.parse(ctx.body); } catch {
		if (!/x-www-form-urlencoded/i.test(ctx.headers['content-type'] ?? '')) return say(400, 'invalid', 'The body isn’t JSON.');
		given = Object.fromEntries(new URLSearchParams(ctx.body));
	}
	const key = (ctx.headers['idempotency-key'] ?? '').trim();
	if (key.length > 150) return say(400, 'invalid', 'The Idempotency-Key is at most 150 characters.');
	const once = key ? `w${key}` : `w:${crypto.randomUUID()}`;
	const before = key ? await ctx.db.get<Pick<RunRow, 'id'>>(`SELECT id FROM ${R} WHERE flow_id = ? AND once_key = ?`, id, once) : undefined;
	if (!before) {
		const minute = `web:${id}:${ctx.now.toISOString().slice(0, 16)}`,
			n = Number((await ctx.db.get<{ value: string }>(
				`INSERT INTO ${K} (key, value) VALUES (?, '1') ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(${K}.value AS INTEGER) + 1 AS TEXT) RETURNING value`,
				minute
			))!.value);
		if (n === 1) await ctx.db.run(`DELETE FROM ${K} WHERE key LIKE 'web:%' AND key NOT LIKE ?`, `%:${ctx.now.toISOString().slice(0, 16)}`);
		if (n > A_MINUTE) return say(429, 'too_many', 'At most 60 calls a minute. Try again in a minute.');
	}
	const r = await startRun(ctx, flow, { once, trigger: { given } });
	if (!r) return say(409, 'off', 'This workflow is off.');
	// It goes on once this is answered, instead of at the next minute.
	if (r.first) setTimeout(() => void advance({ ...ctx, staffId: null }, r.id, { until: Date.now() + 5000 }).catch((e: Error) => console.error(`[workflows] run ${r.id}: ${e.message}`)), 0);
	return { status: r.first ? 202 : 200, type: 'application/json', body: JSON.stringify({ run: r.id, first: r.first }) };
}
