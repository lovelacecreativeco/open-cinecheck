// Training and certifications. An administrator names the certifications the program gives ("Drone pilot",
// "Lighting safety"), each valid for a number of months or for good. Each is a tick on every model and kit model (a
// record field): the gear that needs it. Staff grant one on a borrower's own page (the day, who granted it, a note)
// and can revoke it: a revoked grant is kept, marked revoked, never deleted. Gear that needs a certification the borrower doesn't hold, or holds expired, is
// refused at checkout with a link to grant it. A booking is made anyway and its page says what is missing (the
// training can happen before pickup), unless the setting "Refuse the booking too" is on. A kit model needs what it
// needs itself and what any part in its kits needs.
import type { Block, Cell, FieldChange, HookContext, PageContext, PartOf, Plugin, PluginDb, RecordField, RecordPart, RowAction } from '../../lib/plugin-api.ts';
import { borrowerField, cap, day, intOf, kept, lw, mig, parseDay, refuse, str, toDay } from '../kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';

export const ID = 'certifications';
const C = 'p_certifications_certs';
const N = 'p_certifications_needs';
const G = 'p_certifications_grants';
export const MAX_MONTHS = 120;

export interface Cert { id: number; name: string; months: number | null }
export interface Grant { id: number; cert_id: number; borrower_id: number; granted_on: string; expires_on: string | null; granted_by: number | null; note: string; revoked_at: string | null }

/** A day ("2026-01-31") that many months later, kept inside the month (Jan 31 + 1 month is Feb 28). */
export function addMonths(d: string, months: number): string {
	const [y, m, dd] = d.split('-').map(Number);
	const total = y * 12 + (m - 1) + months;
	const ny = Math.floor(total / 12), nm = (total % 12) + 1;
	const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
	return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
}

/** Pure: does this grant count on `onDay`? Not revoked, granted by then, and not past its last day. */
export const grantCounts = (g: Pick<Grant, 'granted_on' | 'expires_on' | 'revoked_at'>, onDay: string) =>
	g.revoked_at === null && g.granted_on <= onDay && (g.expires_on === null || g.expires_on >= onDay);

const showDay = (d: string, zone: string) => day(`${d}T12:00:00Z`, zone);
const validFor = (months: number | null) => (months ? `${months} month${months === 1 ? '' : 's'}` : 'No expiry');

/** The certifications a model needs, and a kit model (its own, and any of its kits' parts'). */
export async function needsOf(db: PluginDb, target: { modelId?: number | null; kitModelId?: number | null }): Promise<Array<Cert & { via: string | null }>> {
	if (target.modelId) {
		return (await db.all<Cert>(
			`SELECT c.id, c.name, c.months FROM ${N} n JOIN ${C} c ON c.id = n.cert_id JOIN models m ON m.id = n.entity_id AND m.created_at = n.made WHERE n.entity = 'model' AND n.entity_id = ? ORDER BY lower(c.name)`,
			target.modelId
		)).map((c) => ({ ...c, via: null }));
	}
	if (!target.kitModelId) return [];
	const own = await db.all<Cert>(
		`SELECT c.id, c.name, c.months FROM ${N} n JOIN ${C} c ON c.id = n.cert_id JOIN kit_models k ON k.id = n.entity_id AND k.created_at = n.made WHERE n.entity = 'kit_model' AND n.entity_id = ? ORDER BY lower(c.name)`,
		target.kitModelId
	);
	const parts = await db.all<Cert & { part: string }>(
		`SELECT DISTINCT c.id, c.name, c.months, m.name AS part FROM kits k JOIN items i ON i.kit_id = k.id AND i.status NOT IN ('retired', 'lost') JOIN models m ON m.id = i.model_id
		 JOIN ${N} n ON n.entity = 'model' AND n.entity_id = m.id AND n.made = m.created_at JOIN ${C} c ON c.id = n.cert_id
		 WHERE k.kit_model_id = ? ORDER BY m.name`,
		target.kitModelId
	);
	const out: Array<Cert & { via: string | null }> = own.map((c) => ({ ...c, via: null }));
	for (const p of parts) if (!out.some((c) => c.id === p.id)) out.push({ id: p.id, name: p.name, months: p.months, via: p.part });
	return out;
}

/** The grant that counts for a person and a certification on a day, or why none does. */
export async function standing(db: PluginDb, borrowerId: number, certId: number, onDay: string): Promise<{ ok: true; grant: Grant } | { ok: false; expired: string | null }> {
	const rows = await db.all<Grant>(
		`SELECT id, cert_id, borrower_id, granted_on, expires_on, granted_by, note, revoked_at FROM ${G} WHERE borrower_id = ? AND cert_id = ? ORDER BY id DESC`,
		borrowerId, certId
	);
	const good = rows.filter((g) => grantCounts(g, onDay)).sort((a, b) => (b.expires_on ?? '9999').localeCompare(a.expires_on ?? '9999'))[0];
	if (good) return { ok: true, grant: good };
	const lastExpired = rows.filter((g) => g.revoked_at === null && g.expires_on !== null && g.expires_on < onDay).map((g) => g.expires_on!).sort().pop() ?? null;
	return { ok: false, expired: lastExpired };
}

export interface Missing { cert: Cert; gear: string; expired: string | null }

/** What this person lacks for these pieces of gear on a day: each missing certification once, with the gear that
 *  needs it. `gear` is a name ("DJI Mavic", or "Drone kit (its DJI Mavic)" for a part). */
