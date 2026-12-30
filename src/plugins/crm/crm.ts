// The CRM's pure half: reading forms, CSV in and out, the timeline's order. Nothing here touches the database.
import { isEmailAddress } from '../../lib/email-address.ts';
import { formatMoney } from '../../lib/money.ts';

export const LIMITS = { name: 120, address: 500, tax: 60, phone: 40, email: 200, website: 200, role: 120, notes: 4000, note: 2000 } as const;

export interface CompanyInput { name: string; address: string; tax_id: string; phone: string; email: string; website: string; notes: string }
export interface ContactInput { name: string; role: string; phone: string; email: string; notes: string; company_id: number | null; borrower_id: number | null }
export type Read<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string>; values: Record<string, string> };

const get = (f: FormData, k: string) => String(f.get(k) ?? '').replace(/\r\n?/g, '\n').trim();
const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();
const PHONE = /^[0-9+().\-\s/x#*]*$/i;

/** An address people type as a website: "acme.com" becomes https://acme.com; anything but http(s) is refused. */
export function cleanWebsite(v: string): string | null {
	const t = v.trim();
	if (!t) return '';
	const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
	try {
		const u = new URL(withScheme);
		if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
		if (!u.hostname.includes('.') || /\s/.test(t)) return null;
		return u.toString().replace(/\/$/, '');
	} catch {
		return null;
	}
}

function check(errors: Record<string, string>, key: string, value: string, max: number, label: string) {
	if (value.length > max) errors[key] = `${label} is ${value.length} characters; the most is ${max}.`;
}

function contactBits(f: FormData, errors: Record<string, string>) {
	const phone = oneLine(get(f, 'phone'));
	const email = get(f, 'email').toLowerCase();
	check(errors, 'phone', phone, LIMITS.phone, 'The phone number');
	if (phone && !PHONE.test(phone)) errors.phone = 'Write a phone number with digits, spaces and + ( ) - only.';
	check(errors, 'email', email, LIMITS.email, 'The email address');
	if (email && !isEmailAddress(email)) errors.email = 'That doesn’t look like an email address (name@example.com).';
	return { phone, email };
}

export function readCompany(f: FormData): Read<CompanyInput> {
	const errors: Record<string, string> = {};
	const name = oneLine(get(f, 'name'));
	const address = get(f, 'address');
	const tax_id = oneLine(get(f, 'tax_id'));
	const notes = get(f, 'notes');
	const site = get(f, 'website');
	if (!name) errors.name = 'Write the company’s name.';
	check(errors, 'name', name, LIMITS.name, 'The name');
	check(errors, 'address', address, LIMITS.address, 'The address');
	if (address.split('\n').length > 6) errors.address = 'Use at most 6 lines for the address.';
	check(errors, 'tax_id', tax_id, LIMITS.tax, 'The tax ID');
	check(errors, 'notes', notes, LIMITS.notes, 'The notes');
	const { phone, email } = contactBits(f, errors);
	const website = cleanWebsite(site);
	if (website === null) errors.website = 'Write a website address, like example.com or https://example.com.';
	else check(errors, 'website', website, LIMITS.website, 'The website');
	if (Object.keys(errors).length) return { ok: false, errors, values: { name, address, tax_id, phone, email, website: site, notes } };
	return { ok: true, value: { name, address: address.split('\n').map((l) => l.trim()).filter(Boolean).join('\n'), tax_id, phone, email, website: website ?? '', notes } };
}

const idOrNull = (v: string): number | null | 'bad' => (v === '' ? null : /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : 'bad');

export function readContact(f: FormData): Read<ContactInput> {
	const errors: Record<string, string> = {};
	const name = oneLine(get(f, 'name'));
	const role = oneLine(get(f, 'role'));
	const notes = get(f, 'notes');
	if (!name) errors.name = 'Write the person’s name.';
	check(errors, 'name', name, LIMITS.name, 'The name');
	check(errors, 'role', role, LIMITS.role, 'The role');
	check(errors, 'notes', notes, LIMITS.notes, 'The notes');
	const { phone, email } = contactBits(f, errors);
	const company = idOrNull(get(f, 'company'));
	const borrower = idOrNull(get(f, 'borrower'));
	if (company === 'bad') errors.company = 'Choose a company from the list, or none.';
	if (borrower === 'bad') errors.borrower = 'Choose someone from the list, or nobody.';
	if (Object.keys(errors).length) return { ok: false, errors, values: { name, role, phone, email, notes, company: get(f, 'company'), borrower: get(f, 'borrower') } };
	return { ok: true, value: { name, role, phone, email, notes, company_id: company as number | null, borrower_id: borrower as number | null } };
}

// ---------- CSV ----------

/** One CSV cell, guarded against formulas: the same rule as every sheet's (src/lib/sheets.ts). */
import { csvCell } from '../../lib/sheets.ts';
export { csvCell };
/** What was written with csvCell, read back: a guarded value (a formula, a dash that isn't a number, or one that
 *  already started with a guard quote) loses the one quote csvCell added. */
export const fromCsvCell = (t: string) => (/^'[=+\-@\t\r']/.test(t) ? t.slice(1) : t);
export const csvOf = (header: string[], rows: Array<Array<string | number | null | undefined>>) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** Rows of cells from CSV text: quotes, doubled quotes, CRLF, a BOM, and a tab or semicolon file (pasted from a
 *  spreadsheet) as well as commas. Empty rows are dropped. */
