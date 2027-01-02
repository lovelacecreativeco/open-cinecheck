// Insurance certificates: a borrower (or, with the CRM, their company) carries certificates of insurance: insurer,
// policy number, coverage, expiry and the file. A borrower's are on their own page. While the setting is on, checkout is refused for someone with no valid
// certificate, or one whose coverage is below what's on the booking (the gear's Value, a core field: core.itemValues). Holders are emailed before a certificate expires, once per certificate. Audited with ids.
import type { Block, FieldBlock, HookContext, PageContext, PartOf, Plugin, PluginDb, RecordPart } from '../../lib/plugin-api.ts';
import { borrowerField, cap, day, intOf, kept, keptBy, lw, parseDay, toDay } from '../kit.ts';
import { dealtWith } from '../../lib/auto-emails.ts';
import { wrongKind } from '../../lib/images.ts';
import { formatMoney, parseMoney } from '../../lib/money.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';

export const ID = 'insurance';
const C = 'p_insurance_certs';
/** A person's own page, at their certificates. */
const partHref = (borrowerId: number) => `/borrowers/${borrowerId}#part-${ID}-h` as const;
const seesPeople = (ctx: PageContext) => ctx.can?.('borrowers') ?? true;
const MAX_FILE = 5 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/** Cents in the program's currency (it printed "$" in a EUR program). */
const money = (c: number, currency = 'USD') => formatMoney(c, currency);
/** Typed coverage ("250,000", "250 000", "€85,00") as cents through the shared parser; null when it isn't an amount. */
export const readMoney = (t: string): number | null => parseMoney(t);
/** The program's currency: Pricing's, else USD. */
async function currencyOf(ctx: Pick<HookContext, 'core'>): Promise<string> {
	const r = await ctx.core.use<{ currency: string }>('pricing', 'rates', {}).catch(() => null);
	return r?.currency ?? 'USD';
}

interface Cert { id: number; holder: 'borrower' | 'company'; holder_id: number; insurer: string; policy: string; coverage_cents: number; expires_on: string; file_name: string }

const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 500) : []);
const holders = (args: unknown) => {
	const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
	return { borrowerIds: ids(a.borrowerIds), companyIds: ids(a.companyIds) };
};
/** `?, ?, ?` for a list, or a value no row has when it is empty (so the SQL stays valid). */
const inList = (xs: number[]) => (xs.length ? xs.map(() => '?').join(', ') : '-1');

type Core = HookContext['core'];
/** The company a borrower belongs to, asked of the CRM (its `companyScope` service). Null when the CRM isn't installed
 *  or doesn't link them: never a read of the CRM's tables, so an uninstalled CRM decides nothing and a missing table
 *  can't fail (and on Postgres abort) the checkout's transaction. */
async function companyOf(core: Core, borrowerId: number): Promise<{ id: number; name: string } | null> {
	const r = await core.use<{ company: { id: number; name: string } | null }>('crm', 'companyScope', { borrowerId });
	const co = r?.company;
	return co && Number.isInteger(Number(co.id)) ? { id: Number(co.id), name: String(co.name) } : null;
}
/** The CRM's companies (ids and names), or none when it isn't installed. */
const crmCompanies = async (core: Core) => (await core.use<Array<{ id: number; name: string }>>('crm', 'companies', {})) ?? [];
/** One CRM company's name and email, or null (no such company, or no CRM). */
const crmCompany = (core: Core, id: number) => core.use<{ id: number; name: string; email: string | null }>('crm', 'company', { id });

/** Pure: is a certificate good for this checkout today? Returns why not, in words, or null. `minimum`: the most
 *  coverage any gear on the booking needs (its model's Coverage needed field), whatever the gear is worth. */
export function certProblem(
	cert: Pick<Cert, 'expires_on' | 'coverage_cents'> | null, today: string, needCents: number | null, currency = 'USD',
	minimum: { cents: number; name: string } | null = null
): string | null {
	if (!cert) return 'has no certificate of insurance on file';
	if (cert.expires_on < today) return `’s certificate of insurance expired on ${cert.expires_on}`;
	if (minimum && cert.coverage_cents < minimum.cents) return `’s insurance covers ${money(cert.coverage_cents, currency)}, less than the ${money(minimum.cents, currency)} that ${minimum.name} needs`;
	if (needCents !== null && cert.coverage_cents < needCents) return `’s insurance covers ${money(cert.coverage_cents, currency)}, less than the ${money(needCents, currency)} of gear on this booking`;
	return null;
}

