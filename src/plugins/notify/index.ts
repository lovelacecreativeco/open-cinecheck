// Notifications: a bell in the staff top bar with the unread count, a page listing what happened that matters to
// the signed-in person, mark read and mark all read, and each person's choice of which kinds they get, in the app
// and by email too. It watches the audit log for a few fixed actions (a booking made online, an incident opened, a
// payment received, an email that came back), checks for overdue gear, and takes other plugins' own notifications through `core.notify`
// (its `send` service). A notification is a title and a same-app link, nothing more; kept KEEP_DAYS days.
import { at } from '../../lib/addresses.ts';
import type { Block, CoreApi, FieldBlock, HookContext, PageContext, PluginDb, Plugin, RowAction } from '../../lib/plugin-api.ts';
import { intOf, mig, when } from '../kit.ts';
import { dealtWith } from '../../lib/auto-emails.ts';
import { cleanTitle, fromAudit, KEEP_DAYS, keepFrom, KINDS, kindOf, kindOk, kindWords, MAX_RECIPIENTS, overdueKey, prefFor, readInput, STALE_HOURS, type AuditRow, type Pref } from './rules.ts';
import { homeWidgets } from './home.ts';

const ID = 'notify';
const N = 'p_notify_items';
const P = 'p_notify_prefs';
const S = 'p_notify_state';
const C = 'p_notify_claims';
/** The audit actions read; the rest of the log is never looked at. */
const WATCHED = ['booking_created', 'incident_opened', 'invoice_payment', 'email_came_back'];
/** At most this many audit rows are read in one go (a long gap is caught up over several). */
const BATCH = 2000;
const EMAILS_PER_RUN = 50;

type Db = PluginDb;
interface Staff { id: number; role: 'admin' | 'staff'; email: string }
interface Ctx { db: Db; core: CoreApi; now: Date }

const activeStaff = (db: Db) => db.all<Staff>(`SELECT id, role, email FROM staff WHERE removed_at IS NULL ORDER BY id`);

async function prefsOf(db: Db, staffIds: number[], kind: string): Promise<Map<number, Pref>> {
	const out = new Map<number, Pref>();
	if (!staffIds.length) return out;
	const rows = await db.all<{ staff_id: number; app: number; email: number }>(`SELECT staff_id, app, email FROM ${P} WHERE kind = ?`, kind);
	for (const r of rows) out.set(Number(r.staff_id), { app: Number(r.app) === 1, email: Number(r.email) === 1 });
	return out;
}

/** Store one notification for each person who wants it (in the app, by email, or both). `source` (non-empty) makes it
 *  once per person: the same audit row or overdue claim never notifies anyone twice. Answers how many were stored. */
