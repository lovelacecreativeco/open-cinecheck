// Bills from suppliers: written down as they come, approved, paid in one go or in parts, or voided with a reason. No
// money moves from here. A bill can be for a purchase order or a subrental; paying it settles the order.
import type { Saved as Answer } from '../../lib/types/answers.ts';
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { Block, FieldBlock, PageContext, PluginPage, PluginFileOut } from '../../lib/plugin-api.ts';
import { wrongKind } from '../../lib/images.ts';
import { day, intOf, isDay, kept, refuse, str, toDay, numbered } from '../kit.ts';
import { DOC_MAX, money, parseMoney, sniffDoc, subNumber, cur } from './rules.ts';
import { moveOrder, orderTotals, suppliersList } from './orders.ts';
import { tabs } from './pages.ts';
import { ID, PL, PO, SR, SU } from './tables.ts';

// Written here too: index.ts reads this file before its own is set.
export const BI = 'p_supply_bills', BP = 'p_supply_bill_payments';
export const BILLS = `/p/${ID}/bills` as const;
export type BillStatus = 'draft' | 'open' | 'paid' | 'void';
export const BILL_WORDS: Record<BillStatus, string> = { draft: 'Draft', open: 'To pay', paid: 'Paid', void: 'Void' };
const TONE = { draft: 'info', open: 'warn', paid: 'ok', void: 'danger' } as const;

export const BILLS_SQL = `CREATE TABLE ${BI} (
	id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES ${SU}(id), number TEXT NOT NULL DEFAULT '', what TEXT NOT NULL DEFAULT '',
	order_id INTEGER REFERENCES ${PO}(id), subrental_id INTEGER REFERENCES ${SR}(id), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'paid', 'void')),
	billed_on TEXT NOT NULL, due_on TEXT NOT NULL, net_cents INTEGER NOT NULL CHECK (net_cents >= 0), tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
	created_at TEXT NOT NULL, created_by INTEGER, approved_at TEXT, approved_by INTEGER, paid_at TEXT, void_at TEXT, void_why TEXT NOT NULL DEFAULT '',
	file_name TEXT, file_type TEXT, file_b64 TEXT, told TEXT
);
CREATE INDEX ${BI}_open ON ${BI}(status, due_on);
CREATE INDEX ${BI}_supplier ON ${BI}(supplier_id, number);
CREATE INDEX ${BI}_order ON ${BI}(order_id);
CREATE TABLE ${BP} (id INTEGER PRIMARY KEY, bill_id INTEGER NOT NULL REFERENCES ${BI}(id), cents INTEGER NOT NULL CHECK (cents > 0), paid_on TEXT NOT NULL, how TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, staff_id INTEGER);
CREATE INDEX ${BP}_bill ON ${BP}(bill_id);
ALTER TABLE ${PO} ADD COLUMN approved_at TEXT;
ALTER TABLE ${PO} ADD COLUMN approved_by INTEGER;
ALTER TABLE ${PL} ADD COLUMN came INTEGER NOT NULL DEFAULT 0;
UPDATE ${PL} SET came = qty WHERE received = 1`;

export interface Bill {
	id: number; supplier_id: number; supplier: string; number: string; what: string; order_id: number | null; order_no: string | null; subrental_id: number | null; status: BillStatus;
	billed_on: string; due_on: string; net_cents: number; tax_cents: number; paid_cents: number; approved_at: string | null; paid_at: string | null; void_why: string; file_name: string | null; told: string | null
}
const SELECT = `SELECT b.id, b.supplier_id, s.name AS supplier, b.number, b.what, b.order_id, o.number AS order_no, b.subrental_id, b.status, b.billed_on, b.due_on, b.net_cents, b.tax_cents,
	b.approved_at, b.paid_at, b.void_why, b.file_name, b.told, (SELECT coalesce(sum(p.cents), 0) FROM ${BP} p WHERE p.bill_id = b.id) AS paid_cents
	FROM ${BI} b JOIN ${SU} s ON s.id = b.supplier_id LEFT JOIN ${PO} o ON o.id = b.order_id`;
