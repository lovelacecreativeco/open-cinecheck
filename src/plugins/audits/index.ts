// Inventory audits: walk a model, a kit, a category, a place or everything, scan each label, and see what was found, what
// wasn't, what is out with somebody, and what turned up that doesn't belong. What an audit found is written down when it
// closes, so it never changes afterwards. Items whose labels are missing or worn go on the program's print
// list (tick them, or every item not scanned). An audit changes no item: it records. Only a
// second look that still doesn't find something offers to mark it lost.
import { shownCode } from '../../lib/item-code.ts';
import type { Block, BlockLink, FieldBlock, Plugin, PageContext, PluginDb } from '../../lib/plugin-api.ts';
import { csvCell, intOf, when } from '../kit.ts';
import { homeWidgets } from './home.ts';
import { counted, dueEmail, dueNow, P, dueBlocks, planActions, planBlocks, planSql, sayDue, type Chosen } from './regular.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';

export const ID = 'audits';
const A = 'p_audits_runs';
const S = 'p_audits_seen';
const Q = 'p_audits_queue';
const R = 'p_audits_results';
/** The permission to change gear, as on its own page. */
const CATALOG = 'catalog';

type Scope = 'model' | 'kit' | 'category' | 'all';
interface Run {
	id: number; scope: Scope; scope_id: number | null; scope_name: string; status: 'open' | 'closed'; created_at: string;
	closed_at: string | null; location_id: number | null; again_of: number | null; plan_id: number | null
}
interface Unit {
	id: number; code: string; model: string; kit: string | null; place: string | null; status: string; out_on: number | null;
	out_to: string | null
}

const UNIT = `SELECT i.id, i.code, m.name AS model, k.name AS kit, lo.name AS place, i.status, a.booking_id AS out_on, br.name AS out_to FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN locations lo ON lo.id = i.location_id
	LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings bk ON bk.id = a.booking_id LEFT JOIN borrowers br ON br.id = bk.borrower_id`;
/** What it is in a finished audit. */
type State = 'found' | 'missing' | 'away' | 'unexpected';

/** What the audit expects to find: every item in its scope that isn't retired. */
export async function expected(db: PluginDb, r: Pick<Run, 'scope' | 'scope_id'> & Partial<Pick<Run, 'location_id' | 'again_of'>>): Promise<Unit[]> {
	// A second look is for exactly what the first one didn't find.
	if (r.again_of) return db.all<Unit>(
		`${UNIT} JOIN ${R} x ON x.item_id = i.id AND x.audit_id = ? AND x.state = 'missing' WHERE i.status NOT IN ('retired', 'lost') ORDER BY lower(m.name), i.code`,
		r.again_of
	);
	const where = r.scope === 'model' ? 'AND i.model_id = ?' : r.scope === 'kit' ? 'AND i.kit_id = ?' : r.scope === 'category' ? 'AND m.category_id = ?' : '';
	return db.all<Unit>(
		`${UNIT} WHERE i.status NOT IN ('retired', 'lost') ${where} ${r.location_id ? 'AND i.location_id = ?' : ''} ORDER BY lower(m.name), i.code`,
		...(where ? [r.scope_id] : []), ...(r.location_id ? [r.location_id] : [])
	);
}

/** Found, missing (expected, not scanned), away (expected, and out with somebody) and unexpected (scanned, not in
 *  scope). While it is open: worked out from what was scanned. Closed: as it was written down then. */
export async function tally(db: PluginDb, r: Run) {
	if (r.status === 'closed') {
		const rows = await db.all<{
			item_id: number | null; code: string; model: string; kit: string | null; place: string | null; state: State; out_on: number | null;
			out_to: string | null
		}>(`SELECT item_id, code, model, kit, place, state, out_on, out_to FROM ${R} WHERE audit_id = ? ORDER BY lower(model), code`, r.id);
		const by = (s: State) => rows.filter((x) => x.state === s).map((x): Unit => ({ ...x, id: Number(x.item_id ?? 0), status: '' }));
		const [found, missing, away, unexpected] = [by('found'), by('missing'), by('away'), by('unexpected')];
		return { expected: [...found, ...missing, ...away], found, missing, away, unexpected };
	}
	const exp = await expected(db, r);
	const seen = await db.all<Unit & { scanned_at: string }>(
		`${UNIT.replace('SELECT i.id', 'SELECT i.id, s.scanned_at')} JOIN ${S} s ON s.item_id = i.id WHERE s.audit_id = ? ORDER BY s.scanned_at`,
		r.id
	);
	const seenIds = new Set(seen.map((x) => x.id));
	const expIds = new Set(exp.map((x) => x.id));
	return {
		expected: exp, found: exp.filter((x) => seenIds.has(x.id)), missing: exp.filter((x) => !seenIds.has(x.id) && !x.out_on),
		away: exp.filter((x) => !seenIds.has(x.id) && x.out_on), unexpected: seen.filter((x) => !expIds.has(x.id))
	};
}