export async function deliver(ctx: Ctx, people: Staff[], n: { kind: string; title: string; href: string; source: string }): Promise<number> {
	const prefs = await prefsOf(ctx.db, people.map((p) => p.id), n.kind);
	let stored = 0;
	for (const p of people.slice(0, MAX_RECIPIENTS)) {
		const want = prefFor(n.kind, p.role, prefs.get(p.id));
		if (!want.app && !want.email) continue;
		const r = await ctx.db.run(
			`INSERT INTO ${N} (staff_id, kind, title, href, created_at, shown, email, source, cause) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
			p.id, n.kind, cleanTitle(n.title), n.href, ctx.now.toISOString(), want.app ? 1 : 0, want.email && p.email ? 'due' : 'none', n.source, ctx.core.cause?.() ?? ''
		);
		stored += r.changes ? 1 : 0;
	}
	return stored;
}

/** Read the audit log past the cursor and notify for the watched actions, in one transaction (so two pages loading
 *  at once never both read the same rows). Quick when nothing is new: two small reads. */
export async function catchUp(ctx: Ctx): Promise<number> {
	const cur = async () => Number((await ctx.db.get<{ value: string }>(`SELECT value FROM ${S} WHERE key = 'audit_cursor'`))?.value ?? 0);
	const top = Number((await ctx.db.get<{ n: number | null }>(`SELECT max(id) AS n FROM audit_log`))?.n ?? 0);
	if (top <= (await cur())) return 0;
	return ctx.core.transaction(async () => {
		const from = await cur();
		if (top <= from) return 0;
		const to = Math.min(top, from + BATCH);
		const rows = await ctx.db.all<AuditRow>(
			`SELECT id, at, staff_id, action, entity, entity_id, data FROM audit_log WHERE id > ? AND id <= ? AND action IN (${WATCHED.map(() => '?').join(', ')}) ORDER BY id`,
			from, to, ...WATCHED
		);
		const stale = ctx.now.getTime() - STALE_HOURS * 3600_000;
		let made = 0;
		let staff: Staff[] | null = null;
		for (const r of rows) {
			if (new Date(r.at).getTime() < stale) continue;
			const m = fromAudit({
				...r, staff_id: r.staff_id === null || r.staff_id === undefined ? null : Number(r.staff_id), id: Number(r.id),
				entity_id: r.entity_id === null ? null : Number(r.entity_id)
			});
			if (!m) continue;
			staff ??= await activeStaff(ctx.db);
			made += await deliver(ctx, staff.filter((s) => s.id !== m.actor), { kind: m.kind, title: m.title, href: m.href, source: `audit:${r.id}` });
		}
		await ctx.db.run(`UPDATE ${S} SET value = ? WHERE key = 'audit_cursor'`, String(to));
		return made;
	});
}

/** Bookings that are out past their return time (in the last week: older ones were told long ago), each told once
 *  per return time (claimed first). */
export async function checkOverdue(ctx: Ctx): Promise<number> {
	const rows = await ctx.db.all<{ id: number; return_at: string }>(
		`SELECT id, return_at FROM bookings WHERE status = 'out' AND dropped_at IS NULL AND return_at < ? AND return_at > ? ORDER BY return_at LIMIT 200`,
		ctx.now.toISOString(), new Date(ctx.now.getTime() - 7 * 86_400_000).toISOString()
	);
	let made = 0;
	for (const b of rows) {
		made += await ctx.core.transaction(async () => {
			const claimed = await ctx.db.run(`INSERT INTO ${C} (key, at) VALUES (?, ?) ON CONFLICT DO NOTHING`, overdueKey(Number(b.id), b.return_at), ctx.now.toISOString());
			if (!claimed.changes) return 0;
			return deliver(ctx, await activeStaff(ctx.db), { kind: 'overdue', title: `Booking #${b.id} is overdue`, href: `/bookings/${b.id}`, source: overdueKey(Number(b.id), b.return_at) });
		});
	}
	return made;
}

/** Email what was chosen by email: each one claimed ('sending') before it goes, so a restart never sends it twice. */
export async function sendDue(ctx: Ctx): Promise<number> {
	const due = await ctx.db.all<{ id: number; title: string; href: string; cause: string; email: string }>(
		`SELECT n.id, n.title, n.href, n.cause, s.email FROM ${N} n JOIN staff s ON s.id = n.staff_id WHERE n.email = 'due' AND s.removed_at IS NULL ORDER BY n.id LIMIT ${EMAILS_PER_RUN}`
	);
	if (!due.length || !(await ctx.core.emailReady())) return 0;
	let sent = 0;
	for (const d of due) {
		const claim = await ctx.db.run(`UPDATE ${N} SET email = 'sending' WHERE id = ? AND email = 'due'`, d.id);
		if (!claim.changes) continue;
		const link = `${ctx.core.origin()}${at(d.href)}`;
		const send = () =>
			ctx.core.autoEmail(`${ID}.notification`, { to: d.email, once: String(d.id), kind: 'notification', about: { entity: 'notification', id: d.id }, values: { title: d.title, link } });
		const r = await (d.cause && ctx.core.because ? ctx.core.because(d.cause, send) : send());
		const went = dealtWith(r);
		await ctx.db.run(`UPDATE ${N} SET email = ? WHERE id = ?`, went ? 'sent' : 'failed', d.id);
		if (went) sent++;
	}
	return sent;
}

const prune = (ctx: Ctx) => ctx.db.run(`DELETE FROM ${N} WHERE created_at < ?`, keepFrom(ctx.now).toISOString());

