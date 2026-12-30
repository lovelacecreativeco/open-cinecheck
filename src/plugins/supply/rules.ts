// Suppliers, subrentals and purchase orders: the pure half (no database, no clock). Unit-tested in
// tests/unit/supply.test.ts. Money is whole cents everywhere; one function (poTotals) gives a purchase order's lines
// and totals to its page, its PDF and the tests alike.
import { isEmailAddress } from '../../lib/email-address.ts';
import { formatMoney, parseMoney as readMoney } from '../../lib/money.ts';

// ---- Money ----

/** Typed money ("1,250.50", "$1250.5", "12,50") as whole cents through the shared parser; null for anything else
 *  (negative, more than two decimals, 100 million or more). */
export const parseMoney = (v: string): number | null => readMoney(v, 9_999_999_999);
export const money = formatMoney;
/** The currency suppliers are paid in: the program's, or dollars until one is chosen. */
export const cur = (s: Record<string, unknown>) => (/^[A-Z]{3}$/.test(String(s.currency ?? '')) ? String(s.currency) : 'USD');

// ---- Purchase orders ----

export type PoStatus = 'draft' | 'sent' | 'received' | 'paid' | 'cancelled';
export const PO_STATUS_WORDS: Record<PoStatus, string> = { draft: 'Draft', sent: 'Sent', received: 'Received', paid: 'Paid', cancelled: 'Cancelled' };
export const PO_TONE: Record<PoStatus, 'ok' | 'warn' | 'info' | 'danger'> = { draft: 'info', sent: 'warn', received: 'ok', paid: 'ok', cancelled: 'danger' };

export interface PoLineIn { qty: number; unitCents: number }
/** A line's amount, every line's amount, the subtotal, the tax (basis points: 825 is 8.25%) and the total. */
export function poTotals(lines: PoLineIn[], taxBp = 0): { amounts: number[]; subtotal: number; tax: number; total: number } {
	const amounts = lines.map((l) => Math.max(0, Math.round(l.qty)) * Math.max(0, Math.round(l.unitCents)));
	const subtotal = amounts.reduce((n, a) => n + a, 0);
	const tax = Math.round((subtotal * Math.max(0, Math.min(10_000, Math.round(taxBp)))) / 10_000);
	return { amounts, subtotal, tax, total: subtotal + tax };
}

export type PoAction = 'send' | 'receive' | 'pay' | 'cancel' | 'edit' | 'approve' | 'reopen' | 'close';
/** What a purchase order in this status may do next. Receiving is only for an order with gear still to come in;
 *  paying is for one that was sent (a service, a subrental's bill) or received. `approved`: an administrator said yes to
 *  it, and its lines are locked until it is opened again; `needsYes`: nothing is sent or taken in before that; `came`:
 *  part of its gear is in the catalog. */
