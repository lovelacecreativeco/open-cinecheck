// Suppliers, subrentals and purchase orders (opencinecheck.com/docs/developers/notes/compared sections 2, 4 and 5).
//
// Suppliers are the companies you rent from or buy from: contact, payment terms and their documents, optionally linked
// to a CRM company. A subrental is gear borrowed from a supplier to fill a shortfall: a labeled model (and option), how
// many, from when to when, and what it costs. Until it is back with the supplier it is lent stock (the core's
// `stockSupply` hook): availability counts it only for bookings whose whole time is inside its dates, and nothing else
// is ever written to the catalog to make it count. When it arrives each piece gets an item with its own label, so it
// goes out and comes back by scan like the rest; "Back to the supplier" retires those items (refused while one is out
// or while a booking still needs them), so they never count as your own stock afterwards. Shortening or cancelling a
// subrental is refused while bookings depend on it, naming them. A subrental's cost is a cost of its booking
// (`bookingCosts`, `projectCosts`), shown beside Pricing's invoice when both are installed.
//
// Purchase orders buy gear or pay a supplier: lines in whole cents, statuses draft, sent, received, paid and
// cancelled, a PDF through `core.document`, and receiving one adds its gear to the catalog in one step (items with
// labels, or counted pieces on hand). Audited with ids and counts only.
import { readGear } from './orders.ts';
import type { BlockLink, HookContext, NotFree, PageContext, Plugin, PluginDb, PluginNotice, StockSupply } from '../../lib/plugin-api.ts';
import { wrongKind } from '../../lib/images.ts';
import { intOf, kept, mig, parseWall, refuse, span, str, when, inSiteWords, namedBy, numbered } from '../kit.ts';
import {
	CONSIGN_SQL, consignmentActions, consignmentPage, consignmentsActions, consignmentsPage, consignorActions, consignorPage, invoicePaid,
	statementPdf
} from './consign.ts';
import { ownerPart } from './consign-part.ts';
import { decidePo, DOC_MAX, inside, money, parseMoney, shortBy, sniffDoc, subNumber, SUB_STATUS_WORDS, supplierProblem } from './rules.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { addBillPage, billFile, billPage, BILLS_SQL, billsPage, sayBillsDue } from './bills.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';
import {
	type Subrental, type Order, itemsOf, gearName, createSubrental, changeSubrental, cancelSubrental, receiveSubrental, returnSubrental,
	bookingCosts, createOrder, repairOrder, addOrderLine, lineFor, moveOrder, orderPdf, suppliersList
} from './orders.ts';
import { ID, SU, SR, SI, PO, PL } from './tables.ts';
import { behindCosts, bookingSums, notOurs } from './costs.ts';
import { DO, subrentalsPage, subrentalPage, suppliersPage, supplierPage, ordersPage, orderPage } from './pages.ts';
export {
	readGear, gearName, createSubrental, changeSubrental, cancelSubrental, receiveSubrental, returnSubrental, bookingCosts, orderTotals,
	createOrder, addOrderLine, lineFor, moveOrder, gearChoices, suppliersList, type Subrental, type SubrentalIn
} from './orders.ts';
export { ID } from './tables.ts';
export { tabs } from './pages.ts';


/** "Ours to keep" as the form says it: null leaves it to what the line is. */
const oursOf = (f: FormData) => (str(f, 'ours') === 'yes' ? true : str(f, 'ours') === 'no' ? false : null);

// ---- Lent stock: what the core counts ----

/** The subrentals that lend this model stock now: on their way or here. */
export async function supplyOf(db: PluginDb, modelId: number): Promise<StockSupply[]> {
	const rows = await db.all<Subrental>(`SELECT * FROM ${SR} WHERE model_id = ? AND status IN ('planned', 'received') ORDER BY id`, modelId);
	const out: StockSupply[] = [];
	for (const r of rows) out.push({
		key: Number(r.id), qty: Number(r.qty), optionId: r.option_id === null ? null : Number(r.option_id), start: r.start_at, end: r.end_at,
		itemIds: await itemsOf(db, r.id)
	});
	return out;
}

// ---- Booking page ----

