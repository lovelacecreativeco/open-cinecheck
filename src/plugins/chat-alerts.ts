// Alerts in a chat channel: short messages when something happens here. An administrator pastes a channel's webhook address
// (stored encrypted) and ticks which events post: a booking made, gear out, gear back, gear overdue (once per booking), a
// payment received (Pricing) and an incident reported (Incidents and repairs).
// Events come from the audit log after each change is saved, like Webhooks, so a checkout never waits on the chat and
// nothing is posted for a change that was rolled back. Each message is queued, then sent within a minute and retried
// with backoff when the chat doesn't answer 2xx.
// Slack alerts and Microsoft Teams alerts are both this, each with a `ChatWay`: which addresses it takes, how it writes a
// link and escapes a name, and what it posts. A third chat is a third `ChatWay`.
import { readJson } from '../lib/json.ts';
import type { Block, HookContext, PageContext, Plugin, PluginDb } from '../lib/plugin-api.ts';
import { intOf, lw, mig, notice, when, inSiteWords } from './kit.ts';
import { plural } from '../lib/format.ts';
import { siteWords } from '../lib/terms.ts';
import { formatMoney } from '../lib/money.ts';

/** What one chat does its own way. */
export interface ChatWay {
	id: string;
	/** "Teams", and in full "Microsoft Teams". */
	name: string; full: string;
	description: string;
	/** The first line of what the plugin adds, and where to find a webhook address. */
	adds: string; hint: string;
	/** Why this isn't one of its webhook addresses, or null. Nothing else is ever posted to. */
	problem(v: unknown): string | null;
	/** Where a message for that address goes (a stand-in's, in tests). */
	target(v: string): string;
	/** A text as plain words: the chat reads some signs as markup, and a name must not. */
	esc(s: string): string;
	/** The record's address after a message, or nothing when ORIGIN isn't set. */
	link(origin: string, href: string): string;
	/** A stored message as words, without its link. */
	plain(stored: string): string;
	/** What is posted for a stored message. */
	body(stored: string): unknown;
	/** The end of "Slack answered 404…": what that answer means, from the colon, or a period. */
	refused(status: number): string;
}

/** Minutes to wait before each retry; after the last, the message is marked failed. */
export const BACKOFF_MIN = [1, 5, 30, 120, 360];
export const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const PER_TICK = 30;
const TIMEOUT_MS = 10_000;
/** Overdue bookings older than this are never posted (they were late long before anyone looked). */
const OVERDUE_DAYS = 7;

/** The events an administrator can tick, by setting key, and the audit actions that mean each. */
export const EVENTS = [
	{ key: 'onBooking', kind: 'booking', label: 'A booking is made', actions: ['booking_created'] },
	{ key: 'onOut', kind: 'out', label: 'Gear goes out', actions: ['scan_out', 'count_out'] },
	{ key: 'onBack', kind: 'back', label: 'Gear comes back', actions: ['scan_in', 'marked_back_by_hand', 'count_back'] },
	{ key: 'onOverdue', kind: 'overdue', label: 'Gear is overdue (once per booking)', actions: [] },
	{ key: 'onPayment', kind: 'payment', label: 'A payment is received (Pricing and invoices)', actions: ['invoice_payment'] },
	{ key: 'onIncident', kind: 'incident', label: 'An incident is reported (Incidents and repairs)', actions: ['incident_opened'] }
] as const;
type Kind = (typeof EVENTS)[number]['kind'] | 'test' | 'post';
const WATCHED = EVENTS.flatMap((e) => [...e.actions]);

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

