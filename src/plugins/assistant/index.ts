// The AI booking helper. Staff type a request, or pick an email from a connected inbox (Google or Microsoft with
// Email features on) or one Postmark forwarded here, and a language model on any OpenAI-style endpoint (Ollama,
// vLLM, a hosted one with the administrator's key) drafts a booking from it: the person, the times, catalog items.
// The draft is only a draft. It is checked against the catalog, shown with every field editable, and booked only
// when a person presses "Make this booking", through the core's own availability checks. Nothing is sent anywhere
// but the endpoint the administrator set; the borrower list never leaves (names are matched here).
import { insideProblem, nearHost } from '../net.ts';
import { timingSafeEqual, createHash } from 'node:crypto';
import type { Block, HookContext, IncomingAnswer, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { aiRoutes, aiSchemas, aiScopes } from './api.ts';
import { cap, intOf, lw, mig, notice, parseWall, str, when, refuse, kept, inSiteWords } from '../kit.ts';
import { cleanDraft, completionsUrl, endpointProblem, jsonIn, promptFor, timeOf, MAX_QTY, MAX_TEXT, type CatalogEntry, type Draft } from './draft.ts';
import { perPlace } from '../../lib/per-place.ts';

const D = 'p_assistant_drafts';
const M = 'p_assistant_mail';
const KEEP_MAIL_DAYS = 30;
const MAX_MAIL = 500;
const CALLS_PER_MIN = 12;

const ready = (s: Record<string, unknown>) =>
	(endpointProblem(String(s.endpoint ?? '')) ? 'Set the model’s address in this plugin’s settings.' : !String(s.model ?? '').trim() ? 'Name the model to use (like llama3.1 or qwen2.5).' : null);

async function catalog(db: PluginDb): Promise<CatalogEntry[]> {
	const rows = await db.all<{ key: string; name: string; grp: string | null }>(
		`SELECT 'm' || m.id AS key, m.name, c.name AS grp FROM models m LEFT JOIN categories c ON c.id = m.category_id
		 UNION ALL SELECT 'k' || k.id, k.name, 'Kit' FROM kit_models k ORDER BY 2`
	);
	return rows.map((r) => ({ key: r.key, name: r.name, group: r.grp ?? '' }));
}

/** A refusal inside the booking transaction: rolls it back. */
class Stop extends Error {}

const recent = perPlace(() => new Map<number, number[]>());
function tooMany(staffId: number, now: number): boolean {
	const list = (recent.get(staffId) ?? []).filter((t) => t > now - 60_000);
	if (list.length >= CALLS_PER_MIN) return true;
	recent.set(staffId, [...list, now]);
	return false;
}

/** Ask the model; its words, or an error in words. Only the configured endpoint is called. */
export async function ask(settings: Record<string, unknown>, messages: Array<{ role: string; content: string }>): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
	const not = ready(settings);
	if (not) return { ok: false, error: not };
	const key = String(settings.api_key ?? '');
	const url = new URL(completionsUrl(String(settings.endpoint)));
	// The key goes over https, or plain http only to this machine or your own network (Ollama beside the server): never in
	// the clear across the internet.
	if (key && url.protocol === 'http:' && !nearHost(url.hostname)) return {
		ok: false, error: 'The API key is sent only over https, or to a model on your own network. Use the https address of the model.'
	};
	const inside = await insideProblem(url.hostname);
	if (inside) return { ok: false, error: inside.replace('a receiver', 'a model') };
	let r: Response;
	try {
		r = await fetch(url, {
			method: 'POST',
			redirect: 'manual',
			headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
			body: JSON.stringify({ model: String(settings.model).trim(), messages, temperature: 0, response_format: { type: 'json_object' }, stream: false }),
			signal: AbortSignal.timeout(Math.max(10, Math.min(300, Number(settings.timeout_s ?? 90))) * 1000)
		});
	} catch (e) {
		return { ok: false, error: (e as Error).name === 'TimeoutError' ? 'The model took too long to answer. Try again, or a smaller model.' : 'The model’s address couldn’t be reached. Is it running?' };
	}
	if (r.status === 401 || r.status === 403) return { ok: false, error: 'The model refused the API key.' };
	if (r.status === 404) return { ok: false, error: 'The model’s address or name wasn’t found there.' };
	if (!r.ok) return { ok: false, error: `The model answered ${r.status}.` };
	const j = (await r.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }> } | null;
	const text = j?.choices?.[0]?.message?.content;
	return typeof text === 'string' ? { ok: true, text: text.slice(0, 50_000) } : { ok: false, error: 'The model’s answer was empty.' };
}