export const billsWhere = async (ctx: Pick<Ctx, 'db'>, where: string, args: Array<string | number> = [], order = 'b.due_on, b.id'): Promise<Bill[]> =>
	(await ctx.db.all<Bill>(`${SELECT} WHERE ${where} ORDER BY ${order} LIMIT 1000`, ...args)).map((b) =>
		({ ...b, id: Number(b.id), supplier_id: Number(b.supplier_id), net_cents: Number(b.net_cents), tax_cents: Number(b.tax_cents), paid_cents: Number(b.paid_cents) }));
export const billOf = async (ctx: Pick<Ctx, 'db'>, id: number) => (await billsWhere(ctx, 'b.id = ?', [id]))[0] as Bill | undefined;
/** What it comes to, and what of it is still to pay. Pure. */
export const billTotal = (b: Pick<Bill, 'net_cents' | 'tax_cents'>) => b.net_cents + b.tax_cents;
export const billRest = (b: Pick<Bill, 'net_cents' | 'tax_cents' | 'paid_cents' | 'status'>) => (b.status === 'void' ? 0 : Math.max(0, billTotal(b) - b.paid_cents));
export const billName = (b: Pick<Bill, 'number' | 'id'>) => (b.number ? `Bill ${b.number}` : `Bill #${b.id}`);
const facts = (b: Bill) => ({ supplier: b.supplier_id, cents: billTotal(b), ...(b.order_id ? { order: Number(b.order_id) } : {}) });

const no = (field: string, message: string) => ({ ok: false as const, field, message });
/** What a bill says, as its form or a program sends it. */
export interface BillIn {
	supplierId: number | null; number: string; what: string; billedOn: string; dueOn: string; net: number | null; tax: number | null;
	orderId: number | null; subrentalId: number | null
}