export function decidePo(
	status: PoStatus, action: PoAction, f: { lines: number; gearToReceive: number; approved?: boolean; needsYes?: boolean; came?: boolean }
): { ok: true; to: PoStatus } | { ok: false; message: string } {
	const no = (message: string) => ({ ok: false as const, message });
	const waits = !!f.needsYes && !f.approved && status === 'draft';
	switch (action) {
		case 'approve':
			if (status !== 'draft' || f.approved) return no(f.approved ? 'It is approved already.' : 'Only a draft is approved.');
			return f.lines > 0 ? { ok: true, to: 'draft' } : no('Add at least one line before approving it.');
		case 'reopen':
			return status === 'draft' && f.approved ? { ok: true, to: 'draft' } : no('Only an approved draft can be opened again.');
		case 'close':
			return status === 'sent' && f.came ? { ok: true, to: 'received' } : no('Only an order of which part came can be closed.');
		case 'edit':
			if (status === 'draft' && f.approved) return no('This order is approved, so its lines can’t change. Open it again first.');
			return status === 'draft' ? { ok: true, to: 'draft' } : no(`This order is ${PO_STATUS_WORDS[status].toLowerCase()}, so its lines can’t change. Cancel it and make a new one.`);
		case 'send':
			if (status !== 'draft') return no('Only a draft can be marked sent.');
			if (waits) return no('An administrator approves it first.');
			return f.lines > 0 ? { ok: true, to: 'sent' } : no('Add at least one line before sending it.');
		case 'receive':
			if (status !== 'sent' && status !== 'draft') return no(status === 'received' || status === 'paid' ? 'This order was already received.' : 'A cancelled order can’t be received.');
			if (f.lines === 0) return no('Add at least one line before receiving it.');
			if (waits) return no('An administrator approves it first.');
			return f.gearToReceive > 0 ? { ok: true, to: 'received' } : no('Nothing on this order is gear for the catalog. Mark it paid once the bill is settled.');
		case 'pay':
			if (status === 'sent' && f.came) return no('Part of it is still to come. Take the rest in, or say it isn’t coming.');
			return status === 'sent' || status === 'received'
				? { ok: true, to: 'paid' }
				: no(status === 'draft' ? 'Mark it sent (or received) before paid.' : status === 'paid' ? 'It is already paid.' : 'A cancelled order can’t be paid.');
		case 'cancel':
			if (f.came) return no('Part of its gear is in the catalog now. Say the rest isn’t coming instead.');
			return status === 'draft' || status === 'sent'
				? { ok: true, to: 'cancelled' }
				: no(status === 'cancelled' ? 'It is already cancelled.' : 'Received gear is in the catalog now: this order can’t be cancelled.');
	}
}

/** PO-2026-0001, PO-2026-0002…: the next number in a year after the last one used. */
export function nextPoNumber(year: number, last: string | null | undefined): string {
	const m = /^PO-(\d{4})-(\d+)$/.exec(String(last ?? ''));
	const n = m && Number(m[1]) === year ? Number(m[2]) + 1 : 1;
	return `PO-${year}-${String(n).padStart(4, '0')}`;
}

// ---- Subrentals ----

export type SubStatus = 'planned' | 'received' | 'returned' | 'cancelled';
export const SUB_STATUS_WORDS: Record<SubStatus, string> = { planned: 'On its way', received: 'Here', returned: 'Back with the supplier', cancelled: 'Cancelled' };
export const SUB_TONE: Record<SubStatus, 'ok' | 'warn' | 'info' | 'danger'> = { planned: 'info', received: 'ok', returned: 'info', cancelled: 'danger' };
/** A subrental's number, as staff and its labels' notes say it. */
export const subNumber = (id: number) => `SR-${id}`;

export const MAX_SUB_QTY = 200;
export const MAX_SUB_DAYS = 366;

/** A new or changed subrental: how many (1 to 200, and never fewer than already arrived), the dates (the end after
 *  the start, at most a year, and for a new one not ended already) and the cost (whole cents, may be 0). */
export function subrentalProblem(
	f: { qty: number | null; start: Date | null; end: Date | null; costCents: number | null; now: Date; arrived?: number; isNew?: boolean }
): { field: string; message: string } | null {
	if (f.qty === null || !Number.isInteger(f.qty) || f.qty < 1 || f.qty > MAX_SUB_QTY) return { field: 'qty', message: `How many: from 1 to ${MAX_SUB_QTY}.` };
	if (f.arrived && f.qty !== f.arrived) return { field: 'qty', message: `${f.arrived} arrived, each with its own label, so the number can’t change now.` };
	if (!f.start) return { field: 'start', message: 'Choose when it starts (the day and time you have it from).' };
	if (!f.end) return { field: 'end', message: 'Choose when it goes back to the supplier.' };
	if (!(f.end > f.start)) return { field: 'end', message: 'It has to go back after it starts.' };
	if (f.end.getTime() - f.start.getTime() > MAX_SUB_DAYS * 86_400_000) return { field: 'end', message: `A subrental can run at most ${MAX_SUB_DAYS} days.` };
	if (f.isNew && f.end <= f.now) return { field: 'end', message: 'That return to the supplier has already passed.' };
	if (f.costCents === null) return { field: 'cost', message: 'Type the cost as an amount, like 150.00 (0 if it costs nothing).' };
	return null;
}