export interface Words { booking: string; gear: string; origin: string; zone: string; names: boolean }
/** What a message is about, as far as it is known. */
export interface Told { id: number; who?: string; at?: string; until?: string; items?: number; booking?: number | null; cents?: number; currency?: string; number?: string | null }
/** One message: a plain sentence and the way's link to the record. `who` is the borrower's name, used only with `names`. */
export function wordMessage(
	way: Pick<ChatWay, 'esc' | 'link'>, kind: Exclude<Kind, 'test' | 'post'>, w: Words,
	e: Told
): string {
	const b = `${w.booking} #${e.id}`;
	const bl = `${w.booking.toLowerCase()} #${e.id}`;
	const who = w.names && e.who ? ` for ${way.esc(oneLine(e.who))}` : '';
	const gear = w.gear.charAt(0).toUpperCase() + w.gear.slice(1);
	switch (kind) {
		case 'booking':
			return `New ${w.booking.toLowerCase()} #${e.id}${who}: picks up ${e.at ? when(e.at, w.zone) : 'soon'}, due back ${e.until ? when(e.until, w.zone) : 'later'}.${way.link(w.origin, `/bookings/${e.id}`)}`;
		case 'out':
			return `${gear} went out on ${bl}${who}${e.items ? ` (${plural(e.items, 'item', 'items')})` : ''}.${way.link(w.origin, `/bookings/${e.id}`)}`;
		case 'back':
			return `${gear} came back on ${bl}${who}${e.items ? ` (${plural(e.items, 'item', 'items')})` : ''}.${way.link(w.origin, `/bookings/${e.id}`)}`;
		case 'overdue':
			return `${b}${who} is overdue: it was due back ${e.until ? when(e.until, w.zone) : 'earlier'}.${way.link(w.origin, `/bookings/${e.id}`)}`;
		case 'payment':
			return `A payment${e.cents ? ` of ${formatMoney(e.cents, e.currency ?? 'USD')}` : ''} was received on invoice ${e.number ?? `#${e.id}`}.${way.link(w.origin, `/p/pricing/invoice?id=${e.id}`)}`;
		case 'incident':
			return `Incident #${e.id} was reported${e.booking ? ` on ${w.booking.toLowerCase()} #${e.booking}` : ''}.${way.link(w.origin, `/p/incidents/incident?id=${e.id}`)}`;
	}
}

const wordsOf = (ctx: HookContext): Words =>
	({ booking: ctx.terms?.booking || 'Booking', gear: (ctx.terms?.gear || 'Gear').toLowerCase(), origin: ctx.core.origin(), zone: ctx.zone, names: ctx.settings.names === true });
const ticked = (ctx: { settings: Record<string, unknown> }, key: string) => ctx.settings[key] !== false;

const hookCtx = (ctx: PageContext): HookContext => ({ db: ctx.db, core: ctx.core, settings: ctx.settings, now: ctx.now, staffId: ctx.staffId, zone: ctx.zone, terms: ctx.terms, program: ctx.program });

