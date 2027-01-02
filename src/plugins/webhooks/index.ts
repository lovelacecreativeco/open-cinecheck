// Webhooks: tell other systems what happened (a booking made, gear out and in, a borrower saved…) by posting JSON to
// addresses an administrator adds. Events come from the audit log after each change is saved, so nothing is sent for
// a change that was rolled back. Each post is signed (HMAC-SHA256 with the endpoint's own secret), retried with
// backoff when it fails, and listed in a delivery log. By default a payload holds ids and counts only; names and
// emails go only to an endpoint that has "Include names and emails" ticked.
import { readJson } from '../../lib/json.ts';
import { insideProblem, urlProblem } from '../net.ts';
export { privateHost, urlProblem } from '../net.ts';
import { EVENTS as CORE, type CoreEvent } from '../../lib/events.ts';
import { createHmac, randomBytes } from 'node:crypto';
import type { Block, HookContext, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { mig, str, intOf, when, notice, inSiteWords } from '../kit.ts';
import { perPlace } from '../../lib/per-place.ts';

const E = 'p_webhooks_endpoints';
const D = 'p_webhooks_deliveries';
const S = 'p_webhooks_state';

/** The core's events, each once, and two of Pricing's under the names they first had. */
export const EVENTS: CoreEvent[] = [
	...CORE.filter((e) => !e.part),
	{ type: 'invoice.created', actions: ['invoice_created'], about: 'invoice', label: 'An invoice is made (Pricing plugin)' },
	{ type: 'invoice.paid', actions: ['invoice_paid'], about: 'invoice', label: 'An invoice is paid (Pricing plugin)' }
];
type Ev = { type: string; actions: string[]; label: string };
/** The core's events, then those installed plugins declare (their types start with the plugin's id). A plugin can't
 *  claim one of the core's actions, so a core change is never sent under a plugin's name. */
export async function allEvents(ctx: { core: HookContext['core'] }): Promise<Ev[]> {
	const core = new Set(EVENTS.flatMap((e) => e.actions));
	const more = (await ctx.core.pluginEvents()).filter((e) => e.plugin !== 'webhooks').map((e) =>
		({ type: e.type, label: e.label, actions: e.actions.filter((a) => !core.has(a)) })).filter((e) => e.actions.length);
	return [...EVENTS, ...more];
}
const typeOf = (list: Ev[], action: string) => list.find((e) => e.actions.includes(action))?.type ?? null;

/** Minutes to wait before each retry; after the last, the delivery is marked failed. */
export const BACKOFF_MIN = [1, 5, 30, 120, 360];
export const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const PER_TICK = 50;
const TIMEOUT_MS = 10_000;

/** The signature header: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">. */
export function sign(secret: string, body: string, t: number): string {
	return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

interface Endpoint { id: number; url: string; events: string; secret: string; details: number; active: number; created_at: string }

async function details(ctx: HookContext, entity: string, id: number | null): Promise<Record<string, unknown>> {
	if (entity !== 'booking' || id === null) return {};
	const b = await ctx.db.get<{ status: string; pickup_at: string; return_at: string; borrower_id: number; name: string; email: string }>(
		`SELECT b.status, b.pickup_at, b.return_at, b.borrower_id, w.name, w.email FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.id = ?`,
		id
	);
	return b ? { booking: { status: b.status, pickup_at: b.pickup_at, return_at: b.return_at, borrower: { id: b.borrower_id, name: b.name, email: b.email } } } : {};
}

/** New audit rows become deliveries for each endpoint that wants them. The cursor only moves forward. */
export async function collect(ctx: HookContext): Promise<number> {
	// One transaction holding the write lock: the timer, "Send what's waiting now" and a second server can't read the
	// same cursor and queue an event twice (the unique index refuses a twin anyway).
	return ctx.core.transaction(() => collectNow(ctx));
}
async function collectNow(ctx: HookContext): Promise<number> {
	let cur = Number((await ctx.db.get<{ value: string }>(`SELECT value FROM ${S} WHERE key = 'cursor'`))?.value ?? 0);
	// Installed again after a while off: nothing from the gap is sent, as the uninstall question says. The cursor jumps
	// to the moment it was switched on.
	const on = Number((await ctx.db.get<{ id: number | null }>(`SELECT max(id) AS id FROM audit_log WHERE action = 'plugin_on' AND data LIKE ?`, '%"plugin":"webhooks"%'))?.id ?? 0);
	if (on > cur) {
		cur = on;
		await ctx.db.run(`UPDATE ${S} SET value = ? WHERE key = 'cursor'`, String(on));
	}
	const rows = await ctx.db.all<{ id: number; at: string; action: string; entity: string; entity_id: number | null; data: string }>(
		`SELECT id, at, action, entity, entity_id, data FROM audit_log WHERE id > ? ORDER BY id LIMIT 500`,
		cur
	);
	if (!rows.length) return 0;
	const eps = await ctx.db.all<Endpoint>(`SELECT * FROM ${E} WHERE active = 1`);
	const list = await allEvents(ctx);
	let made = 0;
	for (const r of rows) {
		const type = typeOf(list, r.action);
		if (!type) continue;
		const data = readJson<Record<string, unknown>>(r.data, {});
		for (const ep of eps) {
			if (ep.events !== '*' && !ep.events.split(',').includes(type)) continue;
			const payload = { id: `evt_${r.id}`, type, at: r.at, data: { [r.entity + '_id']: r.entity_id, ...data, ...(ep.details ? await details(ctx, r.entity, r.entity_id) : {}) } };
			made += (await ctx.db.run(
				`INSERT INTO ${D} (endpoint_id, event_id, type, payload, status, attempts, next_at, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?) ON CONFLICT (endpoint_id, event_id) DO NOTHING`,
				ep.id, r.id, type, JSON.stringify(payload), ctx.now.toISOString(), ctx.now.toISOString()
			)).changes;
		}
	}
	await ctx.db.run(`UPDATE ${S} SET value = ? WHERE key = 'cursor'`, String(rows[rows.length - 1].id));
	return made;
}

/** Post one delivery. 2xx is sent; anything else waits for the next retry, or fails after the last. */
async function deliver(
	ctx: HookContext,
	d: { id: number; payload: string; attempts: number; url: string; secret: string; /** A test: one try, never retried. */ once?: boolean },
	fetcher: typeof fetch
): Promise<boolean> {
	const secret = ctx.core.unseal(d.secret);
	// Stamped as it leaves, not when the run began: a long queue to a slow receiver kept minutes-old times that
	// receivers reject.
	const t = Math.floor(Date.now() / 1000);
	let status = 0;
	let error = '';
	// A name is resolved at each post: one that points at the cloud's metadata service is refused (security audit).
	const inside = secret ? await insideProblem(new URL(d.url).hostname) : null;
	if (!secret) error = 'Its secret can’t be read, because the server’s key was changed. Make a new secret for this endpoint.';
	else if (inside) error = inside;
	else
		try {
			const r = await fetcher(d.url, {
				method: 'POST',
				redirect: 'manual',
				headers: { 'content-type': 'application/json', 'user-agent': 'CineCheck-Webhooks/1', 'x-cinecheck-signature': sign(secret, d.payload, t), 'x-cinecheck-delivery': String(d.id) },
				body: d.payload,
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			status = r.status;
			await r.body?.cancel().catch(() => undefined);
			if (r.status < 200 || r.status >= 300) error = r.status >= 300 && r.status < 400 ? `It answered ${r.status} (a redirect; webhooks don’t follow them).` : `It answered ${r.status}.`;
		} catch (e) {
			const name = (e as Error).name;
			error = name === 'TimeoutError' || name === 'AbortError' ? `No answer in ${TIMEOUT_MS / 1000} seconds.` : 'It couldn’t be reached.';
		}
	const attempts = d.attempts + 1;
	if (!error) {
		await ctx.db.run(`UPDATE ${D} SET status = 'sent', attempts = ?, last_status = ?, last_error = '', sent_at = ? WHERE id = ?`, attempts, status, ctx.now.toISOString(), d.id);
		return true;
	}
	const done = attempts >= MAX_ATTEMPTS || !!d.once;
	const next = new Date(ctx.now.getTime() + (BACKOFF_MIN[attempts - 1] ?? 0) * 60_000).toISOString();
	await ctx.db.run(`UPDATE ${D} SET status = ?, attempts = ?, last_status = ?, last_error = ?, next_at = ? WHERE id = ?`, done ? 'failed' : 'pending', attempts, status || null, error, next, d.id);
	return false;
}

/** One run at a time in this process: the minute tick and "Send what's waiting now" share it, so a press while the
 *  tick is sending waits for that run instead of posting the same deliveries again. */
const turn = perPlace<{ running: Promise<{ made: number; sent: number; failed: number }> | null }>(() => ({ running: null }));

/** Collect new events, then post what is due. `fetcher` is for tests. */
export function runDeliveries(ctx: HookContext, fetcher: typeof fetch = fetch): Promise<{ made: number; sent: number; failed: number }> {
	if (turn.running) return turn.running;
	const run = deliverDue(ctx, fetcher).finally(() => {
		if (turn.running === run) turn.running = null;
	});
	turn.running = run;
	return run;
}

async function deliverDue(ctx: HookContext, fetcher: typeof fetch): Promise<{ made: number; sent: number; failed: number }> {
	const made = await collect(ctx);
	const now = ctx.now.toISOString();
	const due = await ctx.db.all<{ id: number; endpoint_id: number; payload: string; attempts: number; url: string; secret: string }>(
		`SELECT d.id, d.endpoint_id, d.payload, d.attempts, e.url, e.secret FROM ${D} d JOIN ${E} e ON e.id = d.endpoint_id WHERE d.status = 'pending' AND d.next_at <= ? AND e.active = 1 ORDER BY d.id LIMIT ${PER_TICK}`,
		now
	);
	// Each delivery is claimed before it is posted (its next try moved past the time-out), so a second server or a
	// run that overlaps this one never posts it again. A claim that changes nothing was taken by someone else.
	const byEndpoint = new Map<number, typeof due>();
	for (const d of due) byEndpoint.set(d.endpoint_id, [...(byEndpoint.get(d.endpoint_id) ?? []), d]);
	let sent = 0;
	let failed = 0;
	// Endpoints in parallel, each endpoint's deliveries in order: a dead receiver no longer holds up a healthy one.
	await Promise.all(
		[...byEndpoint.values()].map(async (list) => {
			for (const d of list) {
				// The hold is counted from this post, not the run's start.
				const hold = new Date(Math.max(Date.now(), ctx.now.getTime()) + 2 * TIMEOUT_MS).toISOString();
				const claim = await ctx.db.run(`UPDATE ${D} SET next_at = ? WHERE id = ? AND status = 'pending' AND next_at <= ?`, hold, d.id, now);
				if (!claim.changes) continue;
				if (await deliver(ctx, d, fetcher)) sent++;
		else failed++;
			}
		})
	);
	// Keep the log short: sent and failed deliveries older than 30 days go.
	await ctx.db.run(`DELETE FROM ${D} WHERE status <> 'pending' AND created_at < ?`, new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString());
	return { made, sent, failed };
}

const eventList = (v: string) => (v === '*' ? 'Everything' : v.split(',').map((t) => EVENTS.find((e) => e.type === t)?.type ?? t).join(', '));

async function page(ctx: PageContext): Promise<{ title: string; intro: string; blocks: Block[] }> {
	const eps = await ctx.db.all<Endpoint>(`SELECT * FROM ${E} ORDER BY id`);
	const recent = await ctx.db.all<{ id: number; type: string; status: string; attempts: number; last_status: number | null; last_error: string; created_at: string; next_at: string; url: string }>(
		`SELECT d.id, d.type, d.status, d.attempts, d.last_status, d.last_error, d.created_at, d.next_at, e.url FROM ${D} d JOIN ${E} e ON e.id = d.endpoint_id ORDER BY d.id DESC LIMIT 50`
	);
	const counts = await ctx.db.all<{ status: string; n: number }>(`SELECT status, count(*) AS n FROM ${D} GROUP BY status`);
	const c = (s: string) => Number(counts.find((x) => x.status === s)?.n ?? 0);
	const blocks: Block[] = [];
	const why = ctx.core.secretsProblem();
	if (why) blocks.push(notice('warn', 'Endpoints can’t be added yet', why));
	// How it is going, as a sentence; a warning only when something failed or is stuck (four big tiles
	// read the same whether all was well or not, and one repeated the endpoint table under it).
	const failed = c('failed'), waiting = c('pending'), sent = c('sent');
	if (failed) blocks.push(
		notice('error', `${failed} ${failed === 1 ? 'delivery' : 'deliveries'} failed`, 'Each was tried 6 times. See why under Recent deliveries, fix the receiving end, then Try again.')
	);
	if (eps.length) blocks.push({
		type: 'text', muted: true,
		text: `${sent ? `${sent} sent in the last 30 days` : 'Nothing sent in the last 30 days'}${waiting ? `, ${waiting} waiting to go` : ', nothing waiting'}${failed ? '' : ', none failed'}.`
	});
	blocks.push({
		type: 'table',
		caption: 'Endpoints',
		columns: ['Address', 'Events', 'Payload', 'Status'],
		empty: 'No endpoints yet. Add one below.',
		rows: eps.map((e) => ({
			cells: [e.url, eventList(e.events), e.details ? 'With names and emails' : 'Ids and counts', e.active ? { text: 'On', tone: 'ok' as const } : { text: 'Paused', tone: 'warn' as const }],
			actions: [
				{ label: 'Send a test', action: 'test', values: { id: e.id } },
				{ label: e.active ? 'Pause' : 'Turn on', action: 'toggle', values: { id: e.id } },
				{ label: 'Make a new secret', action: 'rotate', values: { id: e.id }, confirm: 'The old secret stops working at once. Update the receiving end with the new one.' },
				{ label: 'Delete', action: 'remove', values: { id: e.id }, confirm: 'Delete this endpoint and its delivery log?', tone: 'danger' as const }
			]
		}))
	});
	blocks.push({
		type: 'fold',
		title: 'Add an endpoint',
		id: 'add',
		open: eps.length === 0,
		blocks: [
			{
				type: 'form',
				action: 'add',
				submit: 'Add the endpoint',
				fields: [
					{
						name: 'url', label: 'Address to post to', type: 'text', max: 600, required: true,
						hint: 'Like https://hooks.example.org/cinecheck. Your server checks the X-CineCheck-Signature header with the secret shown after you add it.'
					},
					{ name: 'all', label: 'Every event', type: 'checkbox', value: true, hint: 'Untick to choose below.' },
					...(await allEvents(ctx)).map((ev) => ({ name: `ev_${ev.type}`, label: `${ev.label} (${ev.type})`, type: 'checkbox' as const })),
					{
						name: 'details', label: 'Include names and emails', type: 'checkbox',
						hint: 'Off: a payload holds ids and counts only. On: booking events also carry the borrower’s name and email and the booking’s times.'
					}
				]
			}
		]
	});
	blocks.push({
		type: 'table',
		caption: 'Recent deliveries',
		columns: ['When', 'Event', 'To', 'Result', 'Tries'],
		empty: 'Nothing sent yet.',
		rows: recent.map((d) => ({
			cells: [
				when(d.created_at, ctx.zone),
				d.type,
				d.url,
				d.status === 'sent'
					? { text: `Sent${d.last_status ? ` (${d.last_status})` : ''}`, tone: 'ok' as const }
					: d.status === 'failed'
						? { text: `Failed: ${d.last_error}`, tone: 'danger' as const }
						: { text: d.attempts ? `Retrying ${when(d.next_at, ctx.zone)}: ${d.last_error}` : 'Waiting', tone: 'warn' as const },
				d.attempts
			],
			actions: d.status === 'failed' ? [{ label: 'Try again', action: 'retry', values: { id: d.id } }] : []
		}))
	});
	blocks.push({
		type: 'text', muted: true,
		text: `Deliveries go out within a minute. A failed one is tried again after ${BACKOFF_MIN.join(', ')} minutes, then marked failed. The log keeps 30 days.`
	});
	blocks.push({ type: 'form', action: 'sendNow', submit: 'Send what’s waiting now', fields: [], tone: 'quiet', inline: true });
	return { title: 'Webhooks', intro: 'Post what happens here to other systems as signed JSON.', blocks };
}

const hookCtx = (ctx: PageContext): HookContext => ({ db: ctx.db, core: ctx.core, settings: ctx.settings, now: ctx.now, staffId: ctx.staffId, zone: ctx.zone });

export const webhooks: Plugin = {
	id: 'webhooks',
	name: 'Webhooks',
	description: 'Post bookings, checkouts, returns and catalog changes to other systems as signed JSON, with retries and a delivery log.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'bolt',
	adds: [
		'A Webhooks page (administrators: in the menu and Settings): endpoints, events, a delivery log',
		'Signed posts (HMAC-SHA256), retried with backoff', 'Ids and counts only, unless an endpoint asks for names'
	],
	async beforeUninstall(ctx) {
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${E} WHERE active = 1`))?.n ?? 0);
		return n ? `${n} ${n === 1 ? 'endpoint stops' : 'endpoints stop'} getting events. Events from while it is uninstalled are never sent, even after you install it again.` : null;
	},
	migrations: [
		mig(
			'001_webhooks',
			`CREATE TABLE ${E} (id INTEGER PRIMARY KEY, url TEXT NOT NULL, events TEXT NOT NULL DEFAULT '*', secret TEXT NOT NULL, details INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
			 CREATE TABLE ${D} (id INTEGER PRIMARY KEY, endpoint_id INTEGER NOT NULL REFERENCES ${E}(id) ON DELETE CASCADE, event_id INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
			   status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')), attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, last_status INTEGER, last_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, sent_at TEXT);
			 CREATE INDEX ${D}_due ON ${D}(status, next_at);
			 CREATE TABLE ${S} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
			 INSERT INTO ${S} (key, value) SELECT 'cursor', CAST(coalesce(max(id), 0) AS TEXT) FROM audit_log;`
		),
		// One delivery per endpoint and event: a twin queued by two overlapping runs is dropped, then refused.
		mig(
			'002_one_per_event',
			`DELETE FROM ${D} WHERE id NOT IN (SELECT min(id) FROM ${D} GROUP BY endpoint_id, event_id);
			 CREATE UNIQUE INDEX ${D}_one ON ${D}(endpoint_id, event_id);`
		)
	],
	hooks: {
		async tick(ctx) {
			await runDeliveries(ctx);
		}
	},
	menu: [{ label: 'Webhooks', href: '/p/webhooks', group: 'signals', place: 'last', icon: 'plug', admin: true }],
	pages: inSiteWords({
		'': {
			admin: true,
			load: page,
			actions: {
				async add(ctx) {
					const url = str(ctx.form, 'url', 600);
					const bad = urlProblem(url);
					if (bad) return { ok: false, message: bad, errors: { url: bad }, values: { url } };
					const why = ctx.core.secretsProblem();
					if (why) return { ok: false, message: why };
					const chosen = ctx.form.get('all') === 'yes' ? '*' : (await allEvents(ctx)).filter((e) => ctx.form.get(`ev_${e.type}`) === 'yes').map((e) => e.type).join(',');
					if (!chosen) return { ok: false, message: 'Choose at least one event, or tick Every event.', values: { url } };
					const secret = 'whsec_' + randomBytes(24).toString('hex');
					const r = await ctx.db.run(
						`INSERT INTO ${E} (url, events, secret, details, active, created_at) VALUES (?, ?, ?, ?, 1, ?)`, url, chosen,
						ctx.core.seal(secret), ctx.form.get('details') === 'yes' ? 1 : 0, ctx.now.toISOString()
					);
					await ctx.core.audit('webhook_added', 'webhook', r.lastInsertRowid, { all: chosen === '*', details: ctx.form.get('details') === 'yes' });
					return {
						ok: true, message: 'Added. Copy its secret from the top of this page.',
						reveal: {
							label: 'The endpoint’s secret', value: secret,
							hint: 'Your server checks each post’s X-CineCheck-Signature header with it. It can’t be shown again; Make a new secret gives another.'
						}
					};
				},
				async toggle(ctx) {
					const id = intOf(ctx.form, 'id');
					const r = await ctx.db.run(`UPDATE ${E} SET active = 1 - active WHERE id = ?`, id);
					if (!r.changes) return { ok: false, message: 'That endpoint isn’t here.' };
					await ctx.core.audit('webhook_toggled', 'webhook', id, {});
					return { ok: true, message: 'Saved.' };
				},
				async rotate(ctx) {
					const id = intOf(ctx.form, 'id');
					const why = ctx.core.secretsProblem();
					if (why) return { ok: false, message: why };
					const secret = 'whsec_' + randomBytes(24).toString('hex');
					const r = await ctx.db.run(`UPDATE ${E} SET secret = ? WHERE id = ?`, ctx.core.seal(secret), id);
					if (!r.changes) return { ok: false, message: 'That endpoint isn’t here.' };
					await ctx.core.audit('webhook_secret_rotated', 'webhook', id, {});
					return {
						ok: true, message: 'New secret made. The old one no longer signs anything.',
						reveal: { label: 'The endpoint’s new secret', value: secret, hint: 'Put it on the receiving server now: posts are signed with it from here on.' }
					};
				},
				async remove(ctx) {
					const id = intOf(ctx.form, 'id');
					await ctx.db.run(`DELETE FROM ${D} WHERE endpoint_id = ?`, id);
					const r = await ctx.db.run(`DELETE FROM ${E} WHERE id = ?`, id);
					if (!r.changes) return { ok: false, message: 'That endpoint isn’t here.' };
					await ctx.core.audit('webhook_removed', 'webhook', id, {});
					return { ok: true, message: 'Deleted.' };
				},
				async retry(ctx) {
					const id = intOf(ctx.form, 'id');
					const r = await ctx.db.run(`UPDATE ${D} SET status = 'pending', attempts = 0, next_at = ? WHERE id = ? AND status = 'failed'`, ctx.now.toISOString(), id);
					if (!r.changes) return { ok: false, message: 'That delivery isn’t waiting to be tried again.' };
					const out = await runDeliveries(hookCtx(ctx));
					return { ok: true, message: out.sent ? 'Sent.' : 'Tried again; it failed again. See its result below.' };
				},
				async test(ctx) {
					const id = intOf(ctx.form, 'id');
					const ep = await ctx.db.get<Endpoint>(`SELECT * FROM ${E} WHERE id = ?`, id);
					if (!ep) return { ok: false, message: 'That endpoint isn’t here.' };
					const payload = JSON.stringify({ id: `evt_test_${Date.now()}`, type: 'test', at: ctx.now.toISOString(), data: { message: 'A test from Open CineCheck.' } });
					// One try, counted as one (a test showed "Tries 6"); never picked up by the retry loop.
					const r = await ctx.db.run(
						`INSERT INTO ${D} (endpoint_id, event_id, type, payload, status, attempts, next_at, created_at) VALUES (?, (SELECT coalesce(min(event_id), 0) - 1 FROM ${D} WHERE event_id <= 0), 'test', ?, 'pending', 0, ?, ?)`,
						ep.id, payload, new Date(ctx.now.getTime() + 86_400_000).toISOString(), ctx.now.toISOString()
					);
					const ok = await deliver(hookCtx(ctx), { id: r.lastInsertRowid, payload, attempts: 0, url: ep.url, secret: ep.secret, once: true }, fetch);
					const d = await ctx.db.get<{ last_error: string; last_status: number | null }>(`SELECT last_error, last_status FROM ${D} WHERE id = ?`, r.lastInsertRowid);
					return ok ? { ok: true, message: `Sent: it answered ${d?.last_status}.` } : { ok: false, message: `Not delivered. ${d?.last_error ?? ''}` };
				},
				async sendNow(ctx) {
					// Ones waiting to retry go now too. A row held by a post in flight (its next try only the
					// claim's time-out away) is left to that post.
					await ctx.db.run(
						`UPDATE ${D} SET next_at = ? WHERE status = 'pending' AND attempts > 0 AND next_at > ?`, ctx.now.toISOString(),
						new Date(ctx.now.getTime() + 2 * TIMEOUT_MS + 5_000).toISOString()
					);
					const out = await runDeliveries(hookCtx(ctx));
					return { ok: true, message: `${out.sent} sent${out.failed ? `, ${out.failed} failed (they’ll be tried again)` : ''}.` };
				}
			}
		}
	})
};