export type SubAction = 'receive' | 'return' | 'cancel' | 'change';
export function decideSub(status: SubStatus, action: SubAction): { ok: true } | { ok: false; message: string } {
	const ok = { ok: true as const };
	const no = (message: string) => ({ ok: false as const, message });
	if (action === 'receive') return status === 'planned' ? ok : no(status === 'received' ? 'It has already arrived.' : 'It is closed.');
	if (action === 'return') return status === 'received' ? ok : no(status === 'planned' ? 'It hasn’t arrived yet: cancel it instead.' : 'It is closed already.');
	if (action === 'cancel') return status === 'planned' ? ok : no(status === 'received' ? 'It has arrived: return it to the supplier instead.' : 'It is closed already.');
	return status === 'planned' || status === 'received' ? ok : no('It is closed, so it can’t change.');
}

/** Whether a booking's whole time is inside a subrental's dates: only then can its gear go out on it. */
export const inside = (b: { pickup: Date; ret: Date }, w: { start: Date; end: Date }) => b.pickup >= w.start && b.ret <= w.end;

/** How many of a line a booking is short: what it holds, less what is free for it (its own lines left out). */
export const shortBy = (holds: number, free: number) => Math.max(0, Math.round(holds) - Math.max(0, Math.round(free)));

/** The serial numbers typed for arriving items: one per line, blank lines dropped; refused when there are more than
 *  items or a serial is too long. */
export function readSerials(text: string, count: number): { ok: true; serials: string[] } | { ok: false; message: string } {
	const serials = String(text ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
	if (serials.length > count) return { ok: false, message: `${serials.length} serial numbers for ${count} ${count === 1 ? 'item' : 'items'}: one per line, at most one each.` };
	if (serials.some((x) => x.length > 100)) return { ok: false, message: 'A serial number can be at most 100 characters.' };
	return { ok: true, serials };
}

// ---- Costs (for Projects and job results) ----

export interface CostLine { kind: 'subrental'; id: number; bookingId: number; label: string; cents: number; status: SubStatus }
/** A booking's (or several bookings') subrental costs: cancelled ones cost nothing. */
export function costTotal(lines: CostLine[]): number {
	return lines.filter((l) => l.status !== 'cancelled').reduce((n, l) => n + Math.max(0, Math.round(l.cents)), 0);
}

// ---- Suppliers ----

export interface SupplierIn { name: string; contact: string; email: string; phone: string; payDays: number | null; terms: string; companyId: number | null }
export function supplierProblem(v: SupplierIn): { field: string; message: string } | null {
	if (!v.name.trim()) return { field: 'name', message: 'Type the supplier’s name.' };
	if (v.name.length > 120) return { field: 'name', message: 'A name can be at most 120 characters.' };
	if (v.email && !isEmailAddress(v.email)) return { field: 'email', message: 'Type an email address like orders@example.org, or leave it empty.' };
	if (v.phone && !/^[0-9 +().-]{3,40}$/.test(v.phone)) return { field: 'phone', message: 'A phone number can have digits, spaces and + ( ) - . only.' };
	if (v.payDays === null || !Number.isInteger(v.payDays) || v.payDays < 0 || v.payDays > 365) return { field: 'pay_days', message: 'Pay within: a number of days from 0 to 365.' };
	return null;
}
export const payWords = (days: number) => (days === 0 ? 'Pay on receipt' : `Pay within ${days} ${days === 1 ? 'day' : 'days'}`);

/** What a supplier document's first bytes say it is: a PDF, JPEG or PNG, else null (never the browser's word). */
export function sniffDoc(b: Uint8Array): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
	if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	return null;
}
export const DOC_MAX = 5 * 1024 * 1024;