/** The plugin for one chat, with its own tables and its own queue. */
export function chatAlerts(way: ChatWay): Plugin {
	const M = `p_${way.id}_messages`, S = `p_${way.id}_state`, title = `${way.name} alerts`, settingsAt = `/settings/plugins/${way.id}`;
	const say = (kind: Exclude<Kind, 'test' | 'post'>, w: Words, e: Told) => wordMessage(way, kind, w, e);

	async function queue(db: PluginDb, now: Date, source: string, kind: Kind, text: string): Promise<number> {
		return (await db.run(
			`INSERT INTO ${M} (source, kind, text, status, attempts, next_at, created_at) VALUES (?, ?, ?, 'pending', 0, ?, ?) ON CONFLICT DO NOTHING`,
			source, kind, text, now.toISOString(), now.toISOString()
		)).changes;
	}

	/** When the plugin was last switched on: nothing from before it is posted. */
	async function onSince(db: PluginDb): Promise<{ id: number; at: string }> {
		const r = await db.get<{ id: number; at: string }>(`SELECT id, at FROM audit_log WHERE action = 'plugin_on' AND data LIKE ? ORDER BY id DESC LIMIT 1`, `%"plugin":"${way.id}"%`);
		return { id: Number(r?.id ?? 0), at: r?.at ?? '' };
	}

	/** New audit rows become queued messages for the ticked events. Gear scanned out (or back) on one booking in the same
	 *  minute is one message with the count, not one per item. The cursor only moves forward. */
	async function collect(ctx: HookContext): Promise<number> {
		return ctx.core.transaction(() => collectNow(ctx));
	}
	async function collectNow(ctx: HookContext): Promise<number> {
		let cur = Number((await ctx.db.get<{ value: string }>(`SELECT value FROM ${S} WHERE key = 'cursor'`))?.value ?? 0);
		const on = (await onSince(ctx.db)).id;
		if (on > cur) cur = on;
		// No address that works: nothing is queued (it would all arrive at once when one is added), the cursor moves on.
		if (way.problem(ctx.settings.url)) {
			const top = Number((await ctx.db.get<{ n: number | null }>(`SELECT max(id) AS n FROM audit_log`))?.n ?? cur);
			await ctx.db.run(`UPDATE ${S} SET value = ? WHERE key = 'cursor'`, String(Math.max(cur, top)));
			return 0;
		}
		const rows = await ctx.db.all<{ id: number; action: string; entity: string; entity_id: number | null; data: string }>(
			`SELECT id, action, entity, entity_id, data FROM audit_log WHERE id > ? AND action IN (${WATCHED.map(() => '?').join(', ')}) ORDER BY id LIMIT 500`,
			cur,
			...WATCHED
		);
		const top = Number((await ctx.db.get<{ n: number | null }>(`SELECT max(id) AS n FROM audit_log`))?.n ?? cur);
		const w = wordsOf(ctx);
		let made = 0;
		// Scans grouped per booking: the first row's id names the message, the count is every row's.
		const groups = new Map<string, { first: number; kind: 'out' | 'back'; booking: number; items: number }>();
		for (const r of rows) {
			const ev = EVENTS.find((e) => (e.actions as readonly string[]).includes(r.action));
			if (!ev || !ticked(ctx, ev.key)) continue;
			const id = Number(r.entity_id);
			if (!Number.isInteger(id) || id <= 0) continue;
			const data = readJson<Record<string, unknown>>(r.data, {});
			if (ev.kind === 'out' || ev.kind === 'back') {
				const k = `${ev.kind}:${id}`;
				const g = groups.get(k) ?? { first: Number(r.id), kind: ev.kind, booking: id, items: 0 };
				g.items += Number(data.items ?? data.qty ?? data.back ?? 1) || 1;
				groups.set(k, g);
				continue;
			}
			let text = '';
			if (ev.kind === 'booking') {
				const b = await ctx.db.get<{ pickup_at: string; return_at: string; name: string }>(
					`SELECT b.pickup_at, b.return_at, w.name FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.id = ?`, id
				);
				if (!b) continue;
				text = say('booking', w, { id, who: b.name, at: b.pickup_at, until: b.return_at });
			} else if (ev.kind === 'payment') {
				// The number and currency staff know (INV-2026-0002), read from Pricing's table when it is there.
				// Asked only once Pricing has been installed (its tables exist): a failed query would end a Postgres transaction.
				const priced = await ctx.db.get(`SELECT 1 AS x FROM plugin_state WHERE id = 'pricing'`);
				const inv = priced ? await ctx.db.get<{ number: string | null; currency: string }>(`SELECT number, currency FROM p_pricing_invoices WHERE id = ?`, id) : undefined;
				text = say('payment', w, { id, cents: Number(data.amount_cents ?? 0), currency: inv?.currency, number: inv?.number });
			}
			else if (ev.kind === 'incident') text = say('incident', w, { id, booking: Number.isInteger(data.booking) ? (data.booking as number) : null });
			if (text) made += await queue(ctx.db, ctx.now, `audit:${r.id}`, ev.kind, text);
		}
		for (const g of groups.values()) {
			const b = await ctx.db.get<{ name: string }>(`SELECT w.name FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.id = ?`, g.booking);
			made += await queue(ctx.db, ctx.now, `audit:${g.first}`, g.kind, say(g.kind, w, { id: g.booking, who: b?.name, items: g.items }));
		}
		// Past every row read (or, with nothing watched in a batch, past the whole log): never read twice.
		const next = rows.length === 500 ? Number(rows[rows.length - 1].id) : Math.max(cur, top);
		await ctx.db.run(`UPDATE ${S} SET value = ? WHERE key = 'cursor'`, String(next));
		return made;
	}

	/** Bookings out past their return time, each posted once (claimed by its source key). Only those that became
	 *  overdue since the plugin was switched on, and in the last week. */
	async function checkOverdue(ctx: HookContext): Promise<number> {
		if (!ticked(ctx, 'onOverdue') || way.problem(ctx.settings.url)) return 0;
		const since = (await onSince(ctx.db)).at;
		const week = new Date(ctx.now.getTime() - OVERDUE_DAYS * 86_400_000).toISOString();
		const from = since && since > week ? since : week;
		const rows = await ctx.db.all<{ id: number; return_at: string; name: string }>(
			`SELECT b.id, b.return_at, w.name FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ? AND b.return_at > ? ORDER BY b.return_at LIMIT 200`,
			ctx.now.toISOString(),
			from
		);
		const w = wordsOf(ctx);
		let made = 0;
		for (const b of rows) made += await queue(ctx.db, ctx.now, `overdue:${b.id}`, 'overdue', say('overdue', w, { id: Number(b.id), who: b.name, until: b.return_at }));
		return made;
	}

	/** Post one message. 2xx is sent; anything else waits for its next try, or fails after the last. */
	async function post(
		ctx: { db: PluginDb; now: Date; settings: Record<string, unknown> },
		m: { id: number; text: string; attempts: number; /** A test: one try, never retried. */ once?: boolean }, fetcher: typeof fetch
	): Promise<boolean> {
		const address = String(ctx.settings.url ?? '');
		let error = way.problem(address);
		let status = 0;
		if (!error)
			try {
				const r = await fetcher(way.target(address), {
					method: 'POST',
					redirect: 'manual',
					headers: { 'content-type': 'application/json', 'user-agent': `CineCheck-${way.name}/1` },
					body: JSON.stringify(way.body(m.text)),
					signal: AbortSignal.timeout(TIMEOUT_MS)
				});
				status = r.status;
				await r.body?.cancel().catch(() => undefined);
				if (r.status < 200 || r.status >= 300)
					error = `${way.name} answered ${r.status}${way.refused(r.status)}`;
			} catch (e) {
				const name = (e as Error).name;
				error = name === 'TimeoutError' || name === 'AbortError' ? `No answer from ${way.name} in ${TIMEOUT_MS / 1000} seconds.` : `${way.name} couldn’t be reached.`;
			}
		const attempts = m.attempts + 1;
		if (!error) {
			await ctx.db.run(`UPDATE ${M} SET status = 'sent', attempts = ?, last_status = ?, last_error = '', sent_at = ? WHERE id = ?`, attempts, status, ctx.now.toISOString(), m.id);
			return true;
		}
		const done = attempts >= MAX_ATTEMPTS || !!m.once;
		const next = new Date(ctx.now.getTime() + (BACKOFF_MIN[attempts - 1] ?? 0) * 60_000).toISOString();
		await ctx.db.run(`UPDATE ${M} SET status = ?, attempts = ?, last_status = ?, last_error = ?, next_at = ? WHERE id = ?`, done ? 'failed' : 'pending', attempts, status || null, error, next, m.id);
		return false;
	}

	/** One run at a time in this process: the minute job and "Send what's waiting now" share it. */
	let running: Promise<{ made: number; sent: number; failed: number }> | null = null;

	/** Queue new events and overdue bookings, then post what is due. `fetcher` is for tests. */
	function runSends(ctx: HookContext, fetcher: typeof fetch = fetch): Promise<{ made: number; sent: number; failed: number }> {
		if (running) return running;
		const run = sendDue(ctx, fetcher).finally(() => {
			if (running === run) running = null;
		});
		running = run;
		return run;
	}

	async function sendDue(ctx: HookContext, fetcher: typeof fetch): Promise<{ made: number; sent: number; failed: number }> {
		const made = (await collect(ctx)) + (await checkOverdue(ctx));
		const now = ctx.now.toISOString();
		let sent = 0;
		let failed = 0;
		if (!way.problem(ctx.settings.url)) {
			const due = await ctx.db.all<{ id: number; text: string; attempts: number }>(`SELECT id, text, attempts FROM ${M} WHERE status = 'pending' AND next_at <= ? ORDER BY id LIMIT ${PER_TICK}`, now);
			// In order, one at a time (a webhook takes about one message a second). Each is claimed first, so a
			// second server or an overlapping run never posts it again.
			for (const m of due) {
				const hold = new Date(Math.max(Date.now(), ctx.now.getTime()) + 2 * TIMEOUT_MS).toISOString();
				const claim = await ctx.db.run(`UPDATE ${M} SET next_at = ? WHERE id = ? AND status = 'pending' AND next_at <= ?`, hold, m.id, now);
				if (!claim.changes) continue;
				if (await post(ctx, m, fetcher)) sent++;
		else failed++;
			}
		}
		// Keep the log short: sent and failed messages older than 30 days go.
		await ctx.db.run(`DELETE FROM ${M} WHERE status <> 'pending' AND created_at < ?`, new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString());
		return { made, sent, failed };
	}

	async function page(ctx: PageContext) {
		const blocks: Block[] = [];
		const bad = way.problem(ctx.settings.url);
		if (bad) blocks.push({
			type: 'notice', tone: 'warn', title: String(ctx.settings.url ?? '').trim() ? 'The webhook address won’t work' : `No ${way.name} address yet`,
			text: bad, action: { label: `Open ${title}’ settings`, href: settingsAt }
		});
		if (!ctx.core.origin()) blocks.push(
			notice(
				'info', 'Messages have no links yet',
				'A message can’t link to its record until this app knows its own address. Ask whoever runs the server to set the address people use (its ORIGIN setting).'
			)
		);
		const on = EVENTS.filter((e) => ticked(ctx, e.key)).map((e) => siteWords(e.label, ctx.terms));
		blocks.push({
			type: 'facts',
			items: [
				{ label: 'Posts when', value: on.length ? on.join('; ') : 'Nothing is ticked' },
				{ label: 'Names in messages', value: ctx.settings.names === true ? 'Yes' : `No: ${lw(ctx.terms.booking, 'booking')} numbers only` }
			]
		});
		blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Change the address or what posts (its settings)', href: settingsAt }] });
		blocks.push({ type: 'form', id: 'test', action: 'test', submit: 'Send a test message', fields: [] });

		const counts = await ctx.db.all<{ status: string; n: number }>(`SELECT status, count(*) AS n FROM ${M} GROUP BY status`);
		const c = (s: string) => Number(counts.find((x) => x.status === s)?.n ?? 0);
		const failed = c('failed'), waiting = c('pending'), sent = c('sent');
		if (failed) blocks.push(notice('error', `${failed} ${failed === 1 ? 'message' : 'messages'} failed`, `Each was tried ${MAX_ATTEMPTS} times. See why under Recent messages, then Try again.`));
		blocks.push({
			type: 'text', muted: true,
			text: `${sent ? `${sent} sent in the last 30 days` : 'Nothing sent in the last 30 days'}${waiting ? `, ${waiting} waiting to go` : ', nothing waiting'}${failed ? '' : ', none failed'}.`
		});
		const recent = await ctx.db.all<{ id: number; kind: string; text: string; status: string; attempts: number; last_error: string; created_at: string; next_at: string }>(
			`SELECT id, kind, text, status, attempts, last_error, created_at, next_at FROM ${M} ORDER BY id DESC LIMIT 20`
		);
		blocks.push({
			type: 'table',
			caption: 'Recent messages',
			columns: ['When', 'Message', 'Result', 'Tries'],
			empty: 'Nothing sent yet.',
			rows: recent.map((m) => ({
				cells: [
					when(m.created_at, ctx.zone),
					way.plain(m.text),
					m.status === 'sent'
						? { text: 'Sent', tone: 'ok' as const }
						: m.status === 'failed'
							? { text: `Failed: ${m.last_error}`, tone: 'danger' as const }
							: { text: m.attempts ? `Trying again ${when(m.next_at, ctx.zone)}: ${m.last_error}` : 'Waiting', tone: 'warn' as const },
					m.attempts
				],
				actions: m.status === 'failed' && m.kind !== 'test' ? [{ label: 'Try again', action: 'retry', values: { id: m.id }, name: `Try again: message from ${when(m.created_at, ctx.zone)}` }] : []
			}))
		});
		blocks.push({
			type: 'text', muted: true,
			text: `Messages go out within a minute. One ${way.name} doesn’t take is tried again after ${BACKOFF_MIN.join(', ')} minutes, then marked failed. The list keeps 30 days.`
		});
		blocks.push({ type: 'form', id: 'send-now', action: 'sendNow', submit: 'Send what’s waiting now', fields: [], tone: 'quiet', inline: true });
		return { title, intro: `Short messages in a ${way.full} channel when something happens here.`, blocks };
	}

	const plugin: Plugin = {
		id: way.id,
		name: `${way.full} alerts`,
		description: way.description,
		version: 1,
		category: 'Connections',
		bestFor: ['everyone'],
		icon: 'chat',
		adds: [
			way.adds,
			`A ${title} page (administrators): a test message, recent sends and failures`,
			`Sent in the background with retries: a checkout never waits on ${way.name}`
		],
		settings: [
			{
				key: 'url', label: `${way.name} webhook address`, type: 'secret', required: true, default: '',
				hint: way.hint
			},
			{ key: 'onBooking', label: 'Post when a booking is made', type: 'boolean', default: true },
			{ key: 'onOut', label: 'Post when gear goes out', type: 'boolean', default: true },
			{ key: 'onBack', label: 'Post when gear comes back', type: 'boolean', default: true },
			{ key: 'onOverdue', label: 'Post when gear is overdue (once per booking)', type: 'boolean', default: true },
			{ key: 'onPayment', label: 'Post when a payment is received', type: 'boolean', default: true, hint: 'Needs Pricing and invoices.' },
			{ key: 'onIncident', label: 'Post when an incident is reported', type: 'boolean', default: true, hint: 'Needs Incidents and repairs.' },
			{ key: 'names', label: 'Put the borrower’s name in messages', type: 'boolean', default: false, hint: 'Off: messages give the booking number only. Everyone in the channel reads them.' }
		],
		async beforeUninstall(ctx) {
			// The settings here are as stored (the address sealed): any address at all means messages were going out.
			return String(ctx.settings.url ?? '') ? `Nothing more is posted to ${way.name}. Events from while it is uninstalled are never posted, even after you install it again.` : null;
		},
		migrations: [
			mig(
				`001_${way.id}`,
				`CREATE TABLE ${M} (id INTEGER PRIMARY KEY, source TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
				   status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')), attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, last_status INTEGER, last_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, sent_at TEXT);
				 CREATE UNIQUE INDEX ${M}_once ON ${M}(source);
				 CREATE INDEX ${M}_due ON ${M}(status, next_at);
				 CREATE TABLE ${S} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
				 INSERT INTO ${S} (key, value) SELECT 'cursor', CAST(coalesce(max(id), 0) AS TEXT) FROM audit_log;`
			)
		],
		provides: {
			/** Posts a message another plugin wrote, like a workflow's step: `{ text, source }`, once for each `source`. In the
			 *  caller's transaction. Null while there is no address that works. */
			async post(ctx, args) {
				const { text, source } = (args ?? {}) as { text?: unknown; source?: unknown };
				if (typeof text !== 'string' || !text.trim() || typeof source !== 'string' || !source || way.problem(ctx.settings.url)) return null;
				await queue(ctx.db, ctx.now, source.slice(0, 200), 'post', way.esc(text.trim().slice(0, 3000)));
				return { label: way.name };
			}
		},
		hooks: {
			async tick(ctx) {
				await runSends(ctx);
			}
		},
		menu: [{ label: title, href: `/p/${way.id}`, group: 'signals', place: 'last', icon: 'chat', admin: true }],
		pages: inSiteWords({
			'': {
				admin: true,
				load: page,
				actions: {
					async test(ctx) {
						const bad = way.problem(ctx.settings.url);
						if (bad) return { ok: false, message: bad };
						const text = `A test message from ${way.esc(oneLine(ctx.program || 'CineCheck'))}: ${title} post to this channel.`;
						const r = await ctx.db.run(
							`INSERT INTO ${M} (source, kind, text, status, attempts, next_at, created_at) VALUES (?, 'test', ?, 'pending', 0, ?, ?)`,
							`test:${ctx.now.getTime()}:${Math.random().toString(36).slice(2, 10)}`, text,
							new Date(ctx.now.getTime() + 86_400_000).toISOString(), ctx.now.toISOString()
						);
						const ok = await post(ctx, { id: r.lastInsertRowid, text, attempts: 0, once: true }, fetch);
						const m = await ctx.db.get<{ last_error: string }>(`SELECT last_error FROM ${M} WHERE id = ?`, r.lastInsertRowid);
						await ctx.core.audit(`${way.id}_test`, 'plugin', null, { ok });
						return ok ? { ok: true, message: 'Sent. Look for it in the channel.' } : { ok: false, message: `Not sent. ${m?.last_error ?? ''}`.trim() };
					},
					async retry(ctx) {
						const id = intOf(ctx.form, 'id');
						const r = await ctx.db.run(`UPDATE ${M} SET status = 'pending', attempts = 0, next_at = ? WHERE id = ? AND status = 'failed' AND kind <> 'test'`, ctx.now.toISOString(), id);
						if (!r.changes) return { ok: false, message: 'That message isn’t waiting to be tried again.' };
						const out = await runSends(hookCtx(ctx));
						return out.failed ? { ok: false, message: `Tried again; ${way.name} didn’t take it. See its result below.` } : { ok: true, message: 'Sent.' };
					},
					async sendNow(ctx) {
						// Ones waiting to retry go now too; one held by a post in flight is left to it.
						await ctx.db.run(
							`UPDATE ${M} SET next_at = ? WHERE status = 'pending' AND attempts > 0 AND next_at > ?`, ctx.now.toISOString(),
							new Date(ctx.now.getTime() + 2 * TIMEOUT_MS + 5_000).toISOString()
						);
						const out = await runSends(hookCtx(ctx));
						const bad = way.problem(ctx.settings.url);
						if (bad) return { ok: false, message: bad };
						return { ok: true, message: `${out.sent} sent${out.failed ? `, ${out.failed} failed (they’ll be tried again)` : ''}.` };
					}
				}
			}
		})
	};
	return plugin;
}