interface Row { id: number; source: string; status: string; data: string; created_at: string; booking_id: number | null }

/** Draft from a request and keep it. */
async function makeDraft(ctx: HookContext, request: string, source: 'chat' | 'mail', email?: { from: string; subject: string }): Promise<{ ok: true; id: number; draft: Draft }
	| { ok: false; message: string; /** The model failed, not the request. */ model?: true}> {
	if (!request.trim()) return { ok: false, message: 'Write what they need first.' };
	const cat = await catalog(ctx.db);
	const program = ctx.terms?.program || 'the program';
	const a = await ask(ctx.settings, promptFor({ catalog: cat, now: ctx.now, zone: ctx.zone, program, request, fromEmail: email }));
	if (!a.ok) return { ok: false, message: a.error, model: true };
	const raw = jsonIn(a.text);
	// An answer that can't be read isn't kept as a draft: there is nothing in it to check.
	if (!raw) return { ok: false, message: 'The model answered, but not in the form the helper reads (it needs JSON). Try again, or try another model.', model: true };
	const asked = (email ? `Subject: ${email.subject}\n\n${request}` : request).slice(0, 4000);
	const defaults = { pickup: timeOf(String(ctx.settings.pickup_default ?? '')) || '10:00', ret: timeOf(String(ctx.settings.return_default ?? '')) || '16:00' };
	const d = cleanDraft(raw, cat, ctx.zone, ctx.now, { request: asked, defaults });
	d.asked = asked;
	// The person isn't gear: a name the model put under "not in the catalog" that is someone on the roster is dropped.
	const people = await ctx.core.borrowers();
	const names = new Set(people.flatMap((b) => [b.name.toLowerCase(), b.name.toLowerCase().split(/\s+/)[0]]));
	d.unknown = d.unknown.filter((u) => !names.has(u.toLowerCase()));
	if (!d.borrowerName && !d.borrowerEmail) d.borrowerName = nameInText(asked, people);
	// The email's own sender, when the model didn't name one.
	if (email && !d.borrowerEmail) d.borrowerEmail = /<([^>]+)>/.exec(email.from)?.[1]?.toLowerCase() ?? (/^[^\s@]+@[^\s@]+$/.test(email.from.trim()) ? email.from.trim().toLowerCase() : '');
	const id = (await ctx.db.run(
		`INSERT INTO ${D} (source, status, data, created_at, created_by) VALUES (?, 'draft', ?, ?, ?)`, source, JSON.stringify(d),
		ctx.now.toISOString(), ctx.staffId
	)).lastInsertRowid;
	await ctx.core.audit('assistant_draft', 'assistant_draft', id, { source, lines: d.lines.length });
	return { ok: true, id, draft: d };
}

const firstOf = (n: string) => n.trim().toLowerCase().split(/\s+/)[0] ?? '';
const wordIn = (text: string, w: string) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(text);
/** A person on the roster named in the request: a whole name first, else a first name only one person has. */
export function nameInText(text: string, people: Array<{ name: string }>): string {
	const t = text.toLowerCase();
	const whole = people.filter((p) => p.name.trim().length >= 3 && wordIn(t, p.name.trim().toLowerCase()));
	if (whole.length === 1) return whole[0].name;
	const count = new Map<string, number>();
	for (const p of people) count.set(firstOf(p.name), (count.get(firstOf(p.name)) ?? 0) + 1);
	const firsts = people.filter((p) => firstOf(p.name).length >= 3 && count.get(firstOf(p.name)) === 1 && wordIn(t, firstOf(p.name)));
	return firsts.length === 1 ? firsts[0].name : '';
}