/** The best certificate for a borrower now: theirs or their company's, unexpired, the most coverage. */
export async function bestCert(db: PluginDb, core: Core, borrowerId: number, today: string): Promise<(Cert & { company: string | null }) | null> {
	const co = await companyOf(core, borrowerId);
	const rows = await db.all<Cert>(
		`SELECT id, holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name FROM ${C} WHERE removed_at IS NULL AND ((holder = 'borrower' AND holder_id = ?) OR (holder = 'company' AND holder_id = ?)) ORDER BY (expires_on >= ?) DESC, coverage_cents DESC, expires_on DESC`,
		borrowerId, co?.id ?? -1, today
	);
	return rows[0] ? { ...rows[0], company: rows[0].holder === 'company' ? (co?.name ?? null) : null } : null;
}

/** The most coverage any model or kit model on the booking needs (the Coverage needed field), with its name. */
async function minimumFor(ctx: HookContext, itemIds: number[], modelIds: number[]): Promise<{ cents: number; name: string } | null> {
	const items = itemIds.filter((x) => Number.isInteger(x) && x > 0).slice(0, 2000);
	const models = modelIds.filter((x) => Number.isInteger(x) && x > 0).slice(0, 2000);
	const q = (n: number) => (n ? Array(n).fill('?').join(', ') : 'NULL');
	const row = await ctx.db.get<{ cents: number; name: string }>(
		`SELECT CAST(f.value AS INTEGER) AS cents, m.name FROM record_fields f JOIN models m ON m.id = f.entity_id AND m.created_at = f.made
		   WHERE f.plugin = '${ID}' AND f.field = 'min_coverage' AND f.entity = 'model' AND (m.id IN (SELECT model_id FROM items WHERE id IN (${q(items.length)})) OR m.id IN (${q(models.length)}))
		 UNION ALL
		 SELECT CAST(f.value AS INTEGER), km.name FROM record_fields f JOIN kit_models km ON km.id = f.entity_id AND km.created_at = f.made
		   WHERE f.plugin = '${ID}' AND f.field = 'min_coverage' AND f.entity = 'kit_model' AND km.id IN (SELECT k.kit_model_id FROM kits k JOIN items i ON i.kit_id = k.id WHERE i.id IN (${q(items.length)}))
		 ORDER BY 1 DESC LIMIT 1`,
		...items, ...models, ...items
	);
	return row && Number(row.cents) > 0 ? { cents: Number(row.cents), name: row.name } : null;
}

async function needFor(
	ctx: HookContext, bookingId: number, itemId: number, counted?: { modelId: number; qty: number }
): Promise<{ value: number | null; minimum: { cents: number; name: string } | null }> {
	const ids = (await ctx.db.all<{ item_id: number }>(`SELECT item_id FROM assignments WHERE booking_id = ? AND in_at IS NULL`, bookingId)).map((r) => r.item_id);
	const countedOut = (await ctx.db.all<{ model_id: number }>(`SELECT DISTINCT model_id FROM bulk_moves WHERE booking_id = ?`, bookingId)).map((r) => r.model_id);
	const minimum = await minimumFor(ctx, itemId ? [...ids, itemId] : ids, counted ? [...countedOut, counted.modelId] : countedOut);
	return { value: await valueFor(ctx, bookingId, ids, itemId, counted), minimum };
}

async function valueFor(ctx: HookContext, bookingId: number, ids: number[], itemId: number, counted?: { modelId: number; qty: number }): Promise<number | null> {
	const v = await ctx.core.itemValues(itemId ? [...ids, itemId] : ids);
	if (!v.known) return null;
	// Counted stock (opencinecheck.com/docs/catalog/counted-stock): the pieces out on the booking, and the ones going out now, at a piece's value.
	const pieces = await ctx.db.all<{ model_id: number; n: number }>(
		`SELECT model_id, sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) AS n FROM bulk_moves WHERE booking_id = ? GROUP BY model_id`,
		bookingId
	);
	const per = new Map(pieces.map((p) => [p.model_id, Number(p.n)]));
	if (counted) per.set(counted.modelId, (per.get(counted.modelId) ?? 0) + counted.qty);
	const each = per.size ? (await ctx.core.modelValues([...per.keys()])).values : {};
	let pieceTotal = 0;
	for (const [m, n] of per) if (n > 0) pieceTotal += (each[m] ?? 0) * n;
	return Object.values(v.values).reduce((a, b) => a + b, 0) + pieceTotal;
}