export function parseCsv(text: string): string[][] {
	const s = text.replace(/^\ufeff/, '');
	const first = s.split(/\r?\n/, 1)[0] ?? '';
	const sep = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quoted) {
			if (c === '"' && s[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (c === '"') quoted = false;
			else cell += c;
		} else if (c === '"' && cell === '') quoted = true;
		else if (c === sep) {
			row.push(cell);
			cell = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && s[i + 1] === '\n') i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else cell += c;
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export const COMPANY_COLUMNS = ['name', 'address', 'tax_id', 'phone', 'email', 'website', 'notes'] as const;
export const CONTACT_COLUMNS = ['name', 'role', 'company', 'phone', 'email', 'notes', 'borrower_email'] as const;
const ALIASES: Record<string, string> = {
	'company name': 'name', company_name: 'name', organization: 'name', 'tax id': 'tax_id', 'tax number': 'tax_id', ein: 'tax_id', vat: 'tax_id',
	'billing address': 'address', telephone: 'phone', 'phone number': 'phone', mobile: 'phone', 'e-mail': 'email', 'email address': 'email', web: 'website', url: 'website',
	title: 'role', 'job title': 'role', position: 'role', 'full name': 'name', note: 'notes', 'borrower email': 'borrower_email'
};
const key = (h: string) => {
	const k = h.trim().toLowerCase().replace(/\s+/g, ' ');
	return ALIASES[k] ?? k.replace(/ /g, '_');
};

export interface SheetRow { line: number; cells: Record<string, string> }
/** The rows of a pasted file, by column name. The first row is the header; columns we don't know are listed. */
export function readSheet(text: string, columns: readonly string[]): { rows: SheetRow[]; unknown: string[]; problem: string | null } {
	const all = parseCsv(text);
	if (!all.length) return { rows: [], unknown: [], problem: 'There is nothing to import. Paste the file, with its header row first.' };
	const head = all[0].map(key);
	if (!head.includes('name')) return { rows: [], unknown: [], problem: 'The first row must be the header, with a “name” column.' };
	const unknown = head.filter((h) => h && !columns.includes(h));
	const rows = all.slice(1).map((r, i) => {
		const cells: Record<string, string> = {};
		head.forEach((h, j) => {
			if (columns.includes(h)) cells[h] = fromCsvCell(String(r[j] ?? '')).trim();
		});
		return { line: i + 2, cells };
	});
	return { rows, unknown, problem: null };
}

/** A sheet row as a form, so it is read by the same rules as the page's form. */
export function rowForm(cells: Record<string, string>): FormData {
	const f = new FormData();
	for (const [k, v] of Object.entries(cells)) f.set(k, k === 'address' ? v.replace(/\\n/g, '\n') : v);
	return f;
}

// ---------- the timeline ----------

export interface TimelineItem { at: string; kind: 'booking' | 'invoice' | 'payment' | 'note'; text: string; href?: string; who?: string }
const KIND_ORDER = { note: 0, payment: 1, invoice: 2, booking: 3 };
/** Newest first; on the same moment a note, then a payment, an invoice, a booking. */
export const inOrder = (items: TimelineItem[]) => [...items].sort((a, b) => (a.at === b.at ? KIND_ORDER[a.kind] - KIND_ORDER[b.kind] : a.at < b.at ? 1 : -1));

export const money = formatMoney;

/** "%" and "_" typed in a search are letters, not wildcards. */
export const likeOf = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const PAID_HOW: Record<string, string> = { stripe: 'Stripe', paypal: 'PayPal', cash: 'Cash', check: 'Check', card: 'Card at the counter', other: 'Other' };
/** A payment's line on the timeline; a refund (a credit note's negative payment) reads as one. */
export function paymentLine(p: { amount_cents: number; currency: string; provider: string; number: string | null; invoice_id: number }): string {
	const on = `on invoice ${p.number ?? p.invoice_id}`;
	if (p.provider === 'refund' || p.amount_cents < 0) return `Refund of ${money(Math.abs(p.amount_cents), p.currency)} ${on}`;
	return `Payment of ${money(p.amount_cents, p.currency)} ${on} • ${PAID_HOW[p.provider] ?? p.provider}`;
}