/** The borrower the draft names: by email first, then by whole name, then by a first name only one person has. */
async function matchBorrower(ctx: Pick<HookContext, 'db'>, d: Draft): Promise<number | null> {
	if (d.borrowerEmail) {
		const b = await ctx.db.get<{ id: number }>(`SELECT id FROM borrowers WHERE lower(email) = ? ORDER BY id LIMIT 1`, d.borrowerEmail);
		if (b) return b.id;
	}
	if (d.borrowerName) {
		const b = await ctx.db.all<{ id: number }>(`SELECT id FROM borrowers WHERE lower(name) = lower(?) LIMIT 2`, d.borrowerName);
		if (b.length === 1) return b[0].id;
		if (!/\s/.test(d.borrowerName.trim())) {
			const f = await ctx.db.all<{ id: number }>(
				`SELECT id FROM borrowers WHERE lower(name) = lower(?) OR lower(name) LIKE lower(?) LIMIT 2`, d.borrowerName.trim(),
				`${d.borrowerName.trim().replace(/[%_]/g, '')} %`
			);
			if (f.length === 1) return f[0].id;
		}
	}
	return null;
}

/** The page's own limit, for each person. */
const wait = (ctx: PageContext) => (tooMany(ctx.staffId, ctx.now.getTime()) ? 'That’s a lot of drafts in a minute. Wait a moment.' : null);
const draftHref = (id: number) => `/p/assistant/draft?id=${id}`;

/** A Postmark inbound post: Basic auth with the secret as the password, compared in constant time. */
export function inboundAuthorized(header: string, secret: string): boolean {
	if (secret.length < 16 || !header.startsWith('Basic ')) return false;
	const plain = Buffer.from(header.slice(6), 'base64').toString('utf8');
	const pass = plain.slice(plain.indexOf(':') + 1);
	const a = createHash('sha256').update(pass).digest();
	const b = createHash('sha256').update(secret).digest();
	return timingSafeEqual(a, b);
}

/** The inbox is other people's mail: administrators only, unless an administrator ticks it on for staff. */
const mayReadInbox = (ctx: PageContext) => ctx.staffRole === 'admin' || ctx.settings.inbox_staff === true;
/** A draft made from an email carries that email: it is for the people who may read the inbox. */
const mailHidden = (ctx: PageContext, row: { source: string }) => row.source === 'mail' && !mayReadInbox(ctx);
const MAIL_ONLY = 'This draft was made from an email in the inbox, which only administrators read here.';