/** A way to subrent what a booking is short of: labeled gear only, since counted gear comes in by its number. */
async function subrentLinks(ctx: HookContext, e: NotFree): Promise<BlockLink[]> {
	if (!e.bookingId || !e.may(`${ID}.use`)) return [];
	const out: BlockLink[] = [];
	for (const l of e.lines) {
		const n = shortBy(l.qty, l.free ?? 0);
		if (!n || !l.modelId || !(await ctx.db.get(`SELECT 1 AS x FROM models WHERE id = ? AND tracking = 'serial'`, l.modelId))) continue;
		out.push({
			label: `Subrent ${n} × ${l.name} from a supplier`,
			href: `/p/${ID}?booking=${e.bookingId}&model=${l.modelId}${l.optionId ? `&option=${l.optionId}` : ''}&qty=${n}&short=1#subrent`
		});
	}
	return out;
}

async function bookingNotices(ctx: HookContext, bookingId: number): Promise<PluginNotice[]> {
	const out: PluginNotice[] = [];
	const costs = await bookingCosts(ctx, [bookingId]);
	const live = costs.lines.filter((l) => l.status !== 'cancelled');
	if (live.length)
		out.push({
			tone: 'info', title: `Subrented for this booking: ${money(costs.totalCents, costs.currency)}`,
			text: live.map((l) => `${l.label} (${SUB_STATUS_WORDS[l.status].toLowerCase()}), ${money(l.cents, costs.currency)}`).join('. ') + '.',
			action: { label: 'Subrentals', href: `/p/${ID}/subrental?id=${live[0].id}` }
		});
	return out;
}

const idArg = (a: unknown, k: string) => {
	const v = (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined) as unknown;
	return Number.isInteger(v) && (v as number) > 0 ? (v as number) : null;
};

const SQL = `CREATE TABLE ${SU} (
	id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
	pay_days INTEGER NOT NULL DEFAULT 30 CHECK (pay_days BETWEEN 0 AND 365), terms TEXT NOT NULL DEFAULT '', company_id INTEGER,
	active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE ${DO} (
	id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES ${SU}(id), name TEXT NOT NULL, file_type TEXT NOT NULL, file_b64 TEXT NOT NULL,
	added_at TEXT NOT NULL, added_by INTEGER REFERENCES staff(id)
);
CREATE INDEX ${DO}_supplier ON ${DO}(supplier_id);
CREATE TABLE ${SR} (
	id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES ${SU}(id), model_id INTEGER NOT NULL REFERENCES models(id), option_id INTEGER REFERENCES model_options(id),
	qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 200), start_at TEXT NOT NULL, end_at TEXT NOT NULL, cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
	booking_id INTEGER REFERENCES bookings(id), status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'received', 'returned', 'cancelled')),
	ref TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id), received_at TEXT, returned_at TEXT,
	CHECK (end_at > start_at)
);
CREATE INDEX ${SR}_model ON ${SR}(model_id, status);
CREATE INDEX ${SR}_booking ON ${SR}(booking_id);
CREATE TABLE ${SI} (subrental_id INTEGER NOT NULL REFERENCES ${SR}(id), item_id INTEGER NOT NULL UNIQUE REFERENCES items(id), PRIMARY KEY (subrental_id, item_id));
CREATE TABLE ${PO} (
	id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL REFERENCES ${SU}(id),
	status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'received', 'paid', 'cancelled')), note TEXT NOT NULL DEFAULT '',
	tax_bp INTEGER NOT NULL DEFAULT 0, subrental_id INTEGER REFERENCES ${SR}(id), created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id),
	sent_at TEXT, received_at TEXT, paid_at TEXT, cancelled_at TEXT
);
CREATE TABLE ${PL} (
	id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES ${PO}(id), model_id INTEGER REFERENCES models(id), option_id INTEGER REFERENCES model_options(id),
	description TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 10000), unit_cents INTEGER NOT NULL CHECK (unit_cents >= 0), received INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ${PL}_order ON ${PL}(order_id);`;

const oneOf = <T extends string>(v: string, list: readonly T[]): T | null => ((list as readonly string[]).includes(v) ? (v as T) : null);