const unread = async (db: Db, staffId: number) => Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${N} WHERE staff_id = ? AND shown = 1 AND read_at IS NULL`, staffId))?.n ?? 0);

/** The kinds this person can choose from: the plugin's own, plus any a plugin sent them or they chose before. */
async function kindsFor(db: Db, staffId: number): Promise<string[]> {
	const seen = await db.all<{ kind: string }>(`SELECT DISTINCT kind FROM ${N} WHERE staff_id = ? UNION SELECT kind FROM ${P} WHERE staff_id = ?`, staffId, staffId);
	const extra = seen.map((r) => r.kind).filter((k) => !kindOf(k) && kindOk(k)).sort();
	return [...KINDS.map((k) => k.key), ...extra];
}

async function listPage(ctx: PageContext) {
	await catchUp(ctx).catch((e) => console.error(`[notify] catch up failed: ${(e as Error).message}`));
	await checkOverdue(ctx).catch((e) => console.error(`[notify] overdue check failed: ${(e as Error).message}`));
	const all = ctx.url.searchParams.get('show') === 'all';
	const rows = await ctx.db.all<{ id: number; title: string; href: string; created_at: string; read_at: string | null }>(
		`SELECT id, title, href, created_at, read_at FROM ${N} WHERE staff_id = ? AND shown = 1 ${all ? '' : 'AND read_at IS NULL'} ORDER BY id DESC LIMIT 200`,
		ctx.staffId
	);
	const count = await unread(ctx.db, ctx.staffId);
	const blocks: Block[] = [
		{ type: 'links', style: 'choices', label: 'Show', items: [{ label: `Unread (${count})`, href: '/p/notify', current: !all }, { label: 'All', href: '/p/notify?show=all', current: all }] }
	];
	if (count) blocks.push({ type: 'form', id: 'read-all', action: 'readAll', submit: `Mark all ${count} read`, tone: 'quiet', fields: [] });
	blocks.push({
		type: 'table',
		caption: all ? 'All notifications' : 'Unread notifications',
		columns: ['What', 'When', 'Status'],
		empty: all ? `Nothing in the last ${KEEP_DAYS} days.` : 'Nothing unread.',
		rows: rows.map((r) => ({
			cells: [{ text: r.title, href: r.href }, when(r.created_at, ctx.zone), r.read_at ? { text: 'Read', tone: 'ok' as const } : { text: 'Unread', tone: 'warn' as const }],
			actions: r.read_at ? [] : [<RowAction>{ label: 'Mark read', action: 'read', values: { id: r.id } }]
		}))
	});
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Choose what you get', href: '/p/notify/choices' }] });
	return { title: 'Notifications', intro: `What happened that matters to you, newest first. Kept ${KEEP_DAYS} days.`, blocks };
}

async function choicesPage(ctx: PageContext) {
	const me = await ctx.db.get<{ role: 'admin' | 'staff' }>(`SELECT role FROM staff WHERE id = ?`, ctx.staffId);
	const role = me?.role === 'admin' ? 'admin' : 'staff';
	const saved = new Map((await ctx.db.all<{ kind: string; app: number; email: number }>(
		`SELECT kind, app, email FROM ${P} WHERE staff_id = ?`, ctx.staffId
	)).map((r) => [r.kind, { app: Number(r.app) === 1, email: Number(r.email) === 1 }]));
	const fields: FieldBlock[] = [];
	const kinds = await kindsFor(ctx.db, ctx.staffId);
	kinds.forEach((k, i) => {
		const p = prefFor(k, role, saved.get(k));
		const g = kindWords(k);
		fields.push({ name: `kind_${i}`, label: '', type: 'hidden', value: k });
		fields.push({ name: `app_${i}`, label: 'Under the bell', type: 'checkbox', value: p.app, group: g, hint: kindOf(k)?.hint });
		fields.push({ name: `email_${i}`, label: 'By email too', type: 'checkbox', value: p.email, group: g });
	});
	const ready = await ctx.core.emailReady();
	const blocks: Block[] = [];
	if (!ready) blocks.push({ type: 'notice', tone: 'info', title: 'Email isn’t set up yet', text: 'What you choose by email waits until an administrator sets it up under Settings → Email.' });
	blocks.push({ type: 'form', id: 'prefs', action: 'prefs', submit: 'Save my choices', layout: 'groups', fields });
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Back to notifications', href: '/p/notify' }] });
	return { title: 'Choose what you get', intro: 'For each kind: under the bell, by email to your staff address, both or neither. Only you see these.', blocks };
}

export const notify: Plugin = {
	id: ID,
	name: 'Notifications',
	description: 'A bell in the top bar with the unread count, and a page of what happened that matters to you. It lists a booking made online, gear overdue, an incident opened, a payment received, and other plugins’ own news. Each person chooses which kinds they get, and by email too.',
	version: 1,
	category: 'Other',
	bestFor: ['everyone'],
	icon: 'bell',
	adds: [
		'A bell in the top bar with the unread count', 'A Notifications page with mark read and mark all read',
		'Each person chooses which kinds they get, under the bell and by email', 'Other plugins’ own news in the same list'
	],
	autoEmails: [{
		key: 'notification', label: 'Notification', when: 'Something happens that a staff member chose to hear about by email',
		to: 'That staff member', subject: '{{title}}',
		body: '{{title}}\n\nOpen it: {{link}}\n\nYou get this because you chose it by email under Notifications → Choose what you get.',
		placeholders: [{ key: 'title', label: 'what happened' }, { key: 'link', label: 'its page' }]
	}],
	migrations: [
		mig('001_notify', `CREATE TABLE ${N} (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), kind TEXT NOT NULL, title TEXT NOT NULL, href TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT, shown INTEGER NOT NULL DEFAULT 1, email TEXT NOT NULL DEFAULT 'none', source TEXT NOT NULL DEFAULT '');