export async function missingFor(db: PluginDb, borrowerId: number, wants: Array<{ modelId?: number | null; kitModelId?: number | null; name: string }>, onDay: string): Promise<Missing[]> {
	const out: Missing[] = [];
	for (const w of wants) {
		for (const c of await needsOf(db, w)) {
			if (out.some((m) => m.cert.id === c.id)) continue;
			const st = await standing(db, borrowerId, c.id, onDay);
			if (!st.ok) out.push({ cert: { id: c.id, name: c.name, months: c.months }, gear: c.via ? `${w.name} (its ${c.via})` : w.name, expired: st.expired });
		}
	}
	return out;
}

/** "Ada Park doesn’t hold Drone pilot, which DJI Mavic needs" or "Ada Park’s Drone pilot expired on Mon, Jan 5…". */
export function missingWords(who: string, m: Missing, zone: string): string {
	return m.expired ? `${who}’s ${m.cert.name} certification expired on ${showDay(m.expired, zone)}, and ${m.gear} needs it` : `${who} doesn’t hold ${m.cert.name}, which ${m.gear} needs`;
}

/** Opens their certifications on their own page, or on this plugin's for somebody who may not see people. */
const grantHref = (borrowerId: number, certId?: number) => `/p/${ID}/borrower?borrower=${borrowerId}${certId ? `&cert=${certId}` : ''}#grant`;
/** A person's own page, at their certifications. */
const partHref = (borrowerId: number) => `/borrowers/${borrowerId}#part-${ID}-h` as const;
const seesPeople = (ctx: PageContext) => ctx.can?.('borrowers') ?? true;
const personHref = (ctx: PageContext, borrowerId: number) => (seesPeople(ctx) ? partHref(borrowerId) : `/p/${ID}/borrower?borrower=${borrowerId}`);
const nameOf = async (db: PluginDb, table: 'models' | 'kit_models', id: number) => (await db.get<{ name: string }>(`SELECT name FROM ${table} WHERE id = ?`, id))?.name ?? 'This gear';

/** The lines of a booking as gear to check. */
async function bookingWants(db: PluginDb, bookingId: number) {
	return await db.all<{ modelId: number | null; kitModelId: number | null; name: string }>(
		`SELECT l.model_id AS "modelId", l.kit_model_id AS "kitModelId", coalesce(m.name, k.name) AS name FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models k ON k.id = l.kit_model_id WHERE l.booking_id = ? ORDER BY l.id`,
		bookingId
	);
}

const migration = mig('001_certifications', `CREATE TABLE ${C} (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	months INTEGER CHECK (months IS NULL OR (months >= 1 AND months <= ${MAX_MONTHS})),
	created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ${C}_name ON ${C} (lower(name));
CREATE TABLE ${N} (
	id INTEGER PRIMARY KEY,
	cert_id INTEGER NOT NULL REFERENCES ${C}(id),
	entity TEXT NOT NULL CHECK (entity IN ('model', 'kit_model')),
	entity_id INTEGER NOT NULL,
	made TEXT NOT NULL,
	added_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ${N}_one ON ${N} (cert_id, entity, entity_id);
CREATE INDEX ${N}_entity ON ${N} (entity, entity_id);
CREATE TABLE ${G} (
	id INTEGER PRIMARY KEY,
	cert_id INTEGER NOT NULL REFERENCES ${C}(id),
	borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
	granted_on TEXT NOT NULL,
	expires_on TEXT,
	granted_by INTEGER,
	note TEXT NOT NULL DEFAULT '',
	granted_at TEXT NOT NULL,
	revoked_at TEXT,
	revoked_by INTEGER
);
CREATE INDEX ${G}_borrower ON ${G} (borrower_id, cert_id);`);
// What gear needs lives on the models and kit models now (the core's record fields: their pages, their lists' bulk edit,
// their sheets). The table becomes a view of them, so every check reads it as before.
const needsOnRecords = mig('002_needs_on_records', `INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', 'needs_' || CAST(n.cert_id AS TEXT), n.entity, n.entity_id, n.made, '1' FROM ${N} n JOIN models m ON m.id = n.entity_id AND m.created_at = n.made WHERE n.entity = 'model';
INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', 'needs_' || CAST(n.cert_id AS TEXT), n.entity, n.entity_id, n.made, '1' FROM ${N} n JOIN kit_models k ON k.id = n.entity_id AND k.created_at = n.made WHERE n.entity = 'kit_model';
DROP TABLE ${N};
CREATE VIEW ${N} AS
	SELECT CASE WHEN f.plugin = '${ID}' AND f.field LIKE 'needs_%' THEN CAST(substr(f.field, 7) AS INTEGER) END AS cert_id, f.entity, f.entity_id, f.made
	FROM record_fields f WHERE f.plugin = '${ID}' AND f.field LIKE 'needs_%' AND f.value = '1' AND f.entity IN ('model', 'kit_model')`);