/** Email holders whose certificate expires within the setting's days, once per certificate. */
export async function remindExpiring(ctx: Pick<HookContext, 'db' | 'core' | 'settings' | 'now' | 'zone'>): Promise<number> {
	const days = Number(ctx.settings.remind_days ?? 30);
	if (!(days > 0)) return 0;
	const today = toDay(ctx.now, ctx.zone);
	const until = toDay(new Date(ctx.now.getTime() + days * 86400_000), ctx.zone);
	let sent = 0;
	for (const c of await ctx.db.all<Cert>(
		`SELECT id, holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name FROM ${C} WHERE removed_at IS NULL AND reminded_at IS NULL AND expires_on >= ? AND expires_on <= ?`,
		today, until
	)) {
		const holder = c.holder === 'borrower' ? await ctx.db.get<{ email: string }>(`SELECT email FROM borrowers WHERE id = ?`, c.holder_id) : await crmCompany(ctx.core, c.holder_id);
		const to = holder?.email ?? '';
		const r = await ctx.core.autoEmail(`${ID}.expiring`, {
			to, once: String(c.id), kind: 'insurance_expiring', about: { entity: 'certificate', id: c.id }, data: { expires_on: c.expires_on },
			values: { insurer: c.insurer, policy: c.policy, expires: day(c.expires_on + 'T12:00:00Z', ctx.zone) }
		});
		if (dealtWith(r)) await ctx.db.run(`UPDATE ${C} SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL`, ctx.now.toISOString(), c.id);
		if (r.did === 'queued' || r.did === 'taken') sent++;
	}
	return sent;
}

/** What a file's first bytes say it is (never what the browser claims): PDF, JPEG or PNG, else null. */
export function sniffCertType(b: Uint8Array): string | null {
	if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	return null;
}

export type CertIn = { insurer: string; policy: string; coverage_cents: number; expires_on: string; file: { name: string; type: string; b64: string } | null };
/** A certificate someone else's page takes (the Storefront's checkout), checked as the staff form checks one. Errors
 *  are keyed `insurer`, `policy`, `coverage`, `expires`, `file`, in words a customer understands. */
export function readCertInput(args: unknown, today: string, zone: string, fileRequired = true): { ok: true; cert: CertIn } | { ok: false; errors: Record<string, string> } {
	const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
	const t = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
	const errors: Record<string, string> = {};
	const insurer = t(a.insurer, 120), policy = t(a.policy, 60);
	if (!insurer) errors.insurer = 'Enter the name of your insurance company.';
	if (!policy) errors.policy = 'Enter the policy number from your certificate.';
	const coverage = readMoney(t(a.coverage, 30));
	if (coverage === null) errors.coverage = 'Enter the equipment coverage as an amount, like 250,000.00.';
	const expires = t(a.expires, 10);
	if (!parseDay(expires, zone)) errors.expires = 'Choose the day your certificate expires.';
	else if (expires < today) errors.expires = 'That day has passed, so this certificate has expired. Upload a current one, or choose the damage waiver instead.';
	const f = (a.file && typeof a.file === 'object' ? a.file : null) as { name?: unknown; bytes?: unknown } | null;
	let file: CertIn['file'] = null;
	if (f && f.bytes instanceof Uint8Array && f.bytes.length) {
		const type = sniffCertType(f.bytes);
		if (f.bytes.length > MAX_FILE) errors.file = 'That file is over 5 MB. Upload a smaller copy, or a photo of it.';
		else if (!type) errors.file = wrongKind(f.bytes, 'Upload the certificate as a PDF, JPEG or PNG.');
		else file = { name: t(f.name, 200).replace(/[^\w.\- ]/g, '').slice(0, 100) || 'certificate', type, b64: Buffer.from(f.bytes).toString('base64') };
	} else if (fileRequired) errors.file = 'Upload your certificate of insurance (a PDF, JPEG or PNG).';
	return Object.keys(errors).length ? { ok: false, errors } : { ok: true, cert: { insurer, policy, coverage_cents: coverage!, expires_on: expires, file } };
}