export const supply: Plugin = withPageApi({
	id: ID,
	name: 'Suppliers and subrentals',
	description: 'Suppliers with their terms and documents. Subrentals that fill a shortfall, counted only inside their dates and returned to the supplier, with their cost on the booking. Purchase orders that add gear to the catalog when received. Consignments: gear someone else owns, with their share of what it earns.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [{ id: 'crm', line: 'suppliers are companies on file' }, { id: 'pricing', line: 'consignment owners are paid from paid invoices' }],
	icon: 'box',
	adds: [
		'Suppliers: contact, payment terms, documents, optionally a CRM company',
		'Subrentals: gear borrowed for set dates, labeled on arrival, returned to the supplier',
		'“Subrent it from a supplier” on a booking that is short of gear',
		'Purchase orders with a PDF; receiving one, or part of it, adds the gear to the catalog',
		'Bills from suppliers: approve them, pay them in one go or in parts, and hear before one is due',
		'Consignments: gear someone else owns, rented out, with their share owed once an invoice is paid; statements and payouts'
	],
	settings: [
		{ key: 'currency', label: 'Currency of costs and orders', type: 'text', default: 'USD', hint: 'Three letters, like USD or EUR. Use the same as Pricing to see margins.' },
		{ key: 'approve_orders', label: 'An administrator approves a purchase order before it is sent', type: 'boolean', default: false },
		{ key: 'bill_days', label: 'Say a bill is due this many days before', type: 'number', default: 3, min: 0, max: 60 }
	],
	migrations: [mig('001_supply', SQL), mig('002_consignments', CONSIGN_SQL), mig('003_bills', BILLS_SQL), mig(
		'004_for_a_booking',
		`ALTER TABLE ${PL} ADD COLUMN booking_id INTEGER REFERENCES bookings(id);
ALTER TABLE ${PL} ADD COLUMN ours INTEGER NOT NULL DEFAULT 0;
CREATE INDEX ${PL}_booking ON ${PL}(booking_id);
ALTER TABLE ${PO} ADD COLUMN repair INTEGER NOT NULL DEFAULT 0;
UPDATE ${PO} SET repair = 1 WHERE note LIKE 'incident % ticket %'`
	)],
	autoEmails: [{
		key: 'bill_due', on: false, label: 'A supplier’s bill is due', when: 'A few days before a bill has to be paid (Settings, Plugins, Suppliers and subrentals)', to: 'Every administrator',
		without: 'It still shows under the bell and on Home.', subject: '{{bill}} from {{supplier}}: {{amount}} by {{day}}',
		body: '{{bill}} from {{supplier}} has to be paid by {{day}}: {{amount}}.\n\n{{link}}',
		placeholders: [
			{ key: 'bill', label: 'the bill' }, { key: 'supplier', label: 'whose it is' }, { key: 'amount', label: 'what is left to pay' },
			{ key: 'day', label: 'the day' }, { key: 'link', label: 'its page' }
		]
	}],
	menu: [
		{
			label: 'Subrentals and suppliers', href: `/p/${ID}`, group: 'planning', icon: 'swap',
			sub: [{ label: 'Subrentals', href: `/p/${ID}` }, { label: 'Suppliers', href: `/p/${ID}/suppliers` }, { label: 'Consignments', href: `/p/${ID}/consignments` }]
		},
		{ label: 'Purchase orders', href: `/p/${ID}/orders`, group: 'purchases', icon: 'box' },
		{
			label: 'Bills', href: `/p/${ID}/bills`, group: 'purchases', icon: 'receipt', words: 'supplier invoices expenses accounts payable',
			sub: [{ label: 'Drafts', href: `/p/${ID}/bills?show=draft` }, { label: 'Paid', href: `/p/${ID}/bills?show=paid` }]
		}
	],
	events: [
		{ type: 'document_added', label: 'A paper is added to a supplier (Suppliers and subrentals plugin)', actions: ['supply_document_added'], about: 'supplier' },
		{ type: 'document_removed', label: 'A paper is taken off a supplier (Suppliers and subrentals plugin)', actions: ['supply_document_removed'], about: 'supplier' },
		{ type: 'subrental_made', label: 'Gear is subrented from a supplier (Suppliers and subrentals)', actions: ['supply_subrental_made'], about: 'subrental' },
		{ type: 'subrental_returned', label: 'Subrented gear goes back to its supplier (Suppliers and subrentals)', actions: ['supply_subrental_returned'], about: 'subrental' },
		{ type: 'order_received', label: 'A purchase order is received into the catalog (Suppliers and subrentals)', actions: ['supply_order_receive'], about: 'purchase_order' },
		{ type: 'subrental_changed', label: 'A subrental changes (Suppliers and subrentals plugin)', actions: ['supply_subrental_changed'], about: 'subrental' },
		{ type: 'subrental_received', label: 'Rented-in gear arrives (Suppliers and subrentals plugin)', actions: ['supply_subrental_received'], about: 'subrental' },
		{ type: 'subrental_cancelled', label: 'A subrental is cancelled (Suppliers and subrentals plugin)', actions: ['supply_subrental_cancelled'], about: 'subrental' },
		{ type: 'order_made', label: 'A purchase order is made (Suppliers and subrentals plugin)', actions: ['supply_order_made'], about: 'purchase_order' },
		{ type: 'order_sent', label: 'A purchase order is sent (Suppliers and subrentals plugin)', actions: ['supply_order_send'], about: 'purchase_order' },
		{ type: 'order_cancelled', label: 'A purchase order is cancelled (Suppliers and subrentals plugin)', actions: ['supply_order_cancel'], about: 'purchase_order' },
		{ type: 'order_line_added', label: 'Something is added to a purchase order (Suppliers and subrentals plugin)', actions: ['supply_order_line_added'], about: 'purchase_order' },
		...([
			['approved', 'approve', 'is approved'], ['reopened', 'reopen', 'is opened again'], ['part_received', 'part_received', 'comes in part'], ['closed', 'close', 'is closed: the rest isn’t coming'],
			['paid', 'pay', 'is marked paid'], ['line_removed', 'line_removed', 'loses a line'], ['line_for', 'line_for', 'has a line named for a booking']
		] as const).map(([type, action, words]) =>
			({ type: `order_${type}`, label: `A purchase order ${words} (Suppliers and subrentals plugin)`, actions: [`supply_order_${action}`], about: 'purchase_order' })),
		...([
			['added', 'is written down'], ['changed', 'is changed'], ['approved', 'is approved'], ['part_paid', 'is paid in part'], ['paid', 'is paid'], ['voided', 'is voided'], ['deleted', 'is deleted as a draft'],
			['paper_added', 'gets its paper']
		] as const).map(([type, words]) => ({ type: `bill_${type}`, label: `A supplier’s bill ${words} (Suppliers and subrentals plugin)`, actions: [`supply_bill_${type}`], about: 'bill' })),
		{ type: 'bill_due', label: 'A supplier’s bill is due soon (Suppliers and subrentals plugin)', actions: ['due_supply_bill_due'], about: 'bill' },
		{ type: 'supplier_saved', label: 'A supplier is added or changed (Suppliers and subrentals plugin)', actions: ['supply_supplier_saved'], about: 'supplier' },
		{ type: 'consignment_made', label: 'An owner’s gear is taken on consignment (Suppliers and subrentals plugin)', actions: ['supply_consignment_made'] },
		{ type: 'consignment_share', label: 'What an owner of consigned gear gets is changed (Suppliers and subrentals plugin)', actions: ['supply_consignment_share'] },
		{ type: 'consignment_ended', label: 'Consigned gear goes back to its owner (Suppliers and subrentals plugin)', actions: ['supply_consignment_ended'] },
		{ type: 'consignment_owed', label: 'An owner of consigned gear earns something (Suppliers and subrentals plugin)', actions: ['supply_consignment_owed'], about: 'invoice' },
		{ type: 'consignment_paid', label: 'An owner of consigned gear is paid (Suppliers and subrentals plugin)', actions: ['supply_consignment_payout'] }
	],
	provides: {
		/** Subrental costs of one booking: `{ bookingId }` → `{ currency, lines: [{ kind, id, bookingId, label, cents, status }], totalCents }`. */
		bookingCosts: (ctx, args) => bookingCosts(ctx, [idArg(args, 'bookingId') ?? 0]),
		/** The same over several bookings (a project's jobs): `{ bookingIds: number[] }`, at most 500. */
		projectCosts: (ctx, args) => {
			const ids = (args && typeof args === 'object' ? (args as { bookingIds?: unknown }).bookingIds : []) as unknown;
			return bookingCosts(ctx, Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x) && x > 0) : []);
		},
		/** Pieces on these bookings that aren't ours: `{ bookingIds }` → `[{ bookingId, modelId, qty }]` (rented in, or an owner's). */
		notOurs: (ctx, args) => {
			const ids = (args && typeof args === 'object' ? (args as { bookingIds?: unknown }).bookingIds : []) as unknown;
			return notOurs(ctx, Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 500) : []);
		},
		/** The purchase order of a repair: `{ supplier, lines: [{ label, qty, unitCents }], ref, dueOn }` → `{ ok, number, path }`. */
		repairOrder,
		/** Suppliers in use, ids and names only. */
		suppliers: async (ctx) => (await suppliersList(ctx.db)).map((s) => ({ id: Number(s.id), name: s.name })),
		/** Pricing calls it when an invoice is paid in full: `{ invoiceId }` → `{ recorded }` (owed rows written). */
		invoicePaid: (ctx, args) => invoicePaid(ctx, args)
	},
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		recordParts: ownerPart,
		async tick(ctx) { await sayBillsDue(ctx); },
		stockSupply: (ctx, e) => supplyOf(ctx.db, e.modelId),
		bookingCosts: (ctx, e) => bookingSums(ctx, e.bookingIds),
		bookingsBehind: (ctx, e) => behindCosts(ctx, e.records),
		notFree: subrentLinks,
		async beforeCheckout(ctx, e) {
			if (!e.itemId) return { ok: true };
			const r = await ctx.db.get<Subrental & { supplier: string }>(
				`SELECT s.*, su.name AS supplier FROM ${SI} x JOIN ${SR} s ON s.id = x.subrental_id JOIN ${SU} su ON su.id = s.supplier_id WHERE x.item_id = ?`,
				e.itemId
			);
			if (!r) return { ok: true };
			if (r.status !== 'received') return { ok: false, reason: `${e.itemCode} was subrented from ${r.supplier} (${subNumber(r.id)}) and went back. It can’t go out.` };
			const b = await ctx.core.booking(e.bookingId);
			if (b && !inside({ pickup: new Date(b.pickup_at), ret: new Date(b.return_at) }, { start: new Date(r.start_at), end: new Date(r.end_at) }))
				return {
					ok: false,
					reason: `${e.itemCode} is subrented from ${r.supplier} only from ${when(r.start_at, ctx.zone)} to ${when(r.end_at, ctx.zone)}, and this booking runs outside that. Scan one of your own instead.`
				};
			return { ok: true };
		},
		bookingNotices: (ctx, e) => bookingNotices(ctx, e.bookingId),
		async bookingLinks(ctx, e) {
			const b = await ctx.core.booking(e.bookingId);
			return b && (b.status === 'reserved' || b.status === 'out')
				? [
						{ label: 'Subrent gear for this booking', href: `/p/${ID}?booking=${e.bookingId}#subrent` },
						{ label: 'Order something for this booking', href: `/p/${ID}/orders?booking=${e.bookingId}#new` }
					]
				: [];
		},
		async waiting(ctx) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SR} WHERE status = 'received' AND end_at <= ?`, ctx.now.toISOString()))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'subrental to send back to its supplier' : 'subrentals to send back to their suppliers', href: `/p/${ID}` } : null;
		}
	},
	pages: inSiteWords({
		'': {
			load: subrentalsPage,
			actions: {
				async subrent(ctx) {
					const values = kept(ctx.form, ['supplier', 'gear', 'qty', 'start', 'end', 'cost', 'ref', 'booking', 'fill']);
					const gear = readGear(str(ctx.form, 'gear'));
					const supplierId = intOf(ctx.form, 'supplier');
					if (!supplierId) return refuse('Choose a supplier.', 'supplier', values);
					if (!gear) return refuse('Choose the gear.', 'gear', values);
					const start = parseWall(str(ctx.form, 'start'), ctx.zone);
					const end = parseWall(str(ctx.form, 'end'), ctx.zone);
					const r = await createSubrental(ctx, {
						supplierId, modelId: gear.modelId, optionId: gear.optionId, qty: intOf(ctx.form, 'qty') ?? 0, start: start!, end: end!,
						costCents: parseMoney(str(ctx.form, 'cost')), ref: str(ctx.form, 'ref', 80), bookingId: intOf(ctx.form, 'booking'), fill: ctx.form.get('fill') !== null
					});
					if (!r.ok) return refuse(r.message, 'field' in r ? r.field : undefined, values);
					return { redirect: `/p/${ID}/subrental?id=${r.id}&made=1` };
				}
			}
		},
		subrental: {
			record: { kind: 'subrental', name: 'A subrental', named: namedBy('p_supply_subrentals', "'Subrental #' || id") },
			load: subrentalPage,
			actions: {
				async receive(ctx) {
					const r = await receiveSubrental(ctx, intOf(ctx.form, 'id') ?? 0, String(ctx.form.get('serials') ?? '').slice(0, 20_000));
					return r.ok
						? { ok: true, message: r.message, action: { label: 'Print the labels', href: `/p/${ID}/files/labels.pdf?id=${intOf(ctx.form, 'id')}&view=1`, print: true } }
						: refuse(r.message, 'serials', kept(ctx.form, ['serials']));
				},
				return: async (ctx) => returnSubrental(ctx, intOf(ctx.form, 'id') ?? 0),
				cancel: async (ctx) => cancelSubrental(ctx, intOf(ctx.form, 'id') ?? 0),
				async change(ctx) {
					const r = await changeSubrental(ctx, intOf(ctx.form, 'id') ?? 0, {
						qty: intOf(ctx.form, 'qty'), start: parseWall(str(ctx.form, 'start'), ctx.zone), end: parseWall(str(ctx.form, 'end'), ctx.zone),
						costCents: parseMoney(str(ctx.form, 'cost'))
					});
					return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['qty', 'start', 'end', 'cost']));
				},
				async order(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const r = await ctx.db.get<Subrental>(`SELECT * FROM ${SR} WHERE id = ?`, id);
					if (!r) return { ok: false, message: 'That subrental doesn’t exist.' };
					const made = await createOrder(ctx, r.supplier_id, `For subrental ${subNumber(id)}${r.ref ? ` (your order ${r.ref})` : ''}.`, id);
					if (!made.ok) return made;
					await addOrderLine(ctx, made.id, {
						modelId: null, optionId: null,
						description: `Subrental ${subNumber(id)}: ${r.qty} × ${await gearName(ctx.db, r.model_id, r.option_id)}, ${span(r.start_at, r.end_at, ctx.zone)}`,
						qty: 1, unitCents: r.cost_cents
					});
					return { redirect: `/p/${ID}/order?id=${made.id}` };
				}
			}
		},
		consignments: { load: consignmentsPage, actions: consignmentsActions },
		consignment: { load: consignmentPage, actions: consignmentActions },
		consignor: { load: consignorPage, actions: consignorActions, adminActions: ['payout'] },
		suppliers: {
			load: suppliersPage,
			actions: { saveSupplier: saveSupplierAction }
		},
		supplier: {
			record: { kind: 'supplier', name: 'A supplier', named: namedBy('p_supply_suppliers') },
			load: supplierPage,
			adminActions: ['removeDoc'],
			actions: {
				saveSupplier: saveSupplierAction,
				async activeSupplier(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const on = ctx.form.get('active') === '1' ? 1 : 0;
					if (!on && Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SR} WHERE supplier_id = ? AND status IN ('planned', 'received')`, id))?.n ?? 0))
						return { ok: false, message: 'Gear from them is on its way or here. Return or cancel those subrentals first.' };
					const r = await ctx.db.run(`UPDATE ${SU} SET active = ?, updated_at = ? WHERE id = ?`, on, ctx.now.toISOString(), id);
					if (r.changes) await ctx.core.audit('supply_supplier_saved', 'supplier', id, { active: on });
					return { ok: r.changes > 0, message: r.changes ? (on ? 'They are back on the list.' : 'They are off the list. Their records stay.') : 'That supplier doesn’t exist.' };
				},
				async addDoc(ctx) {
					const supplierId = intOf(ctx.form, 'supplier') ?? 0;
					const values = kept(ctx.form, ['name']);
					if (!(await ctx.db.get(`SELECT 1 AS x FROM ${SU} WHERE id = ?`, supplierId))) return { ok: false, message: 'That supplier doesn’t exist.' };
					const name = str(ctx.form, 'name', 120);
					if (!name) return refuse('Say what the document is.', 'name', values);
					const f = ctx.form.get('file');
					if (!f || typeof f !== 'object' || !('arrayBuffer' in f) || (f as File).size === 0) return refuse('Choose the file.', 'file', values);
					if ((f as File).size > DOC_MAX) return refuse('That file is over 5 MB. Upload a smaller copy.', 'file', values);
					const bytes = new Uint8Array(await (f as File).arrayBuffer());
					const type = sniffDoc(bytes);
					if (!type) return refuse(wrongKind(bytes, 'Upload a PDF, JPEG or PNG.'), 'file', values);
					const r = await ctx.db.run(
						`INSERT INTO ${DO} (supplier_id, name, file_type, file_b64, added_at, added_by) VALUES (?, ?, ?, ?, ?, ?)`, supplierId, name,
						type, Buffer.from(bytes).toString('base64'), ctx.now.toISOString(), ctx.staffId
					);
					await ctx.core.audit('supply_document_added', 'supplier', supplierId, { document: Number(r.lastInsertRowid) });
					return { ok: true, message: 'Document added.' };
				},
				async removeDoc(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const d = await ctx.db.get<{ supplier_id: number }>(`SELECT supplier_id FROM ${DO} WHERE id = ?`, id);
					if (!d) return { ok: false, message: 'That document is already gone.' };
					await ctx.db.run(`DELETE FROM ${DO} WHERE id = ?`, id);
					await ctx.core.audit('supply_document_removed', 'supplier', d.supplier_id, { document: id });
					return { ok: true, message: 'Document removed.' };
				}
			}
		},
		orders: {
			load: ordersPage,
			actions: {
				async newOrder(ctx) {
					const r = await createOrder(ctx, intOf(ctx.form, 'supplier') ?? 0, str(ctx.form, 'note', 500));
					const booking = intOf(ctx.form, 'booking');
					return r.ok ? { redirect: `/p/${ID}/order?id=${r.id}${booking ? `&booking=${booking}#line` : ''}` } : refuse(r.message, 'supplier', kept(ctx.form, ['supplier', 'note']));
				}
			}
		},
		order: {
			record: { kind: 'purchase_order', name: 'A purchase order', named: numbered('p_supply_orders', 'Order') },
			load: orderPage,
			adminActions: ['pay', 'cancelOrder', 'approve', 'reopen'],
			actions: {
				async addLine(ctx) {
					const values = kept(ctx.form, ['gear', 'description', 'qty', 'unit', 'booking', 'ours']);
					const g = str(ctx.form, 'gear');
					const gear = g ? readGear(g) : null;
					if (g && !gear) return refuse('Choose the gear from the list.', 'gear', values);
					const r = await addOrderLine(ctx, intOf(ctx.form, 'order') ?? 0, {
						modelId: gear?.modelId ?? null, optionId: gear?.optionId ?? null, description: str(ctx.form, 'description'),
						qty: intOf(ctx.form, 'qty'), unitCents: parseMoney(str(ctx.form, 'unit')), bookingId: intOf(ctx.form, 'booking'), ours: oursOf(ctx.form)
					});
					return r.ok ? r : refuse(r.message, r.field, values);
				},
				async lineFor(ctx) {
					const r = await lineFor(ctx, intOf(ctx.form, 'order') ?? 0, intOf(ctx.form, 'line') ?? 0, { bookingId: intOf(ctx.form, 'booking'), ours: oursOf(ctx.form) });
					return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['line', 'booking', 'ours']));
				},
				async removeLine(ctx) {
					const orderId = intOf(ctx.form, 'order') ?? 0;
					const o = await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, orderId);
					const d = o ? decidePo(o.status, 'edit', { lines: 0, gearToReceive: 0, approved: !!o.approved_at }) : { ok: false as const, message: 'That order doesn’t exist.' };
					if (!d.ok) return d;
					const line = intOf(ctx.form, 'id') ?? 0, was = (await ctx.db.get<{ booking_id: number | null }>(`SELECT booking_id FROM ${PL} WHERE id = ? AND order_id = ?`, line, orderId))?.booking_id;
					const r = await ctx.db.run(`DELETE FROM ${PL} WHERE id = ? AND order_id = ?`, line, orderId);
					if (r.changes) await ctx.core.audit('supply_order_line_removed', 'purchase_order', orderId, was ? { booking: Number(was) } : {});
					return { ok: r.changes > 0, message: r.changes ? 'Line removed.' : 'That line is already gone.' };
				},
				send: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'send'),
				async receive(ctx) {
					// With the boxes, only what they say; the button alone takes in everything still to come.
					const part = ctx.form.get('part') === 'yes'
						? new Map([...ctx.form].flatMap(([k, v]) => { const m = /^came_(\d+)$/.exec(k); return m ? [[Number(m[1]), Number(v) || 0] as const] : []; }))
						: undefined;
					const r = await moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'receive', part);
					return r.ok && r.items?.length
						? {
							ok: true, message: r.message,
							action: { label: 'Print their labels', href: `/p/${ID}/files/labels.pdf?order=${intOf(ctx.form, 'id')}&from=${Math.min(...r.items)}&view=1`, print: true }
						}
						: r;
				},
				approve: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'approve'),
				reopen: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'reopen'),
				close: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'close'),
				pay: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'pay'),
				cancelOrder: async (ctx) => moveOrder(ctx, intOf(ctx.form, 'id') ?? 0, 'cancel')
			}
		},
		bills: billsPage,
		'add-bill': addBillPage,
		bill: billPage
	}),
	files: {
		'statement.pdf': { make: statementPdf },
		'labels.pdf': {
			async make(ctx) {
				const sub = intOf(ctx.url.searchParams, 'id');
				const order = intOf(ctx.url.searchParams, 'order');
				let items: number[] = [];
				if (sub) items = await itemsOf(ctx.db, sub);
				else if (order) {
					const o = await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, order);
					if (o) items = (await ctx.db.all<{ id: number }>(
						`SELECT id FROM items WHERE notes = ? AND id >= ? ORDER BY id`, `Bought on ${o.number}.`,
						intOf(ctx.url.searchParams, 'from') ?? 0
					)).map((r) => Number(r.id));
				}
				const r = await ctx.core.labelsPdf({ items }, 'sheet30', { fit: true });
				return r.ok
					? { filename: sub ? `${subNumber(sub)}-labels.pdf` : 'order-labels.pdf', type: 'application/pdf', body: r.pdf }
					: { filename: 'no-labels.txt', type: 'text/plain', body: r.message };
			}
		},
		bill: { make: billFile },
		'po.pdf': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const o = id ? await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, id) : undefined;
				if (!o) return { filename: 'no-order.txt', type: 'text/plain', body: '', missing: 'There is no such purchase order.' };
				const pdf = await orderPdf(ctx, o);
				return pdf.ok ? { filename: `${o.number}.pdf`, type: 'application/pdf', body: pdf.pdf } : { filename: 'order-not-made.txt', type: 'text/plain', body: pdf.message };
			}
		},
		doc: {
			async make(ctx) {
				const d = await ctx.db.get<{ name: string; file_type: string; file_b64: string }>(`SELECT name, file_type, file_b64 FROM ${DO} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!d) return { filename: 'no-document.txt', type: 'text/plain', body: '', missing: 'There is no such document.' };
				const ext = d.file_type === 'application/pdf' ? 'pdf' : d.file_type === 'image/png' ? 'png' : 'jpg';
				return {
					filename: `${d.name.replace(/[^\w.\- ]/g, '').slice(0, 80) || 'document'}.${ext}`,
					type: oneOf(d.file_type, ['application/pdf', 'image/jpeg', 'image/png'] as const) ?? 'text/plain',
					body: Buffer.from(d.file_b64, 'base64')
				};
			}
		}
	},
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SR} WHERE status IN ('planned', 'received')`))?.n ?? 0);
		return n
			? `${n} ${n === 1 ? 'subrental stops' : 'subrentals stop'} counting toward availability while it is uninstalled, so bookings that rely on ${n === 1 ? 'it' : 'them'} would be short, and ${n === 1 ? 'its' : 'their'} items would count as your own gear.`
			: null;
	}
}, pageApi);