export const assistant: Plugin = {
	id: 'assistant',
	name: 'AI booking helper',
	description: 'Drafts bookings from a typed request or an email, using a language model you run or choose (Ollama, vLLM or any OpenAI-style endpoint). Staff check every draft and make the booking themselves.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'chat',
	gearColumns: [{ table: D, column: 'data', as: 'json' }],
	adds: [
		'Type “two C70s Friday to Monday for Avery” and get a draft booking',
		'An inbox: emails from Gmail or Outlook (sign-in plugins) or Postmark, each one press from a draft',
		'Never books on its own: a person checks and presses Make this booking'
	],
	settings: [
		{
			key: 'endpoint', label: 'Model address (OpenAI-style)', type: 'text', default: '', required: true,
			hint: 'Ollama: http://localhost:11434/v1 • vLLM: http://<host>:8000/v1 • or a hosted service’s /v1 address.'
		},
		{ key: 'model', label: 'Model name', type: 'text', default: '', required: true, hint: 'As the endpoint knows it, like llama3.1:8b or qwen2.5:14b.' },
		{ key: 'api_key', label: 'API key (if the endpoint needs one)', type: 'secret', default: '' },
		{ key: 'pickup_default', label: 'Pickup time when a request names only the day', type: 'text', default: '10:00', hint: 'Like 10:00 or 9:30 am. The draft says it was filled in.' },
		{ key: 'return_default', label: 'Return time when a request names only the day', type: 'text', default: '16:00', hint: 'Like 16:00 or 4 pm.' },
		{ key: 'timeout_s', label: 'Wait this long for an answer (seconds)', type: 'number', default: 90, min: 10, max: 300 },
		{
			key: 'inbox_staff', label: 'Staff who aren’t administrators can read the inbox', type: 'boolean', default: false,
			hint: 'Off: only administrators see the connected mailboxes and draft from them, since an inbox holds other people’s mail. Everyone on staff can still type a request.'
		},
		{
			key: 'inbound_secret', label: 'Postmark inbound password (optional)', type: 'secret', default: '',
			hint: 'At least 16 characters. In Postmark, set the inbound webhook to https://postmark:<this password>@<this app’s address>/in/assistant/postmark'
		}
	],
	events: [
		{ type: 'drafted', label: 'The AI helper drafts a booking (AI booking helper plugin)', actions: ['assistant_draft'] },
		{ type: 'booked', label: 'A booking the AI helper drafted is made (AI booking helper plugin)', actions: ['assistant_booked'] }
	],
	migrations: [
		mig(
			'001_assistant',
			`CREATE TABLE ${D} (id INTEGER PRIMARY KEY, source TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft', 'booked', 'dropped')), data TEXT NOT NULL, created_at TEXT NOT NULL, created_by INTEGER, booking_id INTEGER, decided_by INTEGER);
			 CREATE INDEX ${D}_status ON ${D}(status, id);
			 CREATE TABLE ${M} (id INTEGER PRIMARY KEY, message_id TEXT NOT NULL UNIQUE, from_text TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL, draft_id INTEGER);`
		)
	],
	apiScopes: aiScopes,
	apiSchemas: aiSchemas,
	apiRoutes: aiRoutes({
		ask, ready, catalog,
		async draft(ctx, request, email) {
			const r = await makeDraft(ctx, request, email ? 'mail' : 'chat', email);
			return r.ok ? { ...r, borrowerId: await matchBorrower(ctx, r.draft) } : r;
		}
	}),
	menu: [{ label: 'AI helper', href: '/p/assistant', group: 'communication', icon: 'chat' }],
	hooks: {
		async tick(ctx) {
			// Forwarded emails are kept a month, at most MAX_MAIL of them.
			await ctx.db.run(`DELETE FROM ${M} WHERE received_at < ?`, new Date(ctx.now.getTime() - KEEP_MAIL_DAYS * 86_400_000).toISOString());
		}
	},
	incoming: {
		async postmark(ctx): Promise<IncomingAnswer> {
			if (ctx.method !== 'POST') return { status: 405 };
			if (!inboundAuthorized(ctx.headers.authorization ?? '', String(ctx.settings.inbound_secret ?? ''))) return { status: 401, body: 'Unauthorized' };
			let j: Record<string, unknown>;
			try {
				j = JSON.parse(ctx.body);
			} catch {
				return { status: 400 };
			}
			const t = (k: string, max: number) => (typeof j[k] === 'string' ? (j[k] as string).slice(0, max) : '');
			const from = (t('FromName', 200) ? `${t('FromName', 200)} <${t('From', 200)}>` : t('From', 200));
			const body = t('TextBody', MAX_TEXT) || t('StrippedTextReply', MAX_TEXT);
			const mid = t('MessageID', 200) || createHash('sha256').update(ctx.body).digest('hex');
			const n = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${M}`);
			if (Number(n?.n ?? 0) >= MAX_MAIL) await ctx.db.run(`DELETE FROM ${M} WHERE id IN (SELECT id FROM ${M} ORDER BY id LIMIT 50)`);
			await ctx.db.run(
				`INSERT INTO ${M} (message_id, from_text, subject, body, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (message_id) DO NOTHING`,
				mid, from.slice(0, 300), t('Subject', 300), body, ctx.now.toISOString()
			);
			return { status: 200, body: 'ok' };
		}
	},
	pages: inSiteWords({
		'': {
			async load(ctx) {
				const blocks: Block[] = [];
				const not = ready(ctx.settings);
				if (not) blocks.push(
					ctx.staffRole === 'admin'
						? ({ ...notice('warn', 'Not set up yet', not), action: { label: 'Open its settings', href: '/settings/plugins/assistant' } } as Block)
						: notice('warn', 'Not set up yet', 'An administrator sets the model in this plugin’s settings.')
				);
				blocks.push({ type: 'text', text: `Write what someone needs, as you’d say it. The helper drafts a ${lw(ctx.terms.booking, 'booking')}; you check it and make it.` });
				if (!not)
					blocks.push({
						type: 'form',
						action: 'draft',
						submit: `Draft a ${lw(ctx.terms.booking, 'booking')}`,
						id: 'ask',
						fields: [{
							name: 'request', label: 'What do they need?', type: 'textarea', max: MAX_TEXT, required: true,
							hint: 'Like: Avery Example needs two C70 cameras and a sound kit from Friday 10 AM to Monday noon. Drafting takes a few seconds, up to a minute on a small server.'
						}]
					});
				if (mayReadInbox(ctx)) blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Or draft from an email in the inbox', href: '/p/assistant/inbox' }] });
				const rows = await ctx.db.all<Row>(`SELECT id, source, status, data, created_at, booking_id FROM ${D} ORDER BY id DESC LIMIT 30`);
				if (rows.length)
					blocks.push({
						type: 'table',
						caption: 'Recent drafts',
						columns: ['Draft', 'From', 'Made', 'Status'],
						rows: rows.filter((r) => !mailHidden(ctx, r)).map((r) => {
							const d = JSON.parse(r.data) as Draft;
							const who = d.borrowerName || d.borrowerEmail || 'Someone';
							return {
								cells: [
									{ text: `${who}: ${d.lines.length ? `${d.lines.length} ${d.lines.length === 1 ? 'item' : 'items'}` : 'nothing matched'}`, href: draftHref(r.id) },
									r.source === 'mail' ? 'An email' : 'Typed', when(r.created_at, ctx.zone),
									r.status === 'booked' ? { text: `${cap(ctx.terms.booking, 'Booking')} made`, tone: 'ok' } : r.status === 'dropped' ? 'Dropped' : { text: 'Draft', tone: 'info' }
								]
							};
						})
					});
				return { title: 'AI helper', blocks };
			},
			actions: {
				async draft(ctx) {
					const slow = wait(ctx), r = slow ? { ok: false as const, message: slow, model: undefined } : await makeDraft(ctx, str(ctx.form, 'request', MAX_TEXT), 'chat');
					if (r.ok) return { redirect: draftHref(r.id) };
					// The model failed: nothing is wrong with what was typed, so no field is marked.
					if (r.model) return {
						ok: false, message: `${r.message} Nothing was drafted; your request is kept.`, values: kept(ctx.form, ['request']),
						action: ctx.staffRole === 'admin' ? { label: 'Open the helper’s settings', href: '/settings/plugins/assistant' } : undefined
					};
					return refuse(r.message, 'request', kept(ctx.form, ['request']));
				}
			}
		},
		inbox: {
			async load(ctx) {
				if (!mayReadInbox(ctx)) return {
					title: 'Inbox',
					blocks: [notice(
						'info', 'For administrators',
						'The inbox holds other people’s mail, so only administrators read it here unless an administrator turns it on for staff (in this plugin’s settings).'
					)]
				};
				const blocks: Block[] = [];
				const boxes = await ctx.core.inboxes();
				const forwarded = await ctx.db.all<{
					id: number; from_text: string; subject: string; body: string; received_at: string; draft_id: number | null
				}>(`SELECT id, from_text, subject, body, received_at, draft_id FROM ${M} ORDER BY id DESC LIMIT 30`);
				if (!boxes.length && !forwarded.length && !String(ctx.settings.inbound_secret ?? ''))
					blocks.push(
						notice('info', 'No inbox yet', 'Connect a mailbox with Google Workspace or Microsoft Entra sign-in (tick Email features), or set a Postmark inbound password in this plugin’s settings.')
					);
				blocks.push(notice('info', 'Emails are from other people', 'The helper reads an email only as a request. Check every draft against what was asked before you book it.'));
				for (const b of boxes) {
					const r = await ctx.core.readInbox(b.id, 15);
					if (!r.ok) {
						blocks.push(notice('error', b.label, r.error));
						continue;
					}
					blocks.push({
						type: 'section',
						title: b.label,
						blocks: r.messages.length
							? r.messages.map((m) =>
								({
									type: 'fold' as const, title: `${m.subject || '(no subject)'} • ${m.from}`, note: when(m.at, ctx.zone),
									blocks: [
										{ type: 'text' as const, text: m.text.slice(0, 3000) || '(no text)' },
										{
											type: 'form' as const, action: 'fromMail', submit: `Draft a ${lw(ctx.terms.booking, 'booking')} from this`,
											id: `m-${b.id}-${m.id}`.slice(0, 80),
											fields: [{ name: 'box', label: 'Box', type: 'hidden' as const, value: b.id }, { name: 'mid', label: 'Message', type: 'hidden' as const, value: m.id }]
										}
									]
								}))
							: [{ type: 'text' as const, text: 'Nothing in this inbox.', muted: true }]
					});
				}
				if (forwarded.length)
					blocks.push({
						type: 'section',
						title: 'Forwarded by Postmark',
						blocks: forwarded.map((m) =>
							({
								type: 'fold' as const, title: `${m.subject || '(no subject)'} • ${m.from_text}`, note: when(m.received_at, ctx.zone),
								blocks: [
									{ type: 'text' as const, text: m.body.slice(0, 3000) || '(no text)' },
									m.draft_id
										? { type: 'links' as const, items: [{ label: 'Open its draft', href: draftHref(m.draft_id) }] }
										: {
											type: 'form' as const, action: 'fromMail', submit: `Draft a ${lw(ctx.terms.booking, 'booking')} from this`,
											id: `p-${m.id}`,
											fields: [{ name: 'box', label: 'Box', type: 'hidden' as const, value: 'postmark' }, { name: 'mid', label: 'Message', type: 'hidden' as const, value: String(m.id) }]
										}
								]
							}))
					});
				return { title: 'Inbox', intro: 'Emails the helper can draft from.', blocks };
			},
			actions: {
				async fromMail(ctx) {
					if (!mayReadInbox(ctx)) return { ok: false, message: 'Only administrators can draft from the inbox here.' };
					const box = str(ctx.form, 'box', 40);
					const mid = str(ctx.form, 'mid', 300);
					let mail: { from: string; subject: string; text: string } | undefined;
					let local: number | null = null;
					if (box === 'postmark') {
						local = /^\d+$/.test(mid) ? Number(mid) : null;
						const m = local ? await ctx.db.get<{ from_text: string; subject: string; body: string }>(`SELECT from_text, subject, body FROM ${M} WHERE id = ?`, local) : undefined;
						if (m) mail = { from: m.from_text, subject: m.subject, text: m.body };
					} else {
						const r = await ctx.core.readInbox(box, 30);
						if (!r.ok) return { ok: false, message: r.error };
						const m = r.messages.find((x) => x.id === mid);
						if (m) mail = { from: m.from, subject: m.subject, text: m.text };
					}
					if (!mail) return { ok: false, message: 'That email isn’t in the inbox any more.' };
					const slow = wait(ctx);
					if (slow) return { ok: false, message: slow };
					const r = await makeDraft(ctx, mail.text, 'mail', { from: mail.from, subject: mail.subject });
					if (!r.ok) return { ok: false, message: r.message };
					if (local) await ctx.db.run(`UPDATE ${M} SET draft_id = ? WHERE id = ?`, r.id, local);
					return { redirect: draftHref(r.id) };
				}
			}
		},
		draft: {
			async load(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const row = id ? await ctx.db.get<Row>(`SELECT id, source, status, data, created_at, booking_id FROM ${D} WHERE id = ?`, id) : undefined;
				if (!row) return {
					title: 'Draft',
					blocks: [notice('error', 'That draft isn’t here', 'It may have been made on another server.'), { type: 'links', items: [{ label: 'Back to the helper', href: '/p/assistant' }] }]
				};
				if (mailHidden(ctx, row)) return {
					title: 'Draft',
					blocks: [notice('info', 'For administrators', MAIL_ONLY), { type: 'links', style: 'plain', items: [{ label: 'Back to the helper', href: '/p/assistant' }] }]
				};
				const d = JSON.parse(row.data) as Draft;
				const blocks: Block[] = [];
				if (row.status === 'booked') {
					blocks.push({
						...notice('ok', `${cap(ctx.terms.booking, 'Booking')} made`, `This draft became a ${lw(ctx.terms.booking, 'booking')}.`),
						action: row.booking_id ? { label: `Open the ${lw(ctx.terms.booking, 'booking')}`, href: `/bookings/${row.booking_id}` } : undefined
					} as Block);
					return { title: 'Draft', blocks };
				}
				if (row.status === 'dropped') return { title: 'Draft', blocks: [notice('info', 'Dropped', 'Nobody booked this one.')] };
				const bk = lw(ctx.terms.booking, 'booking');
				const word = cap(ctx.terms.borrower, 'Borrower');
				const borrower = await matchBorrower(ctx, d);
				const list = await ctx.core.borrowers();
				// Everything the helper decided, one line each, so a person can check it against what was asked.
				const pu = parseWall(d.pickup, ctx.zone);
				const rt = parseWall(d.ret, ctx.zone);
				const who = borrower ? list.find((b) => b.id === borrower)?.name : '';
				const named = d.borrowerName || d.borrowerEmail;
				const sameFirst = named && !borrower && !/\s/.test(d.borrowerName.trim()) ? list.filter((b) => b.name.toLowerCase().split(/\s+/)[0] === d.borrowerName.trim().toLowerCase()).length : 0;
				const check: string[] = [
					borrower
						? `${word}: ${named && named.toLowerCase() !== (who ?? '').toLowerCase() ? `“${named}” is ` : ''}${who}.`
						: sameFirst > 1
							? `${word}: ${sameFirst} people are called ${d.borrowerName}. Choose which below.`
							: named ? `${word}: nobody called “${named}” is on the list. Choose them below, or add them first.` : `${word}: the request names nobody. Choose them below.`,
					pu && rt
						? `When: ${when(pu, ctx.zone)} to ${when(rt, ctx.zone)}.`
						: `When: ${pu ? `pickup ${when(pu, ctx.zone)}` : 'no pickup'}, ${rt ? `return ${when(rt, ctx.zone)}` : 'no return'}. Set ${pu ? 'the return' : rt ? 'the pickup' : 'both'} below.`,
					...(d.filled ?? []),
					...d.lines.map((l) =>
						`${l.asked && l.asked.toLowerCase() !== l.name.toLowerCase() ? `“${l.asked}” → ` : ''}${l.name} × ${l.qty}${l.off ? `: check this one, it shares no word with what was asked.` : '.'}`),
					...(d.lines.length ? [] : ['Nothing in the catalog matched. Drop this draft and book by hand, or ask again in other words.']),
					...(d.unknown.length ? [`Not in the catalog: ${d.unknown.join(', ')}. Add the nearest thing on the ${bk} after making it.`] : []),
					...d.questions.map((q) => `The helper asks: ${q}`),
					// The note it wrote goes on the booking too, so it is listed like everything else it decided.
					...(d.note.trim()
						? [`Note the helper wrote, saved on the ${lw(ctx.terms.booking, 'booking')}: “${d.note.trim().length > 200 ? `${d.note.trim().slice(0, 200)}…` : d.note.trim()}” Change or clear it below.`]
						: [])
				];
				// The first thing to read, whatever it holds; amber only when something in it needs a decision (nobody matched,
				// a time missing, gear not found or a loose match, a question), so the warning still means something.
				const needs = !borrower || !pu || !rt || !d.lines.length || d.unknown.length > 0 || d.questions.length > 0 || d.lines.some((l) => l.off);
				blocks.push({
					type: 'notice', tone: needs ? 'warn' : 'info',
					title: needs ? 'Check it against what was asked: something needs you' : 'Check it against what was asked',
					text: d.asked && row.source !== 'mail' ? `“${d.asked.length > 400 ? `${d.asked.slice(0, 400)}…` : d.asked}”` : undefined,
					items: check
				} as Block);
				if (d.asked && row.source === 'mail') blocks.push({ type: 'fold', title: 'The email', id: 'asked', open: true, blocks: [{ type: 'text', text: d.asked }] } as Block);
				const cat = new Map((await catalog(ctx.db)).map((c) => [c.key, c.name]));
				blocks.push({
					type: 'form',
					action: 'book',
					submit: `Make this ${lw(ctx.terms.booking, 'booking')}`,
					id: 'book',
					fields: [
						{ name: 'id', label: 'Draft', type: 'hidden', value: row.id },
						{
							name: 'borrower', label: word, type: 'select', required: true, search: true, value: borrower ?? '',
							options: [
								...(borrower ? [] : [{ value: '', label: `Choose the ${word.toLowerCase()}` }]),
								...list.map((b) => ({ value: b.id, label: b.group_name ? `${b.name} (${b.group_name})` : b.name }))
							]
						},
						{ name: 'pickup', label: 'Pickup', type: 'datetime', required: true, value: d.pickup },
						{ name: 'return', label: 'Return', type: 'datetime', required: true, value: d.ret },
						...d.lines.filter((l) => cat.has(l.key)).map((l) =>
							({ name: `q_${l.key}`, label: `How many: ${cat.get(l.key)!}`, type: 'number' as const, value: l.qty, min: 0, max: MAX_QTY, required: true })),
						{ name: 'note', label: `Note on the ${lw(ctx.terms.booking, 'booking')}`, type: 'textarea', value: d.note }
					]
				});
				blocks.push({ type: 'form', action: 'drop', submit: 'Drop this draft', id: 'drop', tone: 'quiet', fields: [{ name: 'id', label: 'Draft', type: 'hidden', value: row.id }] });
				return {
					title: `Draft ${lw(ctx.terms.booking, 'booking')}`,
					intro: `A draft, not a ${lw(ctx.terms.booking, 'booking')}: nothing is booked until you press Make this ${lw(ctx.terms.booking, 'booking')}.`,
					blocks
				};
			},
			actions: {
				async book(ctx) {
					const id = intOf(ctx.form, 'id');
					const row = id ? await ctx.db.get<Row>(`SELECT id, source, status, data FROM ${D} WHERE id = ?`, id) : undefined;
					if (!row || row.status !== 'draft') return { ok: false, message: 'This draft was booked or dropped already.' };
					if (mailHidden(ctx, row)) return { ok: false, message: MAIL_ONLY };
					const d = JSON.parse(row.data) as Draft;
					const borrowerId = intOf(ctx.form, 'borrower');
					const pickupAt = parseWall(str(ctx.form, 'pickup', 16), ctx.zone);
					const returnAt = parseWall(str(ctx.form, 'return', 16), ctx.zone);
					const vals = kept(ctx.form, ['borrower', 'pickup', 'return', 'note', ...d.lines.map((l) => `q_${l.key}`)]);
					if (!borrowerId) return refuse('Choose who it’s for.', 'borrower', vals);
					if (!pickupAt) return refuse('Choose the pickup time.', 'pickup', vals);
					if (!returnAt) return refuse('Choose the return time.', 'return', vals);
					// Only the draft's own lines, at the quantities typed now.
					const lines = d.lines
						.map((l) => ({ key: l.key, qty: Math.max(0, Math.min(MAX_QTY, intOf(ctx.form, `q_${l.key}`) ?? 0)) }))
						.filter((l) => l.qty > 0 && /^[mk]\d+$/.test(l.key))
						.map((l) => (l.key[0] === 'm' ? { modelId: Number(l.key.slice(1)), qty: l.qty } : { kitModelId: Number(l.key.slice(1)), qty: l.qty }));
					if (!lines.length) return refuse('Nothing is left to book. Set a number on at least one thing.', undefined, vals);
					// One transaction: the draft is claimed and booked together, so a second press books nothing.
					let booked: number;
					try {
						booked = await ctx.core.transaction(async () => {
							const claim = await ctx.db.run(`UPDATE ${D} SET status = 'booked', decided_by = ? WHERE id = ? AND status = 'draft'`, ctx.staffId, row.id);
							if (claim.changes !== 1) throw new Stop('This draft was booked or dropped already.');
							const r = await ctx.core.createBooking({ borrowerId, pickupAt, returnAt, note: str(ctx.form, 'note', 1000), lines });
							if (!r.ok) throw new Stop(r.message);
							await ctx.db.run(`UPDATE ${D} SET booking_id = ? WHERE id = ?`, r.id, row.id);
							await ctx.core.audit('assistant_booked', 'assistant_draft', row.id, { booking: r.id, lines: lines.length });
							return r.id;
						});
					} catch (e) {
						if (e instanceof Stop) return refuse(e.message, undefined, vals);
						throw e;
					}
					return { redirect: `/bookings/${booked}` };
				},
				async drop(ctx) {
					const id = intOf(ctx.form, 'id');
					if (!id) return { ok: false, message: 'Which draft?' };
					const row = await ctx.db.get<{ source: string }>(`SELECT source FROM ${D} WHERE id = ?`, id);
					if (row && mailHidden(ctx, row)) return { ok: false, message: MAIL_ONLY };
					await ctx.db.run(`UPDATE ${D} SET status = 'dropped', decided_by = ? WHERE id = ? AND status = 'draft'`, ctx.staffId, id);
					return { redirect: '/p/assistant' };
				}
			}
		}
	})
};