const mig = (d: 'sqlite' | 'postgres') => `CREATE TABLE ${C} (
	${d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY'},
	holder TEXT NOT NULL CHECK (holder IN ('borrower', 'company')),
	holder_id INTEGER NOT NULL,
	insurer TEXT NOT NULL,
	policy TEXT NOT NULL,
	coverage_cents INTEGER NOT NULL CHECK (coverage_cents >= 0),
	expires_on TEXT NOT NULL,
	file_name TEXT NOT NULL DEFAULT '',
	file_type TEXT NOT NULL DEFAULT '',
	file_b64 TEXT NOT NULL DEFAULT '',
	added_at TEXT NOT NULL,
	added_by INTEGER,
	reminded_at TEXT,
	removed_at TEXT
);
CREATE INDEX ${C}_holder ON ${C}(holder, holder_id);`;

export const insurance: Plugin = withPageApi({
	id: ID,
	name: 'Insurance certificates',
	description: 'Keep certificates of insurance for borrowers (and companies, with the CRM). Optionally refuse checkout without a valid one, or with too little coverage for the gear going out.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'crm', line: 'one certificate covers everyone at a company' },
		{ id: 'pricing', line: 'a valid certificate on file drops the damage waiver' },
		{ id: 'portal', line: 'borrowers upload and see their certificates' }
	],
	icon: 'receipt',
	adds: [
		'Certificates on each person’s page: insurer, policy, coverage, expiry and the file',
		'Checkout refused without a valid certificate, or with coverage below the gear’s value (setting)',
		'A Coverage needed field on models and kit models: a floor whatever the gear is worth', 'An email before a certificate expires'
	],
	events: [
		{ type: 'cert_added', label: 'An insurance certificate is added (Insurance certificates plugin)', actions: ['insurance_cert_added'], about: 'borrower' },
		{ type: 'cert_removed', label: 'An insurance certificate is removed (Insurance certificates plugin)', actions: ['insurance_cert_removed'] }
	],
	migrations: [{ name: '001_certs', sql: mig('sqlite'), postgres: mig('postgres') }],
	autoEmails: [{
		key: 'expiring', label: 'Insurance expires soon', when: 'A certificate of insurance is about to expire', to: 'The person or company it covers', subject: 'Your certificate of insurance expires soon',
		body: 'The certificate of insurance we hold for you ({{insurer}}, policy {{policy}}) expires on {{expires}}.\n\nSend us the renewed certificate before then so checkouts aren’t held up.',
		placeholders: [{ key: 'insurer', label: 'the insurer' }, { key: 'policy', label: 'the policy number' }, { key: 'expires', label: 'the day it expires' }]
	}],
	// On the model's page, its list's bulk bar and the Models sheet (opencinecheck.com/docs/developers/core-and-plugins: plugin data on the records).
	fields: [{
		key: 'min_coverage', on: ['model', 'kit_model'], label: 'Coverage needed', type: 'money',
		hint: 'With checkout refused without a certificate: one goes out only to someone insured for at least this, whatever it is worth.',
		admin: true
	}],
	settings: [
		{
			key: 'require', label: 'Refuse checkout without a valid certificate', type: 'boolean', default: false,
			hint: 'Coverage is compared with the gear’s value (each model’s Value, or an item’s own).'
		},
		{ key: 'remind_days', label: 'Email the holder this many days before a certificate expires (0: never)', type: 'number', default: 30, min: 0, max: 180 }
	],
	menu: [{ label: 'Insurance', href: `/p/${ID}`, group: 'people', icon: 'receipt' }],
	// For other plugins, through ctx.core.use('insurance', …): the Storefront's checkout takes a customer's own certificate.
	provides: {
		/** Whether a borrower (or their company, with the CRM) has a certificate on file that hasn't expired: true or
		 *  false (Pricing leaves its damage waiver off a new invoice for someone who has one). */
		validCertificate: async (ctx, args) => {
			const id = Number((args as { borrowerId?: unknown })?.borrowerId);
			if (!Number.isInteger(id) || id < 1) return false;
			const today = toDay(ctx.now, ctx.zone);
			return certProblem(await bestCert(ctx.db, ctx.core, id, today), today, null) === null;
		},
		/** Check a certificate without keeping it: { ok } or { ok: false, errors }. */
		checkCertificate: (ctx, args) => {
			const r = readCertInput(args, toDay(ctx.now, ctx.zone), ctx.zone);
			return r.ok ? { ok: true } : r;
		},
		/** Keep a borrower's certificate: { ok, id } or { ok: false, errors }. Audited with ids only. */
		addCertificate: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
			const holderId = Number(a.borrowerId);
			const r = readCertInput(args, toDay(ctx.now, ctx.zone), ctx.zone);
			if (!r.ok) return r;
			if (!Number.isInteger(holderId)
				|| holderId < 1
				|| !(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, holderId))) return { ok: false, errors: { file: 'That person isn’t on file.' } };
			const c = r.cert;
			const row = await ctx.db.run(
				`INSERT INTO ${C} (holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name, file_type, file_b64, added_at, added_by) VALUES ('borrower', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				holderId, c.insurer, c.policy, c.coverage_cents, c.expires_on, c.file?.name ?? '', c.file?.type ?? '', c.file?.b64 ?? '',
				ctx.now.toISOString(), ctx.staffId
			);
			await ctx.core.audit('insurance_cert_added', 'borrower', holderId, { file: c.file ? 1 : 0, via: 'plugin' });
			return { ok: true, id: Number(row.lastInsertRowid) };
		},
		/** The certificates of these borrowers and companies (the customer portal's list): never the file's bytes. Only
		 *  ids the caller has already proved are the customer's own reach here. */
		certificatesOf: async (ctx, args) => {
			const { borrowerIds, companyIds } = holders(args);
			if (!borrowerIds.length && !companyIds.length) return [];
			const today = toDay(ctx.now, ctx.zone);
			const rows = await ctx.db.all<Cert & { added_at: string; has_file: number }>(
				`SELECT id, holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name, added_at, CASE WHEN file_b64 <> '' THEN 1 ELSE 0 END AS has_file FROM ${C}
				 WHERE removed_at IS NULL AND ((holder = 'borrower' AND holder_id IN (${inList(borrowerIds)})) OR (holder = 'company' AND holder_id IN (${inList(companyIds)})))
				 ORDER BY expires_on DESC, id DESC`,
				...borrowerIds, ...companyIds
			);
			return rows.map((r) =>
				({
					id: r.id, holder: r.holder, holderId: r.holder_id, insurer: r.insurer, policy: r.policy, coverageCents: r.coverage_cents,
					expiresOn: r.expires_on, expired: r.expires_on < today, hasFile: Number(r.has_file) === 1, addedAt: r.added_at
				}));
		},
		/** One certificate's file, only when it belongs to one of these borrowers or companies; null otherwise (the same
		 *  answer for one that isn't theirs and one that doesn't exist). */
		certificateFile: async (ctx, args) => {
			const { borrowerIds, companyIds } = holders(args);
			const id = Number((args as { id?: unknown })?.id);
			if (!Number.isInteger(id) || id < 1 || (!borrowerIds.length && !companyIds.length)) return null;
			const c = await ctx.db.get<{ file_name: string; file_type: string; file_b64: string }>(
				`SELECT file_name, file_type, file_b64 FROM ${C} WHERE id = ? AND removed_at IS NULL AND ((holder = 'borrower' AND holder_id IN (${inList(borrowerIds)})) OR (holder = 'company' AND holder_id IN (${inList(companyIds)})))`,
				id, ...borrowerIds, ...companyIds
			);
			if (!c?.file_b64) return null;
			return { filename: c.file_name || 'certificate', type: TYPES.includes(c.file_type) ? c.file_type : 'application/octet-stream', b64: c.file_b64 };
		}
	},
	files: {
		cert: {
			async make(ctx) {
				const c = await ctx.db.get<{ file_name: string; file_type: string; file_b64: string }>(`SELECT file_name, file_type, file_b64 FROM ${C} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!c?.file_b64) return { filename: 'no-file.txt', type: 'text/plain', body: 'No file was uploaded with this certificate.' };
				return { filename: c.file_name || 'certificate', type: TYPES.includes(c.file_type) ? c.file_type : 'application/octet-stream', body: Buffer.from(c.file_b64, 'base64') };
			}
		}
	},
	homeWidgets,
	hooks: {
		// A certificate that still covers somebody says they are expected; the file goes with their details.
		keepsPerson: (ctx, e) =>
			(e.before
				? keptBy(
					ctx.db, e.borrowerIds,
					(q) => `SELECT holder_id AS borrower_id FROM ${C} WHERE holder = 'borrower' AND holder_id IN (${q}) AND expires_on >= ?`,
					'a certificate that still covers them', ctx.now.toISOString().slice(0, 10)
				)
				: []),
		async forgetPerson(ctx, e) {
			await ctx.db.run(`DELETE FROM ${C} WHERE holder = 'borrower' AND holder_id = ?`, e.borrowerId);
		},
		async beforeCheckout(ctx, e) {
			if (ctx.settings.require !== true) return { ok: true };
			const b = await ctx.core.booking(e.bookingId);
			if (!b) return { ok: true };
			const cert = await bestCert(ctx.db, ctx.core, b.borrower_id, toDay(ctx.now, ctx.zone));
			const need = cert ? await needFor(ctx, e.bookingId, e.itemId, e.qty && !e.itemId ? { modelId: e.modelId, qty: e.qty } : undefined) : null;
			const why = certProblem(cert, toDay(ctx.now, ctx.zone), need?.value ?? null, await currencyOf(ctx), need?.minimum ?? null);
			if (!why) return { ok: true };
			const who = cert?.company ?? b.borrower;
			return { ok: false, reason: `${who}${why.startsWith('’') ? why : ` ${why}`}, so nothing can go out.`, action: { label: 'Insurance', href: `/p/${ID}?borrower=${b.borrower_id}` } };
		},
		async bookingSteps(ctx, e) {
			if (ctx.settings.require !== true) return [];
			const today = toDay(ctx.now, ctx.zone), c = await bestCert(ctx.db, ctx.core, e.borrowerId, today);
			if (c && c.expires_on >= today) return [{ done: true, label: `Your certificate of insurance counts until ${day(c.expires_on + 'T12:00:00Z', ctx.zone)}` }];
			return [{ done: false, label: c ? 'Your certificate of insurance has expired' : 'Send us a certificate of insurance', text: 'Gear can’t go out without a valid one.' }];
		},
		async borrowerNotices(ctx, e) {
			const today = toDay(ctx.now, ctx.zone);
			// A good one is in their page's own part (recordParts): only what is wrong is said at the top.
			const c = await bestCert(ctx.db, ctx.core, e.borrowerId, today);
			if (!c) return ctx.settings.require === true
				? [{ tone: 'warn', title: 'No certificate of insurance', text: 'Checkout is refused until one is added.', action: { label: 'Add one', href: partHref(e.borrowerId) } }]
				: [];
			if (c.expires_on >= today) return [];
			return [{
				tone: 'error', title: 'Certificate of insurance expired',
				text: `${c.company ? `Through ${c.company}. ` : ''}${c.insurer}, ${day(c.expires_on + 'T12:00:00Z', ctx.zone)}.`,
				action: { label: 'Add one', href: partHref(e.borrowerId) }
			}];
		},
		recordParts: (ctx, e) => partOf(ctx, e),
		async tick(ctx) {
			await remindExpiring(ctx);
		}
	},
	pages: {
		'': {
			async load(ctx) {
				const today = toDay(ctx.now, ctx.zone);
				const who = intOf(ctx.url.searchParams, 'borrower');
				const sees = seesPeople(ctx);
				if (who && sees) return { redirect: partHref(who) };
				const companies = await crmCompanies(ctx.core);
				const certs = await ctx.db.all<Cert & { name: string | null }>(
					`SELECT c.id, c.holder, c.holder_id, c.insurer, c.policy, c.coverage_cents, c.expires_on, c.file_name, br.name FROM ${C} c LEFT JOIN borrowers br ON c.holder = 'borrower' AND br.id = c.holder_id WHERE c.removed_at IS NULL ${who ? `AND c.holder = 'borrower' AND c.holder_id = ?` : ''} ORDER BY c.expires_on`,
					...(who ? [who] : [])
				);
				const coName = new Map(companies.map((c) => [c.id, c.name]));
				const values = await ctx.core.itemValues([]);
				const cur = await currencyOf(ctx);
				const blocks: Block[] = [];
				if (who) blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Everyone', href: `/p/${ID}` }] });
				blocks.push({
					type: 'table', caption: 'Certificates', columns: ['Holder', 'Insurer and policy', 'Coverage', 'Expires', 'File'], empty: 'No certificates yet.',
					rows: certs.map((c) => ({
						cells: [
							c.holder === 'company' ? `${coName.get(c.holder_id) ?? 'A company'} (company)` : { text: c.name ?? 'Removed borrower', ...(sees ? { href: partHref(c.holder_id) } : {}) },
							...certCells(c, cur, today, ctx.zone)
						],
						actions: [removeCert(c.id)]
					}))
				});
				if (sees) blocks.push(
					{ type: 'text', muted: true, text: `Add a ${lw(ctx.terms.borrower, 'borrower')}’s on their own page.` },
					{ type: 'links', style: 'plain', items: [{ label: cap(ctx.terms.borrowers, 'Borrowers'), href: '/borrowers' }] }
				);
				// Whoever can't open people's pages adds everybody's here; a company has no page with a part of its own.
				const holderOptions = [
					...(sees ? [] : (await borrowerField(ctx.core, ctx.terms)).options!.map((o) => ({ value: `b:${o.value}`, label: String(o.label) }))),
					...companies.map((c) => ({ value: `c:${c.id}`, label: sees ? c.name : `${c.name} (company)` }))
				];
				if (holderOptions.length) blocks.push({
					type: 'form', id: 'add', title: sees ? 'Add a company’s certificate' : 'Add a certificate', action: 'add', submit: 'Add the certificate', fields: [
						{
							name: 'holder', label: sees ? 'Company' : 'Whose', type: 'select', required: true, search: true, options: holderOptions,
							value: who ? `b:${who}` : undefined,
							hint: companies.length ? `${sees ? 'It' : 'A company’s certificate'} covers everyone linked to it in the CRM.` : undefined
						},
						...certFields()
					]
				});
				const on = ctx.settings.require === true;
				return {
					title: 'Insurance certificates',
					intro: on
						? `Checkout is refused without a valid certificate${values.known ? ', or with coverage below the gear going out' : ''}.${values.known ? '' : ' No plugin knows the gear’s value (install Pricing to compare coverage), so only expiry is checked.'}`
						: 'Kept on file. Turn on “Refuse checkout without a valid certificate” in this plugin’s settings to make them count at checkout.',
					blocks
				};
			},
			actions: {
				async add(ctx) {
					const errors: Record<string, string> = {};
					const [kind, idText] = String(ctx.form.get('holder') ?? '').split(':');
					const holderId = Number(idText);
					if (!['b', 'c'].includes(kind) || !Number.isInteger(holderId) || holderId < 1) errors.holder = 'Choose whose it is.';
					const insurer = String(ctx.form.get('insurer') ?? '').trim().slice(0, 120);
					const policy = String(ctx.form.get('policy') ?? '').trim().slice(0, 60);
					if (!insurer) errors.insurer = 'Type the insurer.';
					if (!policy) errors.policy = 'Type the policy number.';
					const coverage = readMoney(String(ctx.form.get('coverage') ?? ''));
					if (coverage === null) errors.coverage = 'Type an amount, like 250,000.00.';
					const expires = String(ctx.form.get('expires') ?? '');
					if (!parseDay(expires, ctx.zone)) errors.expires = 'Choose the day it expires.';
					else if (expires < toDay(ctx.now, ctx.zone)) errors.expires = 'That day has passed: this certificate has already expired.';
					const f = ctx.form.get('file');
					let file: { name: string; type: string; b64: string } | null = null;
					if (f && typeof f === 'object' && 'arrayBuffer' in f && (f as File).size > 0) {
						const up = f as File;
						if (up.size > MAX_FILE) errors.file = 'That file is over 5 MB.';
						else if (!TYPES.includes(up.type)) errors.file = 'Upload a PDF, JPEG or PNG.';
						else file = { name: up.name.replace(/[^\w.\- ]/g, '').slice(0, 100) || 'certificate', type: up.type, b64: Buffer.from(await up.arrayBuffer()).toString('base64') };
					}
					if (Object.keys(errors).length) return { ok: false, message: 'Check the certificate’s details.', errors, values: kept(ctx.form, ['holder', 'insurer', 'policy', 'coverage', 'expires']) };
					const holder = kind === 'c' ? 'company' : 'borrower';
					const exists = holder === 'borrower' ? await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, holderId) : await crmCompany(ctx.core, holderId);
					if (!exists) return { ok: false, message: 'That holder isn’t there any more.', errors: { holder: 'Choose again.' } };
					const r = await ctx.db.run(
						`INSERT INTO ${C} (holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name, file_type, file_b64, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						holder, holderId, insurer, policy, coverage!, expires, file?.name ?? '', file?.type ?? '', file?.b64 ?? '',
						ctx.now.toISOString(), ctx.staffId
					);
					await ctx.core.audit('insurance_cert_added', holder === 'borrower' ? 'borrower' : 'plugin', holder === 'borrower' ? holderId : Number(r.lastInsertRowid), { file: file ? 1 : 0 });
					return { ok: true, message: `Added. It counts until ${day(expires + 'T12:00:00Z', ctx.zone)}.` };
				},
				async remove(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const r = await ctx.db.run(`UPDATE ${C} SET removed_at = ?, file_b64 = '' WHERE id = ? AND removed_at IS NULL`, ctx.now.toISOString(), id);
					if (r.changes) await ctx.core.audit('insurance_cert_removed', 'plugin', id, {});
					return { ok: r.changes > 0, message: r.changes ? 'Removed.' : 'It was already removed.' };
				}
			}
		}
	}
}, pageApi);


const certCells = (c: Cert, currency: string, today: string, zone: string) => [
	`${c.insurer} • ${c.policy}`, money(c.coverage_cents, currency),
	c.expires_on < today ? { text: `Expired ${day(c.expires_on + 'T12:00:00Z', zone)}`, tone: 'danger' as const } : day(c.expires_on + 'T12:00:00Z', zone),
	c.file_name ? { text: `Open ${c.file_name}`, href: `/p/${ID}/files/cert?id=${c.id}` } : 'None'
];
const removeCert = (id: number) => ({ label: 'Remove', action: 'remove', values: { id }, confirm: 'Remove this certificate? It stops counting at once.' });
const certFields = (): FieldBlock[] => [
	{ name: 'insurer', label: 'Insurer', type: 'text', required: true },
	{ name: 'policy', label: 'Policy number', type: 'text', required: true },
	{ name: 'coverage', label: 'Coverage (equipment)', type: 'text', required: true, hint: 'Like 250,000.00.' },
	{ name: 'expires', label: 'Expires on', type: 'date', required: true },
	{ name: 'file', label: 'The certificate (PDF, JPEG or PNG)', type: 'file', accept: TYPES.join(','), hint: 'Up to 5 MB.' }
];

/** A person's certificates on their own page, their company's too (with the CRM), and the form to add one. */
async function partOf(ctx: HookContext, e: PartOf): Promise<RecordPart | null> {
	if (e.kind !== 'borrower') return null;
	const today = toDay(ctx.now, ctx.zone), co = await companyOf(ctx.core, e.id), cur = await currencyOf(ctx);
	const certs = await ctx.db.all<Cert>(
		`SELECT id, holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name FROM ${C} WHERE removed_at IS NULL AND ((holder = 'borrower' AND holder_id = ?) OR (holder = 'company' AND holder_id = ?)) ORDER BY expires_on DESC, id DESC`,
		e.id, co?.id ?? -1
	);
	return { title: 'Insurance', link: { label: 'Everyone’s', href: `/p/${ID}` }, blocks: [
		{
			type: 'table', caption: 'Insurance', columns: ['Insurer and policy', 'Coverage', 'Expires', 'File'], empty: 'No certificate on file.',
			rows: certs.map((c) => {
				const [first, ...rest] = certCells(c, cur, today, ctx.zone);
				// A company's covers everyone there: it is taken away on the page of everybody's.
				return c.holder === 'company' ? { cells: [{ text: String(first), note: `Through ${co?.name ?? 'their company'}` }, ...rest] } : { cells: [first, ...rest], actions: [removeCert(c.id)] };
			})
		},
		{ type: 'fold', id: 'add', title: 'Add a certificate', blocks: [{ type: 'form', action: 'add', submit: 'Add the certificate', fields: [{ name: 'holder', label: '', type: 'hidden', value: `b:${e.id}` }, ...certFields()] }] }
	] };
}