/** One piece seen on this audit; seen before changes nothing. */
async function seen(db: PluginDb, audit: number, item: number, now: Date) {
	const pg = (await db.dialect()) === 'postgres';
	return db.run(
		pg ? `INSERT INTO ${S} (audit_id, item_id, scanned_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING` : `INSERT OR IGNORE INTO ${S} (audit_id, item_id, scanned_at) VALUES (?, ?, ?)`,
		audit, item, now.toISOString()
	);
}

/** The items whose labels are on the program's print list. */
const queued = async (ctx: Pick<PageContext, 'core'>) => new Set(((await ctx.core.labelQueue?.()) ?? []).filter((l) => l.kind === 'item').map((l) => l.id));

const mig = (d: 'sqlite' | 'postgres') => `CREATE TABLE ${A} (
	${d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY'},
	scope TEXT NOT NULL CHECK (scope IN ('model', 'kit', 'category', 'all')),
	scope_id INTEGER,
	scope_name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
	created_at TEXT NOT NULL,
	created_by INTEGER,
	closed_at TEXT
);
CREATE TABLE ${S} (
	audit_id INTEGER NOT NULL REFERENCES ${A}(id) ON DELETE CASCADE,
	item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	scanned_at TEXT NOT NULL,
	PRIMARY KEY (audit_id, item_id)
);
CREATE TABLE ${Q} (
	item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
	queued_at TEXT NOT NULL,
	queued_by INTEGER,
	printed_at TEXT
);`;

/** Finished audits keep their own list from here on; those closed before get theirs as things stand now. */
/** Before 0.31.0 the labels waiting were kept here; they join the program's one list. */
const oneList = `INSERT INTO label_queue (item_id, why, added_at) SELECT q.item_id, 'worn', min(q.queued_at) FROM ${Q} q JOIN items i ON i.id = q.item_id WHERE q.printed_at IS NULL AND NOT EXISTS (SELECT 1 FROM label_queue l WHERE l.item_id = q.item_id) GROUP BY q.item_id;
UPDATE ${Q} SET printed_at = queued_at WHERE printed_at IS NULL;`;
const results = `ALTER TABLE ${A} ADD COLUMN location_id INTEGER;
ALTER TABLE ${A} ADD COLUMN again_of INTEGER;
CREATE TABLE ${R} (
	audit_id INTEGER NOT NULL REFERENCES ${A}(id) ON DELETE CASCADE,
	item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
	code TEXT NOT NULL,
	model TEXT NOT NULL,
	kit TEXT,
	place TEXT,
	state TEXT NOT NULL CHECK (state IN ('found', 'missing', 'away', 'unexpected')),
	out_on INTEGER,
	out_to TEXT
);
CREATE INDEX p_audits_results_audit ON ${R}(audit_id);
INSERT INTO ${R} (audit_id, item_id, code, model, kit, state)
	SELECT r.id, i.id, i.code, m.name, k.name, CASE WHEN s.item_id IS NULL THEN 'missing' ELSE 'found' END
	FROM ${A} r JOIN items i ON i.status NOT IN ('retired', 'lost') JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN ${S} s ON s.audit_id = r.id AND s.item_id = i.id
	WHERE r.status = 'closed' AND (r.scope = 'all' OR (r.scope = 'model' AND i.model_id = r.scope_id) OR (r.scope = 'kit' AND i.kit_id = r.scope_id) OR (r.scope = 'category' AND m.category_id = r.scope_id));
INSERT INTO ${R} (audit_id, item_id, code, model, kit, state)
	SELECT r.id, i.id, i.code, m.name, k.name, 'unexpected' FROM ${A} r JOIN ${S} s ON s.audit_id = r.id JOIN items i ON i.id = s.item_id JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id
	WHERE r.status = 'closed' AND NOT EXISTS (SELECT 1 FROM ${R} x WHERE x.audit_id = r.id AND x.item_id = i.id);`;