/** Every grant not revoked, the best per person and certification (the latest expiry; no expiry beats any). */
async function bestGrants(db: PluginDb, where = '', ...params: unknown[]) {
	const rows = await db.all<Grant & { cert: string; person: string }>(
		`SELECT g.id, g.cert_id, g.borrower_id, g.granted_on, g.expires_on, g.granted_by, g.note, g.revoked_at, c.name AS cert, b.name AS person
		 FROM ${G} g JOIN ${C} c ON c.id = g.cert_id JOIN borrowers b ON b.id = g.borrower_id WHERE g.revoked_at IS NULL ${where}`,
		...params
	);
	const best = new Map<string, (typeof rows)[number]>();
	for (const r of rows) {
		const k = `${r.borrower_id}:${r.cert_id}`;
		const had = best.get(k);
		if (!had || (had.expires_on !== null && (r.expires_on === null || r.expires_on > had.expires_on))) best.set(k, r);
	}
	return [...best.values()];
}

async function certOptions(db: PluginDb) {
	return (await db.all<Cert>(`SELECT id, name, months FROM ${C} ORDER BY lower(name)`)).map((c) => ({ value: c.id, label: c.months ? `${c.name} (valid ${validFor(c.months)})` : c.name }));
}

function readMonths(f: FormData): { ok: true; months: number | null } | { ok: false } {
	const t = str(f, 'months', 10);
	if (!t) return { ok: true, months: null };
	if (!/^\d{1,3}$/.test(t) || Number(t) < 1 || Number(t) > MAX_MONTHS) return { ok: false };
	return { ok: true, months: Number(t) };
}