CREATE INDEX p_notify_items_staff ON ${N}(staff_id, read_at);
CREATE INDEX p_notify_items_created ON ${N}(created_at);
CREATE INDEX p_notify_items_email ON ${N}(email);
CREATE UNIQUE INDEX p_notify_items_once ON ${N}(staff_id, source) WHERE source <> '';
CREATE TABLE ${P} (staff_id INTEGER NOT NULL REFERENCES staff(id), kind TEXT NOT NULL, app INTEGER NOT NULL, email INTEGER NOT NULL, PRIMARY KEY (staff_id, kind));
CREATE TABLE ${C} (key TEXT PRIMARY KEY, at TEXT NOT NULL);
CREATE TABLE ${S} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO ${S} (key, value) SELECT 'audit_cursor', CAST(coalesce(max(id), 0) AS TEXT) FROM audit_log`),
		// What it is a word about ("workflows:12"), so the email that is sent later says it too.
		mig('002_cause', `ALTER TABLE ${N} ADD COLUMN cause TEXT NOT NULL DEFAULT ''`)
	],
	/** `core.notify` lands here: { staffIds | role, title, href, kind } → { ok, delivered }. */
	async deliverNotice(ctx: HookContext, args: unknown) {
			const r = readInput(args);
			if (!r.ok) return { ok: false, delivered: 0, message: r.message };
			const v = r.value;
			const staff = (await activeStaff(ctx.db)).filter((s) => (v.staffIds ? v.staffIds.includes(s.id) : v.role === 'admin' ? s.role === 'admin' : true));
			const delivered = await deliver(ctx, staff, { kind: v.kind, title: v.title, href: v.href, source: '' });
			return { ok: true, delivered };
	},
	menu: [{ label: 'What you are told about', href: '/p/notify/choices', group: 'account', icon: 'bell' }],
	homeWidgets,
	hooks: {
		async bell(ctx) {
			if (!ctx.staffId) return null;
			await catchUp(ctx).catch((e) => console.error(`[notify] catch up failed: ${(e as Error).message}`));
			return { count: await unread(ctx.db, ctx.staffId), href: '/p/notify', label: 'Notifications' };
		},
		async tick(ctx) {
			await catchUp(ctx);
			await checkOverdue(ctx);
			await sendDue(ctx);
			await prune(ctx);
		}
	},
	pages: {
		'': {
			load: listPage,
			actions: {
				async read(ctx) {
					const id = intOf(ctx.form, 'id');
					const r = id ? await ctx.db.run(`UPDATE ${N} SET read_at = ? WHERE id = ? AND staff_id = ? AND read_at IS NULL`, ctx.now.toISOString(), id, ctx.staffId) : { changes: 0 };
					return r.changes ? { ok: true, message: 'Marked read.' } : { ok: false, message: 'That one is already read, or isn’t yours.' };
				},
				async readAll(ctx) {
					const r = await ctx.db.run(`UPDATE ${N} SET read_at = ? WHERE staff_id = ? AND shown = 1 AND read_at IS NULL`, ctx.now.toISOString(), ctx.staffId);
					return { ok: true, message: r.changes ? `Marked ${r.changes} read.` : 'Nothing was unread.' };
				}
			}
		},
		choices: {
			load: choicesPage,
			actions: {
				async prefs(ctx) {
					const allowed = new Set(await kindsFor(ctx.db, ctx.staffId));
					let saved = 0;
					await ctx.core.transaction(async () => {
						for (let i = 0; i < 200; i++) {
							const k = String(ctx.form.get(`kind_${i}`) ?? '');
							if (!k) break;
							if (!allowed.has(k)) continue;
							const app = ctx.form.get(`app_${i}`) === 'yes' ? 1 : 0;
							const email = ctx.form.get(`email_${i}`) === 'yes' ? 1 : 0;
							await ctx.db.run(`DELETE FROM ${P} WHERE staff_id = ? AND kind = ?`, ctx.staffId, k);
							await ctx.db.run(`INSERT INTO ${P} (staff_id, kind, app, email) VALUES (?, ?, ?, ?)`, ctx.staffId, k, app, email);
							saved++;
						}
					});
					await ctx.core.audit('notify_choices_saved', 'staff', ctx.staffId, { kinds: saved });
					return { ok: true, message: 'Saved. What you chose applies from now on.' };
				}
			}
		}
	}
};