/** 0.34.0: each line a number of its own, so a program can read them page by page; and what is counted regularly. */
const numbered = (d: 'sqlite' | 'postgres') => {
	const id = d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY', cols = 'audit_id, item_id, code, model, kit, place, state, out_on, out_to';
	return `CREATE TABLE p_audits_lines (
	${id},
	audit_id INTEGER NOT NULL REFERENCES ${A}(id) ON DELETE CASCADE,
	item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
	code TEXT NOT NULL,
	model TEXT NOT NULL,
	kit TEXT,
	place TEXT,
	state TEXT NOT NULL CHECK (state IN ('found', 'missing', 'away', 'unexpected')),
	out_on INTEGER,
	out_to TEXT
);
INSERT INTO p_audits_lines (${cols}) SELECT ${cols} FROM ${R} ORDER BY audit_id;
DROP TABLE ${R};
ALTER TABLE p_audits_lines RENAME TO ${R};
CREATE INDEX p_audits_results_lines ON ${R}(audit_id, state);
${planSql(id)}`;
};

/** Closes it and writes down what it found, once. */
async function finish(ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'zone'>, id: number): Promise<Awaited<ReturnType<typeof tally>> | null> {
	return await ctx.core.transaction(async () => {
		const r = await runOf(ctx.db, id);
		if (!r || r.status !== 'open') return null;
		const t = await tally(ctx.db, r);
		if (!(await ctx.db.run(`UPDATE ${A} SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'`, ctx.now.toISOString(), id)).changes) return null;
		for (const state of ['found', 'missing', 'away', 'unexpected'] as const)
			for (const u of t[state]) await ctx.db.run(
				`INSERT INTO ${R} (audit_id, item_id, code, model, kit, place, state, out_on, out_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, u.id,
				u.code, u.model, u.kit, u.place, state, u.out_on, u.out_to
			);
		await counted(ctx, r.plan_id);
		await ctx.core.audit('audit_closed', 'audit', id, { what: r.scope_name, found: t.found.length, missing: t.missing.length, away: t.away.length, unexpected: t.unexpected.length });
		return t;
	});
}

async function scopeChoices(ctx: PageContext): Promise<FieldBlock['options']> {
	const models = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM models ORDER BY lower(name)`);
	const kits = await ctx.db.all<{ id: number; name: string; code: string }>(`SELECT id, name, code FROM kits WHERE status NOT IN ('retired', 'lost') ORDER BY lower(name)`);
	const cats = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM categories ORDER BY lower(name)`);
	return [
		{ value: 'all:0', label: 'Everything' }, ...cats.map((c) => ({ value: `category:${c.id}`, label: `Category: ${c.name}` })),
		...models.map((m) => ({ value: `model:${m.id}`, label: `Model: ${m.name}` })),
		...kits.map((k) => ({ value: `kit:${k.id}`, label: `Kit: ${k.name} (${k.code})` }))
	];
}

/** What the form chose: what to count, where, and the two in words. */
async function choose(ctx: PageContext & { form: FormData }): Promise<Chosen> {
	const [scope, idText] = String(ctx.form.get('scope') ?? '').split(':');
	const id = Number(idText);
	if (!['model', 'kit', 'category', 'all'].includes(scope) || !Number.isInteger(id)) return { ok: false as const, message: 'Choose what to audit.', errors: { scope: 'Choose what to audit.' } };
	const name = scope === 'all'
		? 'Everything'
		: (await ctx.db.get<{ name: string }>(`SELECT name FROM ${scope === 'model' ? 'models' : scope === 'kit' ? 'kits' : 'categories'} WHERE id = ?`, id))?.name;
	if (!name) return { ok: false as const, message: 'That isn’t in the catalog any more.', errors: { scope: 'Choose again.' } };
	const loc = intOf(ctx.form, 'location');
	const place = loc ? await ctx.db.get<{ name: string }>(`SELECT name FROM locations WHERE id = ?`, loc) : null;
	if (loc && !place) return { ok: false as const, message: 'That location isn’t there any more.', errors: { location: 'Choose again.' } };
	const label = scope === 'all' ? (place ? place.name : name) : `${scope === 'model' ? 'Model' : scope === 'kit' ? 'Kit' : 'Category'}: ${name}${place ? `, ${place.name}` : ''}`;
	return { ok: true as const, scope, scopeId: scope === 'all' ? null : id, label, loc };
}
/** Opens an audit of that. Its number. */
async function begin(ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'staffId'>, c: { scope: string; scopeId: number | null; label: string; loc: number | null }, plan: number | null): Promise<number> {
	const r = await ctx.db.run(
		`INSERT INTO ${A} (scope, scope_id, scope_name, created_at, created_by, location_id, plan_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, c.scope,
		c.scopeId, c.label, ctx.now.toISOString(), ctx.staffId, c.loc, plan
	);
	await ctx.core.audit('audit_started', 'plugin', Number(r.lastInsertRowid), {});
	return Number(r.lastInsertRowid);
}

const regular = planActions(choose, begin);
/** What to count, and where. */
async function whatBoxes(ctx: PageContext): Promise<FieldBlock[]> {
	const places = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM locations ORDER BY lower(name)`);
	return [
		{ name: 'scope', label: 'What to audit', type: 'select', required: true, search: true, options: await scopeChoices(ctx) },
		...(places.length ? [{ name: 'location', label: 'Where', type: 'select' as const, options: [{ value: '', label: 'Everywhere' }, ...places.map((p) => ({ value: p.id, label: p.name }))] }] : [])
	];
}

const runOf = (db: PluginDb, id: number) => db.get<Run>(`SELECT * FROM ${A} WHERE id = ?`, id);
const unitCell = (u: Unit) => `${u.model} (${u.code})${u.kit ? ` • in ${u.kit}` : ''}`;
const placeCell = (u: Unit) => u.place ?? '—';
/** An item the program says is with somebody, seen on the shelf: it was never checked in. */
const notCheckedIn = (u: Unit) => (u.out_on ? ` It is still checked out on #${u.out_on}: check it in.` : '');

export const audits: Plugin = withPageApi({
	id: ID,
	name: 'Inventory audits',
	description: 'Scan every label in a model, kit, category, one place or the whole room, and see what’s there, what’s missing, what’s out and what turned up. Queue new labels for the missing or worn and print them together.',
	version: 3,
	category: 'Gear care',
	bestFor: ['everyone'],
	icon: 'scan',
	gearColumns: [A, P].map((table) => ({ table, column: 'scope_id', as: 'id' as const, kind: { column: 'scope', model: 'model' } })),
	adds: [
		'Audits by model, kit, category or everything, in one place or all', 'Found, missing, out and unexpected, as you scan',
		'A second look at what was missing, then mark it lost', 'Count something every week, month or year: on its day it is on Home',
		'A finished audit as a spreadsheet, unchanged from then on', 'Labels to print again go on the program’s print list'
	],
	events: [
		{ type: 'started', label: 'A stocktake is started (Inventory audits plugin)', actions: ['audit_started'] },
		{ type: 'closed', label: 'A stocktake is closed (Inventory audits plugin)', actions: ['audit_closed'] },
		{ type: 'due', label: 'A regular stocktake’s day has come (Inventory audits plugin)', actions: ['due_audits_due'] }
	],
	autoEmails: [dueEmail],
	migrations: [
		{ name: '001_audits', sql: mig('sqlite'), postgres: mig('postgres') }, { name: '002_results', sql: results, postgres: results },
		{ name: '003_one_list', sql: oneList, postgres: oneList },
		{ name: '004_regular', sql: numbered('sqlite'), postgres: numbered('postgres') }
	],
	worksWith: [{ id: 'tags', line: 'one walk with an RFID reader records a whole shelf in an open audit' }],
	menu: [{ label: 'Audits', href: `/p/${ID}`, group: 'care', icon: 'scan', sub: [{ label: 'Counted regularly', href: `/p/${ID}/regular` }] }],
	files: {
		'audit.csv': {
			async make(ctx) {
				const r = await runOf(ctx.db, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!r) return { filename: 'no-such-audit.txt', type: 'text/plain', body: 'That audit doesn’t exist.' };
				const t = await tally(ctx.db, r), say = { found: 'Found', missing: r.status === 'open' ? 'Not scanned yet' : 'Missing', away: 'Out', unexpected: 'Turned up' };
				const rows = (['missing', 'away', 'unexpected', 'found'] as const).flatMap((s) => t[s].map((u) => [say[s], u.model, u.code, u.kit ?? '', u.place ?? '', u.out_on ? `#${u.out_on}` : '']));
				return { filename: `audit-${r.id}.csv`, type: 'text/csv', body: [['Result', 'Item', 'Code', 'Kit', 'Location', 'Out on'], ...rows].map((x) => x.map(csvCell).join(',')).join('\r\n') + '\r\n' };
			}
		},
		'queue.pdf': {
			async make(ctx) {
				const ids = [...(await queued(ctx))];
				const r = await ctx.core.labelsPdf({ items: ids }, ctx.url.searchParams.get('format') ?? 'sheet30', { fit: true });
				if (!r.ok) return { filename: 'nothing-to-print.txt', type: 'text/plain', body: r.message };
				return { filename: 'reprint-queue.pdf', type: 'application/pdf', body: r.pdf };
			}
		}
	},
	provides: {
		/** Semesters' list at the end of a term: audits left open, or that nothing was counted since it began. */
		async endOfTerm(ctx, args) {
			const from = String((args as { from?: unknown } | null)?.from ?? '');
			const r = await ctx.db.get<{ open: number; done: number }>(
				`SELECT sum(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open, sum(CASE WHEN status = 'closed' AND closed_at >= ? THEN 1 ELSE 0 END) AS done FROM ${A}`,
				from
			);
			if (Number(r?.open ?? 0)) return [{ count: Number(r!.open), label: 'Audits still open', href: '/p/audits' }];
			return Number(r?.done ?? 0) ? [] : [{ count: 1, label: 'Nothing was counted this term: start an audit', href: '/p/audits' }];
		},
		/** The audits that are open, for a plugin that reads many labels or tags at once. */
		async openAudits(ctx) {
			const out = [];
			for (const r of await ctx.db.all<Run>(`SELECT * FROM ${A} WHERE status = 'open' ORDER BY id DESC LIMIT 25`)) {
				const t = await tally(ctx.db, r);
				out.push({ id: Number(r.id), name: r.scope_name, found: t.found.length, expected: t.expected.length, started: when(r.created_at, ctx.zone) });
			}
			return out;
		},
		/** What scanning these would add to an open audit: how many of its pieces are new, and which of these aren't in it. */
		async wouldFind(ctx, args) {
			const a = (args && typeof args === 'object' ? args : {}) as { audit?: unknown; items?: unknown };
			const r = await runOf(ctx.db, Number.isInteger(a.audit) ? (a.audit as number) : 0);
			if (!r) return null;
			const t = await tally(ctx.db, r), ids = new Set(Array.isArray(a.items) ? (a.items as number[]) : []), its = new Set(t.expected.map((x) => Number(x.id)));
			return {
				expected: t.expected.length, before: t.found.length, fresh: t.missing.filter((x) => ids.has(Number(x.id))).length,
				extra: [...ids].filter((x) => !its.has(x)).length, others: [...ids].filter((x) => !its.has(x))
			};
		},
		/** Many pieces at once, each as if its label had been scanned there. */
		async record(ctx, args) {
			const a = (args && typeof args === 'object' ? args : {}) as { audit?: unknown; items?: unknown };
			const r = await runOf(ctx.db, Number.isInteger(a.audit) ? (a.audit as number) : 0);
			if (!r || r.status !== 'open') return { ok: false, message: 'That audit is closed.' };
			const before = await tally(ctx.db, r);
			const real = new Set((await ctx.db.all<{ id: number }>('SELECT id FROM items')).map((i) => Number(i.id)));
			for (const id of Array.isArray(a.items) ? [...new Set(a.items)] : []) if (real.has(id as number)) await seen(ctx.db, r.id, id as number, ctx.now);
			const now = await tally(ctx.db, r);
			const found = now.found.length - before.found.length, more = now.unexpected.length - before.unexpected.length;
			return {
				ok: true, left: now.missing.length,
				message: `${found} more found, ${now.missing.length} still to find${more ? `, and ${more} turned up that ${more === 1 ? 'isn’t' : 'aren’t'} part of it` : ''}.`
			};
		}
	},
	homeWidgets,
	hooks: {
		tick: async (ctx) => await sayDue(ctx),
		async waiting(ctx) {
			const n = (await dueNow(ctx)).length;
			return n ? { count: n, label: n === 1 ? 'audit to start: its day has come' : 'audits to start: their day has come', href: `/p/${ID}` } : null;
		}
	},
	pages: {
		'': {
			async load(ctx) {
				const runs = await ctx.db.all<Run>(`SELECT * FROM ${A} ORDER BY id DESC LIMIT 100`);
				const blocks: Block[] = [
					...(await dueBlocks(ctx)),
					{ type: 'form', id: 'start', title: 'Start an audit', action: 'start', submit: 'Start scanning', fields: await whatBoxes(ctx) },
					{ type: 'links', style: 'plain', items: [{ label: 'Count something regularly', href: `/p/${ID}/regular` }] },
					{
						type: 'table', caption: 'Audits', columns: ['What', 'Started', 'Status'], empty: 'No audits yet.',
						rows: runs.map((r) =>
							({ cells: [{ text: r.scope_name, href: `/p/${ID}/run?id=${r.id}` }, when(r.created_at, ctx.zone), r.status === 'open' ? { text: 'Open', tone: 'info' as const } : 'Closed'] }))
					}
				];
				return { title: 'Inventory audits', intro: 'Scan every label in what you choose. Nothing about an item changes: an audit records what was there.', blocks };
			},
			actions: {
				async start(ctx) {
					const c = await choose(ctx);
					return c.ok ? { redirect: `/p/${ID}/run?id=${await begin(ctx, c, null)}` } : c;
				},
				startPlan: regular.startPlan
			}
		},
		regular: {
			load: async (ctx) =>
				({
					title: 'Counted regularly',
					intro: 'On its day it is on Home and at the top of the Audits page, until you start it. Closing it sets the next day.',
					blocks: await planBlocks(ctx, await whatBoxes(ctx))
				}),
			actions: regular
		},
		run: {
			async load(ctx) {
				const r = await runOf(ctx.db, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!r) return { title: 'No such audit', blocks: [{ type: 'notice', tone: 'error', title: 'That audit doesn’t exist.', action: { label: 'All audits', href: `/p/${ID}` } }] };
				const t = await tally(ctx.db, r);
				const waiting = await queued(ctx);
				const blocks: Block[] = [{ type: 'links', style: 'plain', items: [{ label: 'All audits', href: `/p/${ID}` }, { label: `Print list (${waiting.size})`, href: '/admin/labels?what=waiting' }] }];
				blocks.push({
					type: 'stats',
					items: [
						{ label: 'Found', value: t.found.length, hint: `of ${t.expected.length}` },
						{ label: r.status === 'open' ? 'Not scanned yet' : 'Missing', value: t.missing.length },
						{ label: 'Out with somebody', value: t.away.length }, { label: 'Turned up, not part of it', value: t.unexpected.length }
					]
				});
				if (r.status === 'open') blocks.push({
					type: 'form', id: 'scan', action: 'scan', submit: 'Record',
					fields: [{ name: 'id', label: '', type: 'hidden', value: r.id }, { name: 'code', label: 'Scan a label', type: 'scan', required: true }]
				});
				const many = r.status === 'open' ? await ctx.core.use<BlockLink>('tags', 'auditLink', { audit: Number(r.id) }) : null;
				if (many) blocks.push({ type: 'links', items: [many] });
				// The reprint form: one tick per item not scanned or found, plus "every item not scanned".
				const tickable = [...t.missing, ...t.found].filter((u) => u.id && !waiting.has(u.id));
				if (tickable.length)
					blocks.push({
						type: 'fold',
						id: 'reprint',
						title: 'Put labels on the print list',
						note: `${t.missing.length} not scanned`,
						open: t.missing.length > 0 && r.status === 'closed',
						blocks: [{ type: 'form', id: 'reprint-form', action: 'queue', submit: 'Put on the print list', fields: [
							{ name: 'id', label: '', type: 'hidden', value: r.id },
							...(t.missing.length
								? [{ name: 'missing', label: `Every item not scanned (${t.missing.length})`, type: 'checkbox' as const, hint: 'Their labels may be gone: that is why they didn’t scan.' }]
								: []),
							...tickable.map((u) => ({ name: `item_${u.id}`, label: `${unitCell(u)}${t.missing.some((m) => m.id === u.id) ? ' • not scanned' : ''}`, type: 'checkbox' as const }))
						] }]
					});
				blocks.push({
					type: 'table', caption: r.status === 'open' ? 'Not scanned yet' : 'Missing', columns: ['Item', 'Location', 'Label'],
					empty: t.away.length ? 'Everything that isn’t out was scanned.' : 'Everything was scanned.',
					rows: t.missing.map((u) =>
						({ cells: [`${unitCell(u)}${u.status === 'maintenance' ? ' • in maintenance' : ''}`, placeCell(u), waiting.has(u.id) ? { text: 'On the print list', tone: 'info' as const } : '—'] }))
				});
				// What to do about what wasn't found: look again for exactly that, and only then call it lost.
				if (r.status === 'closed' && t.missing.length) {
					const next = await ctx.db.get<{ id: number }>(`SELECT id FROM ${A} WHERE again_of = ? ORDER BY id DESC`, r.id);
					const lost = r.again_of
						? (await ctx.db.all<{ id: number }>(
							`SELECT i.id FROM items i JOIN ${R} x ON x.item_id = i.id AND x.audit_id = ? AND x.state = 'missing' WHERE i.status NOT IN ('retired', 'lost')`,
							r.id
						)).length
						: 0;
					if (next) blocks.push({ type: 'links', items: [{ label: 'The second look for these', href: `/p/${ID}/run?id=${next.id}` }] });
					else if (!r.again_of) blocks.push({
						type: 'form', id: 'again', action: 'again',
						submit: `Look again for ${t.missing.length === 1 ? 'it' : `these ${t.missing.length}`}`,
						fields: [{ name: 'id', label: '', type: 'hidden', value: r.id }]
					});
					else if (lost && (ctx.staffRole === 'admin' || ctx.can?.(CATALOG))) blocks.push({
						type: 'form', id: 'lost', action: 'lost', submit: 'Mark as lost', tone: 'danger', title: 'Not found twice',
						fields: [
							{ name: 'id', label: '', type: 'hidden', value: r.id },
							{
								name: 'sure', label: `${lost === 1 ? 'It is' : `All ${lost} are`} lost`, type: 'checkbox', required: true,
								hint: 'Lost gear can’t be booked. If one turns up, put it back in service on its own page.'
							}
						]
					});
				}
				if (t.away.length) blocks.push({
					type: 'table', caption: r.status === 'open' ? 'Out with somebody' : 'Out with somebody then', columns: ['Item', 'Booking', 'Who'],
					rows: t.away.map((u) => ({ cells: [unitCell(u), { text: `#${u.out_on}`, href: `/bookings/${u.out_on}` }, u.out_to ?? '—'] }))
				});
				if (t.unexpected.length) blocks.push({
					type: 'table', caption: 'Turned up, not part of this audit', columns: ['Item', 'Its location'],
					rows: t.unexpected.map((u) => ({ cells: [unitCell(u), placeCell(u)] }))
				});
				const stray = r.status === 'open' ? [...t.found, ...t.unexpected].filter((u) => u.out_on) : [];
				if (stray.length) blocks.push({
					type: 'table', caption: 'Here, but never checked in', columns: ['Item', 'Booking', 'Who'],
					rows: stray.map((u) => ({ cells: [unitCell(u), { text: `#${u.out_on}`, href: `/bookings/${u.out_on}` }, u.out_to ?? '—'] }))
				});
				blocks.push({
					type: 'fold', id: 'found', title: 'Found', note: String(t.found.length),
					blocks: [{ type: 'table', caption: 'Found', columns: ['Item'], empty: 'Nothing yet.', rows: t.found.map((u) => ({ cells: [unitCell(u)] })) }]
				});
				blocks.push({ type: 'links', style: 'plain', items: [{ label: 'As a spreadsheet (CSV)', href: `/p/${ID}/files/audit.csv?id=${r.id}` }] });
				if (r.status === 'open') blocks.push({
					type: 'form', id: 'close', action: 'close', submit: 'Close the audit', tone: 'quiet',
					fields: [{ name: 'id', label: '', type: 'hidden', value: r.id }]
				});
				return {
					title: `Audit: ${r.scope_name}`,
					intro: r.status === 'open' ? 'Scan each label. Scanning one twice counts once.' : `Closed ${when(r.closed_at!, ctx.zone)}, and kept as it was then.`,
					blocks
				};
			},
			actions: {
				async scan(ctx) {
					const r = await runOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
					if (!r || r.status !== 'open') return { ok: false, message: 'That audit is closed.' };
					const code = String(ctx.form.get('code') ?? '').trim().slice(0, 200);
					const what = await ctx.core.findByCode!(code);
					const it = what?.kind === 'item' ? await ctx.db.get<Unit>(`${UNIT} WHERE i.id = ?`, what.id) : undefined;
					if (!it) {
						const kit = what?.kind === 'kit' ? await ctx.db.get<{ name: string }>(`SELECT name FROM kits WHERE id = ?`, what.id) : undefined;
						// Counted stock (opencinecheck.com/docs/catalog/counted-stock) has one label for the lot: it is counted on its model's page.
						const counted = what?.kind === 'model' ? await ctx.db.get<{ name: string }>(`SELECT name FROM models WHERE id = ?`, what.id) : undefined;
						return {
							ok: false,
							message: kit
								? `That is the kit ${kit.name}. Scan each item in it.`
								: counted ? `${counted.name} is counted stock: count what is on the shelf and set it on its model’s page.` : `No item has the code ${shownCode(code) || '(nothing scanned)'}.`,
							errors: { code: 'Scan again.' }
						};
					}
					const ins = await seen(ctx.db, r.id, it.id, ctx.now);
					const inScope = (await expected(ctx.db, r)).some((u) => u.id === it.id);
					if (!ins.changes) return { ok: true, message: `${unitCell(it)} was already scanned.${notCheckedIn(it)}` };
					return inScope
						? { ok: true, message: `Found: ${unitCell(it)}.${notCheckedIn(it)}` }
						: { ok: true, message: `${unitCell(it)} isn’t part of this audit${it.place ? ` (it lives in ${it.place})` : ''}. Noted as turned up.${notCheckedIn(it)}` };
				},
				async queue(ctx) {
					const r = await runOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
					if (!r) return { ok: false, message: 'That audit doesn’t exist.' };
					const t = await tally(ctx.db, r);
					const inAudit = new Set([...t.missing, ...t.found].map((u) => u.id));
					inAudit.delete(0);
					const ids = [...ctx.form.keys()].filter((k) => /^item_\d+$/.test(k) && ctx.form.get(k) === 'yes').map((k) => Number(k.slice(5))).filter((id) => inAudit.has(id));
					if (ctx.form.get('missing') === 'yes') ids.push(...t.missing.map((u) => u.id).filter(Boolean));
					if (!ids.length) return { ok: false, message: 'Tick at least one item.' };
					const n = (await ctx.core.queueLabels?.({ items: ids })) ?? 0;
					return { ok: true, message: n ? `${n} label${n === 1 ? '' : 's'} put on the print list.` : 'Those were already on the print list.' };
				},
				async close(ctx) {
					const t = await finish(ctx, intOf(ctx.form, 'id') ?? 0);
					return t
						? { ok: true, message: `Closed. What wasn’t scanned is listed as missing${t.away.length ? `, except the ${t.away.length} out with somebody` : ''}.` }
						: { ok: false, message: 'That audit was already closed.' };
				},
				async again(ctx) {
					const r = await runOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
					if (!r || r.status !== 'closed' || r.again_of) return { ok: false, message: 'Close the audit first.' };
					const was = await ctx.db.get<{ id: number }>(`SELECT id FROM ${A} WHERE again_of = ?`, r.id);
					if (was) return { redirect: `/p/${ID}/run?id=${was.id}` };
					const n = await ctx.db.run(
						`INSERT INTO ${A} (scope, scope_id, scope_name, created_at, created_by, again_of) VALUES (?, ?, ?, ?, ?, ?)`, r.scope,
						r.scope_id, `${r.scope_name}, second look`, ctx.now.toISOString(), ctx.staffId, r.id
					);
					await ctx.core.audit('audit_started', 'plugin', Number(n.lastInsertRowid), {});
					return { redirect: `/p/${ID}/run?id=${n.lastInsertRowid}` };
				},
				async lost(ctx) {
					const r = await runOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
					if (ctx.staffRole !== 'admin' && !ctx.can?.(CATALOG)) return { ok: false, message: 'Your role can’t change gear. Ask an administrator.' };
					if (!r || r.status !== 'closed' || !r.again_of) return { ok: false, message: 'Look for them a second time first.' };
					if (ctx.form.get('sure') !== 'yes') return { ok: false, message: 'Tick that they’re lost first.', errors: { sure: 'Tick this first.' } };
					if (!ctx.core.setServiceStatus) return { ok: false, message: 'Mark each as lost on its own page.' };
					let n = 0;
					const left: string[] = [], short = new Set<number>();
					for (const u of (await tally(ctx.db, r)).missing) {
						const now = u.id ? await ctx.db.get<{ status: string }>(`SELECT status FROM items WHERE id = ?`, u.id) : null;
						if (!now || now.status === 'lost' || now.status === 'retired') continue;
						// It isn't here, whatever is booked: done, and the bookings it leaves short are named.
						const a = await ctx.core.setServiceStatus({ itemId: u.id, to: 'lost', force: true });
						if (!a.ok) left.push(a.message);
						else { n++; for (const b of a.short) short.add(b.bookingId); }
					}
					return {
						ok: !left.length,
						message: [`${n} marked lost.`, ...left, short.size ? `Now short of gear: ${[...short].slice(0, 10).map((b) => `#${b}`).join(', ')}.` : ''].filter(Boolean).join(' ')
					};
				}
			}
		},
		// The list was this plugin's own once; its address still answers, and says where the list is now.
		queue: {
			async load(ctx) {
				const n = (await queued(ctx)).size;
				return {
					title: 'Print list', intro: 'Labels to print are on one list now, on the Labels page.',
					blocks: [{ type: 'links', items: [{ label: `See the print list (${n})`, href: '/admin/labels?what=waiting' }, { label: 'All audits', href: `/p/${ID}` }] }]
				};
			}
		}
	}
}, pageApi);