export const certifications: Plugin = withPageApi({
	id: ID,
	name: 'Training and certifications',
	description: 'Name the certifications your program gives (drone pilot, lighting safety), say which gear needs which, and record who holds them. Gear that needs one goes out only to someone who holds it.',
	version: 1,
	category: 'People',
	bestFor: ['education', 'higher-ed', 'rental'],
	worksWith: [
		{ id: 'rosters', line: 'grant one to a whole class after a training, until the end of its term with Semesters' },
		{ id: 'productions', line: 'a production warns when someone on it lacks one its gear needs' }
	],
	icon: 'safety',
	adds: [
		'Certifications, each valid for a number of months or for good', 'A tick for each on models and kit models: the gear that needs it',
		'What each person holds, on their own page, to grant, renew and revoke', 'Checkout refused without the certification the gear needs'
	],
	settings: [
		{
			key: 'at_booking', label: 'Refuse the booking too, not only checkout', type: 'boolean', default: false,
			hint: 'Off: the booking is made and its page says which certification is missing, so there is time to train before pickup. Checkout is refused either way.'
		}
	],
	events: [
		{ type: 'kind_changed', label: 'A kind of certification is added or changed (Training and certifications plugin)', actions: ['certification_added', 'certification_saved'] },
		{ type: 'granted', label: 'Somebody is given a certification (Training and certifications plugin)', actions: ['certification_granted'], about: 'borrower' },
		{ type: 'revoked', label: 'Somebody’s certification is taken back (Training and certifications plugin)', actions: ['certification_revoked'], about: 'borrower' },
		{ type: 'needed', label: 'Gear starts to need a certification (Training and certifications plugin)', actions: ['certification_needed'] }
	],
	migrations: [migration, needsOnRecords],
	menu: [{ label: 'Certifications', href: `/p/${ID}`, group: 'people', icon: 'safety' }],
	async beforeUninstall(ctx) {
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${N}`))?.n ?? 0);
		return n
			? `${n} model${n === 1 ? '' : 's'} and kit model${n === 1 ? '' : 's'} need a certification. While this is uninstalled they go out to anyone. Every certification and grant is kept.`
			: null;
	},
	// Other plugins ask: Class rosters grants one to a whole class, Productions warns before approving when someone on
	// it lacks one the linked gear needs. Each answers null with this plugin off, and the asker goes on without it.
	provides: {
		list: async (ctx) => ctx.db.all<Cert>(`SELECT id, name, months FROM ${C} ORDER BY lower(name)`),
		/** Grant one certification to many people on a day. Someone who already holds it, valid that day, is skipped.
		 *  `until` (a day) replaces the usual expiry: the end of a term, from Semesters. */
		grantMany: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { certId?: unknown; borrowerIds?: unknown; on?: unknown; until?: unknown; note?: unknown; staffId?: unknown };
			const c = await ctx.db.get<Cert>(`SELECT id, name, months FROM ${C} WHERE id = ?`, Number(a.certId) || 0);
			if (!c) return { ok: false, message: 'Choose a certification.' };
			const today = toDay(ctx.now, ctx.zone);
			const on = typeof a.on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.on) ? a.on : today;
			if (on > today) return { ok: false, message: 'That day hasn’t come yet. Choose today or a day before.' };
			const until = typeof a.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.until) ? a.until : null;
			const expires = until ?? (c.months ? addMonths(on, c.months) : null);
			if (expires !== null && expires < today) return { ok: false, message: `It would already have expired on ${showDay(expires, ctx.zone)}.` };
			const ids = [...new Set((Array.isArray(a.borrowerIds) ? a.borrowerIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
			let granted = 0, held = 0;
			for (const who of ids) {
				if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, who))) continue;
				const st = await standing(ctx.db, who, c.id, today);
				if (st.ok && (st.grant.expires_on === null || (expires !== null && st.grant.expires_on >= expires))) { held++; continue; }
				const r = await ctx.db.run(
					`INSERT INTO ${G} (cert_id, borrower_id, granted_on, expires_on, granted_by, note, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
					c.id, who, on, expires, Number(a.staffId) || ctx.staffId, String(a.note ?? '').slice(0, 1000), ctx.now.toISOString()
				);
				await ctx.core.audit('certification_granted', 'borrower', who, { cert: c.id, grant: Number(r.lastInsertRowid) });
				granted++;
			}
			return { ok: true, granted, held, name: c.name, expires };
		},
		/** Which certifications each of these people holds today: { [borrowerId]: ["Camera basics", …] }. */
		held: async (ctx, args) => {
			const ids = (Array.isArray((args as { borrowerIds?: unknown })?.borrowerIds)
				? (args as { borrowerIds: unknown[] }).borrowerIds
				: []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
			const today = toDay(ctx.now, ctx.zone);
			const out: Record<number, string[]> = {};
			if (!ids.length) return out;
			for (const g of await bestGrants(ctx.db, `AND g.borrower_id IN (${ids.map(() => '?').join(', ')})`, ...ids)) if (grantCounts(g, today)) (out[g.borrower_id] ??= []).push(g.cert);
			return out;
		},
		/** What each of these people lacks for the gear on these bookings today, in words. */
		missing: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { people?: unknown; bookingIds?: unknown };
			const people = (Array.isArray(a.people) ? a.people : []).map((x) => x as { id?: unknown; name?: unknown }).filter((x) => Number.isInteger(Number(x.id)) && Number(x.id) > 0).slice(0, 100);
			const bookings = (Array.isArray(a.bookingIds) ? a.bookingIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50);
			const wants = (await Promise.all(bookings.map((b) => bookingWants(ctx.db, b)))).flat();
			if (!wants.length) return [];
			const today = toDay(ctx.now, ctx.zone);
			const out: string[] = [];
			for (const p of people) for (const m of await missingFor(ctx.db, Number(p.id), wants, today)) out.push(missingWords(String(p.name ?? 'Someone'), m, ctx.zone));
			return out;
		}
	},
	homeWidgets,
	hooks: {
		recordFields: async (ctx) => (await ctx.db.all<Cert>(`SELECT id, name, months FROM ${C} ORDER BY lower(name)`)).map((c): RecordField =>
			({ key: `needs_${c.id}`, on: ['model', 'kit_model'], label: `Needs: ${c.name}`, type: 'yesno', admin: true, aliases: [`Needs ${c.name}`] })),
		async fieldChanging(ctx, e: FieldChange) {
			const cert = Number(/^needs_(\d+)$/.exec(e.field)?.[1] ?? 0);
			if (cert) await ctx.core.audit(e.to === null ? 'certification_unneeded' : 'certification_needed', 'plugin', cert, { entity: e.kind, id: e.id });
		},
		recordParts: (ctx, e) => partOf(ctx, e),
		async forgetPerson(ctx, e) {
			await ctx.db.run(`UPDATE ${G} SET note = '' WHERE borrower_id = ?`, e.borrowerId);
		},
		async beforeBooking(ctx, e) {
			if (ctx.settings.at_booking !== true) return { ok: true };
			const wants = [];
			for (const l of e.lines) wants.push({
				modelId: l.modelId, kitModelId: l.kitModelId,
				name: l.modelId ? await nameOf(ctx.db, 'models', l.modelId) : await nameOf(ctx.db, 'kit_models', l.kitModelId ?? 0)
			});
			const missing = await missingFor(ctx.db, e.borrowerId, wants, toDay(e.pickupAt, ctx.zone));
			if (!missing.length) return { ok: true };
			const who = (await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, e.borrowerId))?.name ?? 'They';
			return {
				ok: false,
				reason: `${missingWords(who, missing[0], ctx.zone)}${missing.length > 1 ? ` (and ${missing.length - 1} more certification${missing.length > 2 ? 's' : ''})` : ''}. Grant it under Certifications first, or leave that gear off this ${lw(ctx.terms?.booking, 'booking')}.`
			};
		},
		async beforeCheckout(ctx, e) {
			const b = await ctx.db.get<{ borrower_id: number; name: string }>(`SELECT b.borrower_id, br.name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`, e.bookingId);
			if (!b) return { ok: true };
			const model = await nameOf(ctx.db, 'models', e.modelId);
			const wants: Array<{ modelId?: number; kitModelId?: number; name: string }> = [];
			if (e.kitId) {
				const kit = await ctx.db.get<{ kit_model_id: number; name: string }>(`SELECT kit_model_id, name FROM kits WHERE id = ?`, e.kitId);
				if (kit) {
					// The kit model's own needs here; each part's needs through its own model below.
					const own = (await needsOf(ctx.db, { kitModelId: kit.kit_model_id })).filter((c) => c.via === null);
					if (own.length) wants.push({ kitModelId: kit.kit_model_id, name: kit.name });
				}
				wants.push({ modelId: e.modelId, name: kit ? `${kit.name} (its ${model})` : model });
			} else wants.push({ modelId: e.modelId, name: model });
			const missing = await missingFor(ctx.db, b.borrower_id, wants, toDay(ctx.now, ctx.zone));
			if (!missing.length) return { ok: true };
			const m = missing[0];
			return { ok: false, reason: `${missingWords(b.name, m, ctx.zone)}, so it can’t go out.`, action: { label: `Grant ${m.cert.name}`, href: grantHref(b.borrower_id, m.cert.id) } };
		},
		// A handoff of gear that is out passes it to someone new: they must hold what that gear needs, as a scan asks.
		async beforeTransfer(ctx, e) {
			if (!e.gearOut) return { ok: true };
			const missing = await missingFor(ctx.db, e.toBorrowerId, await bookingWants(ctx.db, e.bookingId), toDay(ctx.now, ctx.zone));
			if (!missing.length) return { ok: true };
			const who = (await ctx.db.get<{ name: string }>('SELECT name FROM borrowers WHERE id = ?', e.toBorrowerId))?.name ?? 'They';
			const m = missing[0];
			return { ok: false, reason: `${missingWords(who, m, ctx.zone)}, so it can’t be handed to them.`, action: { label: `Grant ${m.cert.name}`, href: grantHref(e.toBorrowerId, m.cert.id) } };
		},
		async bookingNotices(ctx, e) {
			if (e.status !== 'reserved' && e.status !== 'out' && e.status !== 'draft') return [];
			const bk = await ctx.db.get<{ pickup_at: string; name: string }>(`SELECT b.pickup_at, br.name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`, e.bookingId);
			if (!bk) return [];
			const today = toDay(ctx.now, ctx.zone);
			const pickup = toDay(new Date(bk.pickup_at), ctx.zone);
			const missing = await missingFor(ctx.db, e.borrowerId, await bookingWants(ctx.db, e.bookingId), e.status === 'out' || pickup < today ? today : pickup);
			if (!missing.length) return [];
			return [{
				tone: 'warn',
				title: missing.length === 1 ? `Needs ${missing[0].cert.name}` : `Needs ${missing.length} certifications`,
				text: `${missing.map((m) => missingWords(bk.name, m, ctx.zone)).join('. ')}. That gear can’t go out until it is granted.`,
				action: { label: missing.length === 1 ? `Grant ${missing[0].cert.name}` : 'Grant them', href: grantHref(e.borrowerId, missing.length === 1 ? missing[0].cert.id : undefined) }
			}];
		},
		async bookingSteps(ctx, e) {
			const all = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${C} ORDER BY name LIMIT 30`);
			const today = toDay(ctx.now, ctx.zone), best = await bestGrants(ctx.db, 'AND g.borrower_id = ?', e.borrowerId);
			return all.map((c) => {
				const g = best.find((x) => x.cert === c.name), counts = g && grantCounts(g, today);
				return counts
					? { done: true, label: `You have ${c.name}${g.expires_on ? `, until ${showDay(g.expires_on, ctx.zone)}` : ''}`, for: 'Gear that needs training' }
					: { done: false, label: g ? `Your ${c.name} has expired` : `Get ${c.name}`, text: 'Ask us how.', for: 'Gear that needs training' };
			});
		},
		async borrowerNotices(ctx, e) {
			// What they hold is on their page already (recordParts): only what has run out is said at the top.
			const today = toDay(ctx.now, ctx.zone);
			const expired = (await bestGrants(ctx.db, 'AND g.borrower_id = ?', e.borrowerId)).filter((g) => g.expires_on !== null && g.expires_on < today).sort((a, b) => a.cert.localeCompare(b.cert));
			return expired.length
				? [{
					tone: 'warn', title: expired.length === 1 ? `${expired[0].cert} expired` : `${expired.length} certifications expired`,
					text: `${expired.length === 1 ? '' : `${expired.map((g) => g.cert).join(', ')}. `}Gear that needs it can’t go out to them.`,
					action: { label: 'Renew', href: partHref(e.borrowerId) }
				}]
				: [];
		}
	},
	pages: {
		'': {
			adminActions: ['add'],
			async load(ctx) {
				const today = toDay(ctx.now, ctx.zone);
				const soon = addDays(today, 30);
				const certs = await ctx.db.all<Cert>(`SELECT id, name, months FROM ${C} ORDER BY lower(name)`);
				const best = await bestGrants(ctx.db);
				const needs = await gearNeeding(ctx.db);
				const blocks: Block[] = [];
				blocks.push({
					type: 'table', caption: 'Certifications', columns: ['Certification', 'Valid for', 'Held by', 'Gear that needs it'],
					empty: ctx.staffRole === 'admin' ? 'None yet. Add the first one below.' : 'None yet. An administrator adds them.',
					rows: certs.map((c) => {
						const holders = best.filter((g) => g.cert_id === c.id && grantCounts(g, today)).length;
						const gear = needs.filter((n) => n.cert_id === c.id).map((n) => n.name);
						return {
							cells: [{ text: c.name, href: `/p/${ID}/cert?id=${c.id}` }, validFor(c.months), `${holders} ${holders === 1 ? 'person' : 'people'}`, gear.length ? gear.join(', ') : 'Nothing yet']
						};
					})
				});
				const expiring = best.filter((g) => g.expires_on !== null && g.expires_on >= today && g.expires_on <= soon).sort((a, b) => a.expires_on!.localeCompare(b.expires_on!));
				blocks.push({
					type: 'table', caption: 'Expiring in the next 30 days', columns: [cap(ctx.terms.borrower, 'Borrower'), 'Certification', 'Expires'], empty: 'Nothing expires in the next 30 days.',
					rows: expiring.map((g) => ({ cells: [{ text: g.person, href: personHref(ctx, g.borrower_id) }, g.cert, { text: showDay(g.expires_on!, ctx.zone), tone: 'warn' as const }] }))
				});
				blocks.push({ type: 'links', head: true, items: [{ label: cap(ctx.terms.borrowers, 'Borrowers'), href: seesPeople(ctx) ? '/borrowers' : `/p/${ID}/borrower` }] });
				if (ctx.staffRole === 'admin')
					blocks.push({ type: 'form', id: 'add', title: 'Add a certification', action: 'add', submit: 'Add the certification', fields: [
						{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, hint: 'Like Drone pilot or Lighting safety.' },
						{ name: 'months', label: 'Valid for (months)', type: 'number', min: 1, max: MAX_MONTHS, hint: 'Leave it empty if it never expires.' }
					] });
				const on = ctx.settings.at_booking === true;
				return {
					title: 'Training and certifications',
					intro: `Gear that needs a certification goes out only to someone who holds it. Grant one on the ${lw(ctx.terms.borrower, 'borrower')}’s own page. ${on ? `A ${lw(ctx.terms.booking, 'booking')} for it is refused too.` : `A ${lw(ctx.terms.booking, 'booking')} for it is still made, and its page says what is missing.`}`,
					blocks
				};
			},
			actions: {
				async add(ctx) {
					const name = str(ctx.form, 'name', 80);
					const values = kept(ctx.form, ['name', 'months']);
					if (!name) return refuse('Type a name.', 'name', values);
					const months = readMonths(ctx.form);
					if (!months.ok) return refuse(`Type a whole number of months from 1 to ${MAX_MONTHS}, or leave it empty.`, 'months', values);
					if (await ctx.db.get(`SELECT 1 AS x FROM ${C} WHERE lower(name) = lower(?)`, name)) return refuse('There is already a certification with that name.', 'name', values);
					const r = await ctx.db.run(`INSERT INTO ${C} (name, months, created_at) VALUES (?, ?, ?)`, name, months.months, ctx.now.toISOString());
					await ctx.core.audit('certification_added', 'plugin', Number(r.lastInsertRowid), { months: months.months ?? 0 });
					return { ok: true, message: `Added ${name}. Tick it on the models and kit models that need it.`, action: { label: 'Models', href: '/models' } };
				}
			}
		},
		cert: {
			adminActions: ['edit'],
			async load(ctx) {
				const id = intOf(ctx.url.searchParams, 'id') ?? 0;
				const c = await ctx.db.get<Cert>(`SELECT id, name, months FROM ${C} WHERE id = ?`, id);
				if (!c) return {
					title: 'No such certification',
					blocks: [{ type: 'notice', tone: 'warn', title: 'That certification isn’t here.', action: { label: 'All certifications', href: `/p/${ID}` } }]
				};
				const today = toDay(ctx.now, ctx.zone);
				const best = (await bestGrants(ctx.db, 'AND g.cert_id = ?', id)).sort((a, b) => a.person.localeCompare(b.person));
				const needs = (await gearNeeding(ctx.db)).filter((n) => n.cert_id === id);
				const admin = ctx.staffRole === 'admin';
				const blocks: Block[] = [
					{ type: 'links', style: 'plain', items: [{ label: 'All certifications', href: `/p/${ID}` }] },
					{
						type: 'facts',
						items: [
							{ label: 'Valid for', value: validFor(c.months) },
							{ label: 'Held now by', value: best.filter((g) => grantCounts(g, today)).length },
							{ label: 'Gear that needs it', value: needs.length }
						]
					},
					{
						type: 'table', caption: 'Who holds it', columns: [cap(ctx.terms.borrower, 'Borrower'), 'Granted', 'Expires'], empty: 'Nobody yet.',
						rows: best.map((g) =>
							({ cells: [
								{ text: g.person, href: personHref(ctx, g.borrower_id) }, showDay(g.granted_on, ctx.zone),
								g.expires_on === null ? 'No expiry' : g.expires_on < today ? { text: `Expired ${showDay(g.expires_on, ctx.zone)}`, tone: 'danger' as const } : showDay(g.expires_on, ctx.zone)
							] }))
					},
					{
						type: 'table', caption: 'Gear that needs it', columns: ['Gear', 'Kind'], tags: [1], empty: 'Nothing needs it yet.',
						rows: needs.map((n) =>
							({ cells: [{ text: n.name, href: n.entity === 'model' ? `/models/${n.entity_id}` : `/kits/models/${n.entity_id}` }, n.entity === 'model' ? 'Model' : 'Kit model (and every kit of it)'] }))
					}
				];
				if (admin) {
					blocks.push(
						{ type: 'text', muted: true, text: 'Tick it on a model’s or kit model’s page, or on many at once from their lists. A kit model also needs whatever its parts need.' },
						{ type: 'links', style: 'plain', items: [{ label: 'Models', href: '/models' }, { label: 'Kit models', href: '/kits/models' }] }
					);
					blocks.push({ type: 'fold', id: 'edit', title: 'Change the name or how long it lasts', blocks: [{ type: 'form', action: 'edit', submit: 'Save', fields: [
						{ name: 'id', label: 'Certification', type: 'hidden', value: id },
						{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, value: c.name },
						{
							name: 'months', label: 'Valid for (months)', type: 'number', min: 1, max: MAX_MONTHS, value: c.months ?? '',
							hint: 'Leave it empty if it never expires. Grants already made keep the expiry they were given.'
						}
					] }] });
				}
				return { title: c.name, blocks };
			},
			actions: {
				async edit(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const name = str(ctx.form, 'name', 80);
					const values = kept(ctx.form, ['name', 'months']);
					if (!name) return refuse('Type a name.', 'name', values);
					const months = readMonths(ctx.form);
					if (!months.ok) return refuse(`Type a whole number of months from 1 to ${MAX_MONTHS}, or leave it empty.`, 'months', values);
					if (await ctx.db.get(`SELECT 1 AS x FROM ${C} WHERE lower(name) = lower(?) AND id <> ?`, name, id)) return refuse('There is already a certification with that name.', 'name', values);
					const r = await ctx.db.run(`UPDATE ${C} SET name = ?, months = ? WHERE id = ?`, name, months.months, id);
					if (!r.changes) return refuse('That certification isn’t here any more.');
					await ctx.core.audit('certification_saved', 'plugin', id, { months: months.months ?? 0 });
					return { ok: true, message: 'Saved.' };
				}
			}
		},
		borrower: {
			async load(ctx) {
				const who = intOf(ctx.url.searchParams, 'borrower');
				const person = who ? await ctx.db.get<{ id: number; name: string }>(`SELECT id, name FROM borrowers WHERE id = ?`, who) : undefined;
				if (seesPeople(ctx)) return { redirect: person ? partHref(person.id) : '/borrowers' };
				const all: Block = { type: 'links', style: 'plain', items: [{ label: 'All certifications', href: `/p/${ID}` }] };
				if (!person) return { title: `A ${lw(ctx.terms.borrower, 'borrower')}’s certifications`, blocks: [
					{ type: 'form', method: 'get', action: '', id: 'find', title: `Choose a ${lw(ctx.terms.borrower, 'borrower')}`, submit: 'Open', fields: [await borrowerField(ctx.core, ctx.terms)] },
					all
				] };
				return { title: `${person.name}: certifications`, blocks: [all, ...(await personBlocks(ctx, person, intOf(ctx.url.searchParams, 'cert')))] };
			},
			actions: {
				async grant(ctx) {
					const who = intOf(ctx.form, 'borrower') ?? 0;
					const certId = intOf(ctx.form, 'cert') ?? 0;
					const on = str(ctx.form, 'on', 10);
					const note = str(ctx.form, 'note', 1000);
					const values = kept(ctx.form, ['cert', 'on', 'note']);
					if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, who))) return refuse(`That ${lw(ctx.terms.borrower, 'borrower')} isn’t in the list any more.`);
					const c = await ctx.db.get<Cert>(`SELECT id, name, months FROM ${C} WHERE id = ?`, certId);
					if (!c) return refuse('Choose a certification.', 'cert', values);
					const today = toDay(ctx.now, ctx.zone);
					if (!parseDay(on, ctx.zone)) return refuse('Choose the day it was granted.', 'on', values);
					if (on > today) return refuse('That day hasn’t come yet. Choose today or a day before.', 'on', values);
					const expires = c.months ? addMonths(on, c.months) : null;
					if (expires !== null && expires < today) return refuse(`Granted on that day, it would already have expired on ${showDay(expires, ctx.zone)}. Choose a later day.`, 'on', values);
					const r = await ctx.db.run(
						`INSERT INTO ${G} (cert_id, borrower_id, granted_on, expires_on, granted_by, note, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
						c.id, who, on, expires, ctx.staffId, note, ctx.now.toISOString()
					);
					await ctx.core.audit('certification_granted', 'borrower', who, { cert: c.id, grant: Number(r.lastInsertRowid) });
					return { ok: true, message: `Granted ${c.name}${expires ? `, until ${showDay(expires, ctx.zone)}` : ', with no expiry'}.` };
				},
				async revoke(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const who = intOf(ctx.form, 'borrower') ?? 0;
					const g = await ctx.db.get<{ cert_id: number }>(`SELECT cert_id FROM ${G} WHERE id = ? AND borrower_id = ?`, id, who);
					if (!g) return refuse('That grant isn’t here.');
					// Every grant of it they still have is revoked: after Revoke they don't hold it, whatever was granted twice.
					const r = await ctx.db.run(`UPDATE ${G} SET revoked_at = ?, revoked_by = ? WHERE borrower_id = ? AND cert_id = ? AND revoked_at IS NULL`, ctx.now.toISOString(), ctx.staffId, who, g.cert_id);
					if (r.changes) await ctx.core.audit('certification_revoked', 'borrower', who, { cert: g.cert_id });
					return { ok: r.changes > 0, message: r.changes ? 'Revoked. It stays on record, marked revoked.' : 'It was already revoked.' };
				}
			}
		}
	}
}, pageApi);