/** Writes a bill down as a draft, or changes one that still is. The same number from the same supplier twice is refused. */
export async function saveBill(ctx: Ctx, id: number | null, v: BillIn): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const was = id === null ? undefined : await billOf(ctx, id);
		if (id !== null && !was) return no('', 'That bill isn’t here.');
		if (was && was.status !== 'draft') return no('', `It is ${BILL_WORDS[was.status].toLowerCase()}, so it can’t change. Void it and write it down again.`);
		const s = await ctx.db.get<{ pay_days: number }>(`SELECT pay_days FROM ${SU} WHERE id = ?${was ? '' : ' AND active = 1'}`, v.supplierId ?? 0);
		if (!s) return no('supplier', 'Choose a supplier from the list.');
		if (!isDay(v.billedOn)) return no('billed_on', 'Choose the date on the bill.');
		if (v.dueOn && !isDay(v.dueOn)) return no('due_on', 'Choose the day it has to be paid.');
		const due = v.dueOn || new Date(Date.parse(`${v.billedOn}T12:00:00Z`) + Number(s.pay_days) * 86_400_000).toISOString().slice(0, 10);
		if (due < v.billedOn) return no('due_on', 'It has to be paid after the date on it.');
		if (v.net === null) return no('net', 'Type what it comes to before tax, like 150.00.');
		if (v.tax === null) return no('tax', 'Type the tax, like 12.40, or 0.');
		if (v.net + v.tax === 0) return no('net', 'A bill for nothing isn’t one.');
		if (v.orderId !== null) {
			const o = await ctx.db.get<{ supplier_id: number }>(`SELECT supplier_id FROM ${PO} WHERE id = ?`, v.orderId);
			if (!o || Number(o.supplier_id) !== v.supplierId) return no('order', 'That order isn’t to this supplier.');
		}
		if (v.subrentalId !== null
			&& !(await ctx.db.get(`SELECT 1 AS x FROM ${SR} WHERE id = ? AND supplier_id = ?`, v.subrentalId, v.supplierId ?? 0))) return no('sub', 'That subrental isn’t from this supplier.');
		const twin = v.number ? (await billsWhere(ctx, `b.supplier_id = ? AND lower(b.number) = ? AND b.status <> 'void' AND b.id <> ?`, [v.supplierId!, v.number.toLowerCase(), id ?? 0]))[0] : undefined;
		if (twin) return no('number', `${billName(twin)} from ${twin.supplier} is here already (${BILL_WORDS[twin.status].toLowerCase()}).`);
		const cols = [v.supplierId, v.number, v.what, v.orderId, v.subrentalId, v.billedOn, due, v.net, v.tax];
		if (id === null) id = Number((await ctx.db.run(
			`INSERT INTO ${BI} (supplier_id, number, what, order_id, subrental_id, billed_on, due_on, net_cents, tax_cents, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ...cols, ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid);
		else await ctx.db.run(`UPDATE ${BI} SET supplier_id = ?, number = ?, what = ?, order_id = ?, subrental_id = ?, billed_on = ?, due_on = ?, net_cents = ?, tax_cents = ? WHERE id = ?`, ...cols, id);
		await ctx.core.audit(was ? 'supply_bill_changed' : 'supply_bill_added', 'bill', id, facts((await billOf(ctx, id))!));
		return { ok: true as const, id };
	});
}
/** Says it is right: from now on it is to pay and can't change. */
export async function approveBill(ctx: Ctx, id: number): Promise<{ ok: boolean; message: string }> {
	const b = await billOf(ctx, id);
	if (!b) return { ok: false, message: 'That bill isn’t here.' };
	const r = await ctx.db.run(`UPDATE ${BI} SET status = 'open', approved_at = ?, approved_by = ? WHERE id = ? AND status = 'draft'`, ctx.now.toISOString(), ctx.staffId, id);
	if (!r.changes) return { ok: false, message: `It is ${BILL_WORDS[b.status].toLowerCase()} already.` };
	await ctx.core.audit('supply_bill_approved', 'bill', id, facts(b));
	return { ok: true, message: `${billName(b)} is approved: ${money(billTotal(b), cur(ctx.settings))} to pay by ${day(`${b.due_on}T12:00:00Z`, 'UTC')}.` };
}
/** Writes down money paid on it, all that is left or a part; never more than is left. */
export async function payBill(ctx: Ctx, id: number, v: { cents: number | null; paidOn: string; how: string }): Promise<{ ok: boolean; message: string; field?: string }> {
	const c = cur(ctx.settings);
	return ctx.core.transaction(async () => {
		const b = await billOf(ctx, id);
		if (!b) return { ok: false, message: 'That bill isn’t here.' };
		if (b.status !== 'open') return { ok: false, message: b.status === 'draft' ? 'Approve it first.' : `It is ${BILL_WORDS[b.status].toLowerCase()} already.` };
		if (!isDay(v.paidOn)) return { ok: false, field: 'paid_on', message: 'Choose the day it was paid.' };
		if (v.paidOn > toDay(ctx.now, ctx.zone)) return { ok: false, field: 'paid_on', message: 'That day is still to come. Write it down once it is paid.' };
		const rest = billRest(b), cents = v.cents ?? rest;
		if (cents <= 0) return { ok: false, field: 'amount', message: 'Type what was paid, like 150.00.' };
		if (cents > rest) return { ok: false, field: 'amount', message: `Only ${money(rest, c)} is left to pay.` };
		await ctx.db.run(`INSERT INTO ${BP} (bill_id, cents, paid_on, how, at, staff_id) VALUES (?, ?, ?, ?, ?, ?)`, id, cents, v.paidOn, v.how, ctx.now.toISOString(), ctx.staffId);
		if (cents < rest) {
			await ctx.core.audit('supply_bill_part_paid', 'bill', id, { ...facts(b), paid: cents });
			return { ok: true, message: `${money(cents, c)} written down. ${money(rest - cents, c)} is left.` };
		}
		await ctx.db.run(`UPDATE ${BI} SET status = 'paid', paid_at = ? WHERE id = ?`, ctx.now.toISOString(), id);
		await ctx.core.audit('supply_bill_paid', 'bill', id, facts(b));
		const settled = b.order_id ? await settleOrder(ctx, Number(b.order_id)) : false;
		return { ok: true, message: `${billName(b)} is paid.${settled ? ` ${b.order_no} is marked paid too.` : ''}` };
	});
}
/** Marks an order paid once every bill for it is and no gear is still to come. */
export async function settleOrder(ctx: Ctx, orderId: number): Promise<boolean> {
	const o = await ctx.db.get<{ status: string }>(`SELECT status FROM ${PO} WHERE id = ?`, orderId), bills = await billsWhere(ctx, `b.order_id = ? AND b.status <> 'void'`, [orderId]);
	if (!o || !bills.length || bills.some((b) => b.status !== 'paid')) return false;
	const coming = await ctx.db.get(`SELECT 1 AS x FROM ${PL} WHERE order_id = ? AND model_id IS NOT NULL AND received = 0`, orderId);
	return o.status === 'received' || (o.status === 'sent' && !coming) ? (await moveOrder(ctx, orderId, 'pay')).ok : false;
}
/** Sets one aside for good, with why: it stays to be read, and what was paid on it is still written there. */
export async function voidBill(ctx: Ctx, id: number, why: string): Promise<{ ok: boolean; message: string; field?: string }> {
	const b = await billOf(ctx, id);
	if (!b) return { ok: false, message: 'That bill isn’t here.' };
	if (b.status === 'draft') return { ok: false, message: 'A draft is deleted, not voided.' };
	if (!why) return { ok: false, field: 'why', message: 'Say why, for whoever reads this next year.' };
	const r = await ctx.db.run(`UPDATE ${BI} SET status = 'void', void_at = ?, void_why = ? WHERE id = ? AND status IN ('open', 'paid')`, ctx.now.toISOString(), why, id);
	if (!r.changes) return { ok: false, message: 'It is void already.' };
	await ctx.core.audit('supply_bill_voided', 'bill', id, facts(b));
	return { ok: true, message: `${billName(b)} is void.${b.paid_cents ? ` ${money(b.paid_cents, cur(ctx.settings))} was paid on it: ask for that back.` : ''}` };
}
/** Deletes a draft. */
export async function deleteBill(ctx: Ctx, id: number): Promise<{ ok: boolean; message: string }> {
	const b = await billOf(ctx, id);
	if (!b) return { ok: false, message: 'That bill isn’t here.' };
	const r = await ctx.db.run(`DELETE FROM ${BI} WHERE id = ? AND status = 'draft'`, id);
	if (!r.changes) return { ok: false, message: 'Only a draft can be deleted. Void this one instead.' };
	await ctx.core.audit('supply_bill_deleted', 'bill', id, facts(b));
	return { ok: true, message: `${billName(b)} is deleted.` };
}

/** Bills whose day is near: the event, the bell and, if on, an email, once for each day a bill is due. */
export async function sayBillsDue(ctx: Ctx): Promise<number> {
	const until = toDay(new Date(ctx.now.getTime() + Number(ctx.settings.bill_days ?? 3) * 86_400_000), ctx.zone);
	let said = 0;
	const due = await billsWhere(ctx, `b.status = 'open' AND b.due_on <= ? AND (b.told IS NULL OR b.told <> b.due_on)`, [until]);
	const admins = due.length ? await ctx.db.all<{ email: string }>(`SELECT email FROM staff WHERE role = 'admin' AND removed_at IS NULL`) : [];
	for (const b of due) {
		const amount = money(billRest(b), cur(ctx.settings)), by = day(`${b.due_on}T12:00:00Z`, 'UTC');
		const r = await ctx.core.autoEmail(`${ID}.bill_due`, {
			to: admins.map((a) => a.email), once: `${b.id}:${b.due_on}`, kind: 'supply_bill_due', about: { entity: 'bill', id: b.id }, data: facts(b),
			values: { bill: billName(b), supplier: b.supplier, amount, day: by, link: ctx.core.origin() ? `${ctx.core.origin()}/admin/p/${ID}/bill?id=${b.id}` : '' }
		});
		if (r.did === 'refused' || r.did === 'unknown') continue;
		await ctx.core.notify?.({ role: 'admin', title: `${billName(b)} from ${b.supplier}: ${amount} by ${by}`.slice(0, 140), href: `/p/${ID}/bill?id=${b.id}`, kind: `${ID}.bill_due` });
		await ctx.db.run(`UPDATE ${BI} SET told = due_on WHERE id = ?`, b.id);
		said++;
	}
	return said;
}

// ---- Pages ----

const KEYS = ['supplier', 'number', 'what', 'billed_on', 'due_on', 'net', 'tax', 'order', 'sub'];
const said = (f: FormData): BillIn => ({
	supplierId: intOf(f, 'supplier'), number: str(f, 'number', 60), what: str(f, 'what', 300), billedOn: str(f, 'billed_on', 10), dueOn: str(f, 'due_on', 10), net: parseMoney(str(f, 'net', 20)),
	tax: str(f, 'tax', 20) ? parseMoney(str(f, 'tax', 20)) : 0, orderId: intOf(f, 'order'), subrentalId: intOf(f, 'sub')
});
/** A bill's columns under the names of its form's boxes: the API changes only what it is sent. */
export const formOf = (b: Bill): Record<string, unknown> => ({
	supplier: b.supplier_id, number: b.number, what: b.what, billed_on: b.billed_on, due_on: b.due_on, net: (b.net_cents / 100).toFixed(2), tax: (b.tax_cents / 100).toFixed(2), order: b.order_id, sub: b.subrental_id
});
async function boxes(ctx: PageContext, v: Record<string, unknown>): Promise<FieldBlock[]> {
	const sups = await suppliersList(ctx.db), c = cur(ctx.settings), val = (k: string) => (v[k] ?? undefined) as string | number | undefined;
	const orders = await ctx.db.all<{ id: number; number: string; name: string }>(
		`SELECT o.id, o.number, s.name FROM ${PO} o JOIN ${SU} s ON s.id = o.supplier_id WHERE o.status IN ('sent', 'received', 'paid') OR o.id = ? ORDER BY o.id DESC LIMIT 200`,
		Number(v.order ?? 0)
	);
	const known = sups.some((s) => s.id === v.supplier) || !v.supplier ? [] : [{ value: Number(v.supplier), label: 'A supplier no longer in use' }];
	return [
		{
			name: 'supplier', label: 'Supplier', type: 'select', required: true, search: sups.length > 10, value: val('supplier'),
			options: [...sups.map((s) => ({ value: s.id, label: s.name })), ...known]
		},
		{ name: 'number', label: 'Its number', type: 'text', max: 60, value: val('number'), hint: 'As the supplier printed it. The same one can’t be written down twice.' },
		{ name: 'billed_on', label: 'Date on it', type: 'date', required: true, value: val('billed_on') ?? toDay(ctx.now, ctx.zone) },
		{ name: 'due_on', label: 'Pay by', type: 'date', value: val('due_on'), hint: 'Leave blank to go by the supplier’s terms.' },
		{ name: 'net', label: `Before tax (${c})`, type: 'text', required: true, value: val('net') }, { name: 'tax', label: `Tax (${c})`, type: 'text', value: val('tax') },
		{ name: 'what', label: 'What for', type: 'text', max: 300, value: val('what') },
		{
			name: 'order', label: 'For the purchase order', type: 'select', search: orders.length > 10, value: val('order') ?? '',
			options: [{ value: '', label: 'None' }, ...orders.map((o) => ({ value: o.id, label: `${o.number}, ${o.name}` }))]
		},
		...(v.sub ? [{ name: 'sub', label: '', type: 'hidden' as const, value: Number(v.sub) }] : [])
	];
}
const VIEWS = { open: 'To pay', draft: 'Drafts', paid: 'Paid', all: 'All' } as const;
const hidden = (id: number): FieldBlock[] => [{ name: 'id', label: '', type: 'hidden', value: id }];

export const billsPage: PluginPage = {
	async load(ctx) {
		const asked = ctx.url.searchParams.get('show') ?? '', view = (Object.hasOwn(VIEWS, asked) ? asked : 'open') as keyof typeof VIEWS, c = cur(ctx.settings), today = toDay(ctx.now, ctx.zone);
		const sup = intOf(ctx.url.searchParams, 'supplier'),
			rows = await billsWhere(
				ctx, `${view === 'all' ? '1 = 1' : 'b.status = ?'}${sup ? ' AND b.supplier_id = ?' : ''}`,
				[...(view === 'all' ? [] : [view]), ...(sup ? [sup] : [])],
				view === 'open' || view === 'draft' ? undefined : 'b.billed_on DESC, b.id DESC'
			);
		const open = view === 'open' ? rows : await billsWhere(ctx, `b.status = 'open'${sup ? ' AND b.supplier_id = ?' : ''}`, sup ? [sup] : []), late = open.filter((b) => b.due_on < today);
		const sum = (l: Bill[]) => money(l.reduce((n, b) => n + billRest(b), 0), c);
		return {
			title: 'Bills', intro: 'What suppliers billed you: write it down, approve it, and say when it is paid. No money moves from here.',
			blocks: [
				tabs('bills'), { type: 'links', head: true, items: [{ label: 'Write a bill down', href: `/p/${ID}/add-bill${sup ? `?supplier=${sup}` : ''}`, primary: true }] },
				...(open.length
					? [{
						type: 'stats' as const,
						items: [{ label: 'To pay', value: sum(open) }, ...(late.length ? [{ label: 'Late', value: sum(late), hint: `${late.length} ${late.length === 1 ? 'bill' : 'bills'}` }] : [])]
					}]
					: []),
				{
					type: 'links', style: 'choices', label: 'Which',
					items: (Object.keys(VIEWS) as Array<keyof typeof VIEWS>).map((k) =>
						({ label: VIEWS[k], href: `${BILLS}?show=${k}${sup ? `&supplier=${sup}` : ''}`, ...(k === view ? { current: true } : {}) }))
				},
				{
					type: 'table', caption: 'Bills', columns: ['Bill', 'Supplier', 'Pay by', 'Total', 'Left', 'Status'], tags: [1], figures: [3, 4], empty: view === 'open' ? 'Nothing to pay.' : 'None.',
					rows: rows.map((b) => ({ cells: [
						{
							text: b.number || `#${b.id}`, href: `/p/${ID}/bill?id=${b.id}`, ...(b.what ? { note: b.what } : {})
						}, b.supplier, `${day(`${b.due_on}T12:00:00Z`, 'UTC')}${b.status === 'open' && b.due_on < today ? ', late' : ''}`,
						money(billTotal(b), c), money(billRest(b), c), { text: BILL_WORDS[b.status], tone: TONE[b.status] }
					] }))
				}
			]
		};
	}
};
export const addBillPage: PluginPage = {
	async load(ctx) {
		const q = ctx.url.searchParams, order = intOf(q, 'order'), sub = intOf(q, 'sub'), v: Record<string, unknown> = { supplier: intOf(q, 'supplier') ?? undefined };
		if (order) {
			const o = await ctx.db.get<{ id: number; supplier_id: number; tax_bp: number; number: string }>(`SELECT id, supplier_id, tax_bp, number FROM ${PO} WHERE id = ?`, order);
			if (o) { const t = await orderTotals(ctx.db, o); Object.assign(v, { order, supplier: Number(o.supplier_id), net: (t.subtotal / 100).toFixed(2), tax: (t.tax / 100).toFixed(2) }); }
		} else if (sub) {
			const r = await ctx.db.get<{ supplier_id: number; cost_cents: number }>(`SELECT supplier_id, cost_cents FROM ${SR} WHERE id = ?`, sub);
			if (r) Object.assign(v, { sub, supplier: Number(r.supplier_id), net: (Number(r.cost_cents) / 100).toFixed(2), what: `Subrental ${subNumber(sub)}` });
		}
		const none = !(await suppliersList(ctx.db)).length;
		return {
			title: 'Write a bill down', up: { label: 'Bills', href: BILLS },
			blocks: none
				? [{ type: 'notice', tone: 'info', title: 'Add a supplier first', action: { label: 'Add a supplier', href: `/p/${ID}/suppliers#add` } }]
				: [{ type: 'form', action: 'add', submit: 'Save it', fields: await boxes(ctx, v) }]
		};
	},
	actions: {
		async add(ctx) {
			const r = await saveBill(ctx, null, said(ctx.form));
			return r.ok ? { redirect: `/p/${ID}/bill?id=${r.id}&saved=1` } : refuse(r.message, r.field || undefined, kept(ctx.form, KEYS));
		}
	}
};
export const billPage: PluginPage = {
	record: { kind: 'bill', name: 'A supplier’s bill', named: numbered('p_supply_bills', 'Bill') },
	adminActions: ['approve', 'pay', 'void'],
	async load(ctx) {
		const b = await billOf(ctx, intOf(ctx.url.searchParams, 'id') ?? 0), c = cur(ctx.settings);
		if (!b) return { title: 'No such bill', up: { label: 'Bills', href: BILLS }, blocks: [{ type: 'text', text: 'It isn’t here. A deleted draft leaves nothing behind.' }] };
		const paid = await ctx.db.all<{ cents: number; paid_on: string; how: string }>(`SELECT cents, paid_on, how FROM ${BP} WHERE bill_id = ? ORDER BY paid_on, id`, b.id),
			d = (x: string) => day(`${x}T12:00:00Z`, 'UTC'),
			admin = ctx.staffRole === 'admin';
		const blocks: Block[] = [
			...(ctx.url.searchParams.has('saved')
				? [{
					type: 'notice' as const, tone: 'ok' as const, title: b.status === 'draft' ? 'Saved as a draft.' : 'Saved.',
					...(b.status === 'draft' ? { text: 'An administrator approves it, then it is to pay.' } : {})
				}]
				: []),
			{ type: 'facts', items: [
				{ label: 'Status', value: BILL_WORDS[b.status] }, { label: 'Supplier', value: b.supplier }, { label: 'Date on it', value: d(b.billed_on) },
				{
					label: 'Pay by', value: d(b.due_on), ...(b.status === 'open' && b.due_on < toDay(ctx.now, ctx.zone) ? { flagged: true } : {})
				}, { label: 'Before tax', value: money(b.net_cents, c) }, { label: 'Tax', value: money(b.tax_cents, c) },
				{ label: 'Total', value: money(billTotal(b), c) }, ...(b.paid_cents && b.status !== 'void'
					? [{ label: 'Left to pay', value: money(billRest(b), c) }]
					: []), ...(b.void_why ? [{ label: 'Void because', value: b.void_why }] : [])
			] },
			...(b.what ? [{ type: 'text' as const, text: b.what }] : []),
			{ type: 'links', style: 'plain', items: [
				...(b.file_name
					? [{ label: `Open their paper (${b.file_name})`, href: `/p/${ID}/files/bill?id=${b.id}` }]
					: []), { label: `Supplier: ${b.supplier}`, href: `/p/${ID}/supplier?id=${b.supplier_id}` },
				...(b.order_id ? [{ label: `Purchase order ${b.order_no}`, href: `/p/${ID}/order?id=${b.order_id}` }] : []), ...(b.subrental_id
					? [{ label: `Subrental ${subNumber(Number(b.subrental_id))}`, href: `/p/${ID}/subrental?id=${b.subrental_id}` }]
					: [])
			] },
			...(paid.length
				? [{ type: 'table' as const, caption: 'Paid', columns: ['Day', 'Amount', 'How'], figures: [1], rows: paid.map((p) => ({ cells: [d(p.paid_on), money(Number(p.cents), c), p.how || '—'] })) }]
				: [])
		];
		if (b.status === 'draft') {
			if (admin) blocks.push({ type: 'form', action: 'approve', submit: 'Approve it: it is right', fields: hidden(b.id) });
			blocks.push({ type: 'fold', id: 'change', title: 'Change it', blocks: [{ type: 'form', action: 'save', submit: 'Save', fields: [...hidden(b.id), ...(await boxes(ctx, formOf(b)))] }] });
		}
		if (b.status === 'open' && admin) blocks.push({ type: 'form', action: 'pay', title: 'It was paid', submit: 'Write it down', fields: [
			...hidden(b.id), {
				name: 'amount', label: `How much (${c})`, type: 'text', required: true, value: (billRest(b) / 100).toFixed(2)
			}, { name: 'paid_on', label: 'On', type: 'date', required: true, value: toDay(ctx.now, ctx.zone) },
			{ name: 'how', label: 'How', type: 'text', max: 100, suggest: ['Bank transfer', 'Card', 'Check', 'Cash'] }
		] });
		if (b.status !== 'void') blocks.push({
			type: 'fold', id: 'paper', title: b.file_name ? 'Replace their paper' : 'Add their paper', note: 'PDF, JPEG or PNG',
			blocks: [{
				type: 'form', action: 'paper', submit: 'Add it',
				fields: [...hidden(b.id), { name: 'file', label: 'The file', type: 'file', accept: 'application/pdf,image/jpeg,image/png', required: true, hint: 'Up to 5 MB.' }]
			}]
		});
		if (b.status === 'draft') blocks.push({
			type: 'fold', id: 'remove', title: 'Delete it',
			blocks: [{ type: 'form', action: 'remove', submit: 'Delete the draft', tone: 'danger', fields: hidden(b.id) }]
		});
		if ((b.status === 'open' || b.status === 'paid') && admin) blocks.push({
			type: 'fold', id: 'void', title: 'Void it', note: 'It was wrong, or was replaced',
			blocks: [{ type: 'form', action: 'void', submit: 'Void the bill', tone: 'danger', fields: [...hidden(b.id), { name: 'why', label: 'Why', type: 'text', required: true, max: 200 }] }]
		});
		return { title: billName(b), up: { label: 'Bills', href: BILLS }, blocks };
	},
	actions: {
		async save(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, r = await saveBill(ctx, id, said(ctx.form));
			return r.ok ? { redirect: `/p/${ID}/bill?id=${id}&saved=1` } : refuse(r.message, r.field || undefined, kept(ctx.form, KEYS));
		},
		approve: (ctx) => approveBill(ctx, intOf(ctx.form, 'id') ?? 0),
		async pay(ctx) {
			const typed = str(ctx.form, 'amount', 20), cents = typed ? parseMoney(typed) : null;
			if (typed && cents === null) return refuse('Type what was paid, like 150.00.', 'amount', kept(ctx.form, ['amount', 'paid_on', 'how']));
			const r = await payBill(ctx, intOf(ctx.form, 'id') ?? 0, { cents, paidOn: str(ctx.form, 'paid_on', 10) || toDay(ctx.now, ctx.zone), how: str(ctx.form, 'how', 100) });
			return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['amount', 'paid_on', 'how']));
		},
		async void(ctx) { const r = await voidBill(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'why', 200)); return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['why'])); },
		async remove(ctx) { const r = await deleteBill(ctx, intOf(ctx.form, 'id') ?? 0); return r.ok ? { redirect: `${BILLS}?show=draft` } : r; },
		async paper(ctx) {
			const f = ctx.form.get('file'), id = intOf(ctx.form, 'id') ?? 0, b = await billOf(ctx, id);
			if (!b || b.status === 'void') return { ok: false, message: 'That bill isn’t here.' };
			if (!(f instanceof File) || !f.size) return refuse('Choose the file.', 'file');
			if (f.size > DOC_MAX) return refuse('That file is over 5 MB.', 'file');
			const bytes = new Uint8Array(await f.arrayBuffer()), type = sniffDoc(bytes);
			if (!type) return refuse(wrongKind(bytes, 'Add a PDF, JPEG or PNG.'), 'file');
			await ctx.db.run(`UPDATE ${BI} SET file_name = ?, file_type = ?, file_b64 = ? WHERE id = ?`, f.name.slice(0, 120), type, Buffer.from(bytes).toString('base64'), id);
			await ctx.core.audit('supply_bill_paper_added', 'bill', id, {});
			return { ok: true, message: 'Their paper is with the bill.' };
		}
	}
};
/** Their paper, as it was added. */
export async function billFile(ctx: PageContext): Promise<PluginFileOut> {
	const f = await ctx.db.get<{ file_name: string | null; file_type: string; file_b64: string }>(
		`SELECT file_name, file_type, file_b64 FROM ${BI} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0
	);
	if (!f?.file_name) return { filename: 'no-paper.txt', type: 'text/plain', body: '', missing: 'That bill has no paper with it.' };
	return { filename: f.file_name.replace(/[^\w.\- ]/g, '') || 'bill', type: f.file_type as 'application/pdf', body: Buffer.from(f.file_b64, 'base64') };
}