async function saveSupplierAction(ctx: PageContext & { form: FormData }) {
	const values = kept(ctx.form, ['name', 'company', 'contact', 'email', 'phone', 'pay_days', 'terms']);
	const id = intOf(ctx.form, 'id');
	const v = {
		name: str(ctx.form, 'name', 200), contact: str(ctx.form, 'contact', 120), email: str(ctx.form, 'email', 200).toLowerCase(),
		phone: str(ctx.form, 'phone', 60), payDays: intOf(ctx.form, 'pay_days'), terms: str(ctx.form, 'terms', 2000),
		companyId: intOf(ctx.form, 'company')
	};
	const p = supplierProblem(v);
	if (p) return refuse(p.message, p.field, values);
	if (v.companyId && !(await ctx.core.use('crm', 'company', { id: v.companyId }))) return refuse('That CRM company is gone. Choose another, or none.', 'company', values);
	const nowIso = ctx.now.toISOString();
	if (id) {
		const r = await ctx.db.run(
			`UPDATE ${SU} SET name = ?, contact = ?, email = ?, phone = ?, pay_days = ?, terms = ?, company_id = ?, updated_at = ? WHERE id = ?`,
			v.name, v.contact, v.email, v.phone, v.payDays, v.terms, v.companyId, nowIso, id
		);
		if (!r.changes) return { ok: false, message: 'That supplier doesn’t exist.' };
		await ctx.core.audit('supply_supplier_saved', 'supplier', id, {});
		return { ok: true, message: 'Saved.' };
	}
	const r = await ctx.db.run(
		`INSERT INTO ${SU} (name, contact, email, phone, pay_days, terms, company_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		v.name, v.contact, v.email, v.phone, v.payDays, v.terms, v.companyId, nowIso, nowIso
	);
	await ctx.core.audit('supply_supplier_saved', 'supplier', Number(r.lastInsertRowid), { added: true });
	return { redirect: `/p/${ID}/supplier?id=${r.lastInsertRowid}` };
}