/** What gear's and people's own pages show: what a person holds, and what a kit model needs because of its parts. */
async function partOf(ctx: HookContext, e: PartOf): Promise<RecordPart | null> {
	if (e.kind === 'kit_model') {
		const via = (await needsOf(ctx.db, { kitModelId: e.id })).filter((c) => c.via !== null);
		return via.length ? { title: 'Certifications its parts need', blocks: [{ type: 'facts', items: via.map((c) => ({ label: c.name, value: c.via! })) }] } : null;
	}
	const person = e.kind === 'borrower' ? await ctx.db.get<{ id: number; name: string }>(`SELECT id, name FROM borrowers WHERE id = ?`, e.id) : undefined;
	if (!person || !(await ctx.db.get(`SELECT 1 AS x FROM ${C} LIMIT 1`))) return null;
	return { title: 'Certifications', page: 'borrower', link: { label: 'All certifications', href: `/p/${ID}` }, blocks: await personBlocks(ctx, person, null) };
}

/** What this person holds, to renew and revoke; what they held before; and the form to grant one. */
async function personBlocks(ctx: Pick<HookContext, 'db' | 'now' | 'zone'>, person: { id: number; name: string }, chosen: number | null): Promise<Block[]> {
	const today = toDay(ctx.now, ctx.zone);
	const grants = await ctx.db.all<Grant & { cert: string; months: number | null; by: string | null; revoked_by_name: string | null }>(
		`SELECT g.id, g.cert_id, g.borrower_id, g.granted_on, g.expires_on, g.granted_by, g.note, g.revoked_at, c.name AS cert, c.months, s.name AS by, r.name AS revoked_by_name
		 FROM ${G} g JOIN ${C} c ON c.id = g.cert_id LEFT JOIN staff s ON s.id = g.granted_by LEFT JOIN staff r ON r.id = g.revoked_by
		 WHERE g.borrower_id = ? ORDER BY g.granted_on DESC, g.id DESC`,
		person.id
	);
	const best = new Set((await bestGrants(ctx.db, 'AND g.borrower_id = ?', person.id)).map((g) => g.id));
	const status = (g: (typeof grants)[number]) => {
		if (g.revoked_at) return { text: `Revoked ${day(g.revoked_at, ctx.zone)}${g.revoked_by_name ? ` by ${g.revoked_by_name}` : ''}`, tone: 'danger' as const };
		if (g.expires_on !== null && g.expires_on < today) return { text: `Expired ${showDay(g.expires_on, ctx.zone)}`, tone: 'warn' as const };
		return { text: g.expires_on ? `Until ${showDay(g.expires_on, ctx.zone)}` : 'No expiry', tone: 'ok' as const };
	};
	const cells = (g: (typeof grants)[number]): Cell[] => [{ text: g.cert, href: `/p/${ID}/cert?id=${g.cert_id}` }, `${showDay(g.granted_on, ctx.zone)}${g.by ? ` by ${g.by}` : ''}`, status(g), g.note];
	const now = grants.filter((g) => best.has(g.id)).sort((a, b) => a.cert.localeCompare(b.cert)), before = grants.filter((g) => !best.has(g.id));
	const columns = ['Certification', 'Granted', 'Status', 'Note'];
	const blocks: Block[] = [{
		type: 'table', caption: 'Certifications', columns, empty: 'None. Gear that needs one can’t go out to them.',
		rows: now.map((g): { cells: Cell[]; actions: RowAction[] } => ({
			cells: cells(g),
			actions: [
				...(g.expires_on !== null && g.months ? [{ label: 'Renew', name: `Renew ${g.cert} from today`, action: 'grant', values: { borrower: person.id, cert: g.cert_id, on: today } }] : []),
				{
					label: 'Revoke', name: `Revoke ${g.cert}`, action: 'revoke', values: { id: g.id, borrower: person.id },
					confirm: `Revoke ${g.cert} for ${person.name}? It stays on record, marked revoked.`, tone: 'danger' as const
				}
			]
		}))
	}];
	if (before.length) blocks.push({ type: 'fold', id: 'before', title: 'Renewed or revoked', blocks: [{ type: 'table', caption: 'Renewed or revoked', columns, rows: before.map((g) => ({ cells: cells(g) })) }] });
	const options = await certOptions(ctx.db);
	if (!options.length) return [...blocks, { type: 'text', text: 'There are no certifications to grant yet. An administrator adds them.' }];
	// The one their bookings wait for is chosen already.
	const open = await ctx.db.all<{ id: number }>(`SELECT id FROM bookings WHERE borrower_id = ? AND status IN ('reserved', 'out') ORDER BY pickup_at, id LIMIT 20`, person.id);
	const wants = (await Promise.all(open.map((b) => bookingWants(ctx.db, b.id)))).flat();
	const value = chosen ?? (await missingFor(ctx.db, person.id, wants, today))[0]?.cert.id;
	blocks.push({ type: 'fold', id: 'give', title: 'Grant a certification', open: !!value, blocks: [{ type: 'form', id: 'grant', action: 'grant', submit: 'Grant it', fields: [
		{ name: 'borrower', label: '', type: 'hidden', value: person.id },
		{ name: 'cert', label: 'Certification', type: 'select', required: true, options, value },
		{ name: 'on', label: 'Granted on', type: 'date', required: true, value: today, hint: 'The day they passed. It expires that many months later, if the certification expires.' },
		{ name: 'note', label: 'Note', type: 'textarea', max: 1000, hint: 'Who trained them, or the score. Shown to staff here.' }
	] }] });
	return blocks;
}

function addDays(d: string, n: number): string {
	const t = new Date(`${d}T12:00:00Z`);
	t.setUTCDate(t.getUTCDate() + n);
	return t.toISOString().slice(0, 10);
}

/** Every need with its gear's name, the records that still exist only. */
async function gearNeeding(db: PluginDb) {
	return await db.all<{ cert_id: number; entity: 'model' | 'kit_model'; entity_id: number; name: string }>(
		`SELECT n.cert_id, n.entity, n.entity_id, m.name FROM ${N} n JOIN models m ON n.entity = 'model' AND m.id = n.entity_id AND m.created_at = n.made
		 UNION ALL
		 SELECT n.cert_id, n.entity, n.entity_id, k.name FROM ${N} n JOIN kit_models k ON n.entity = 'kit_model' AND k.id = n.entity_id AND k.created_at = n.made
		 ORDER BY name`
	);
}

