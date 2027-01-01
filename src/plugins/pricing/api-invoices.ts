// Pricing's own part of the API (opencinecheck.com/docs/developers/api, scope `invoices:read`): two addresses the API plugin answers while both are
// installed, and says aren't here while this one isn't. Totals are the stored ones, worked out by `totals.ts` (the page's
// and the PDF's). Never the pay link's token, a payment's reference or a note.
import { methodsOf } from './cash.ts';
import type { ApiRoute, ApiScope, HookContext } from '../../lib/plugin-api.ts';
import { intParam, listOf, notFound, nullable, ok, oneOf, page, paged, PAGE, S, shape as named, UPDATED } from '../../lib/api-kit.ts';
import { LINE_COLS } from './invoices.ts';
import { shownLine, withParts, type OfGear, type StoredLine } from './line-parts.ts';

const I = 'p_pricing_invoices';
const L = 'p_pricing_lines';
const P = 'p_pricing_payments';
const C = 'p_pricing_credits';
export const API_STATUSES = ['draft', 'open', 'paid', 'void'] as const;

export interface ApiInvoice {
	id: number;
	number: string | null;
	status: (typeof API_STATUSES)[number];
	currency: string;
	borrower_id: number;
	booking_id: number | null;
	created_at: string;
	issued_at: string | null;
	due_on: string | null;
	paid_at: string | null;
	updated_at: string | null;
	subtotal_cents: number;
	tax_cents: number;
	total_cents: number;
	paid_cents: number;
	credited_cents: number;
	owed_cents: number;
	lines: Array<{
		id: number; kind: string; label: string; qty: number; unit_cents: number; amount_cents: number; suggested: boolean; name: string;
		detail: string; codes: string[]; days: number; rate_cents: number; group: string
	}>;
}

interface Row {
	id: number; number: string | null; status: ApiInvoice['status']; currency: string; borrower_id: number; booking_id: number | null;
	created_at: string; issued_at: string | null; due_on: string | null; paid_at: string | null; updated_at: string | null;
	subtotal_cents: number; tax_cents: number; total_cents: number; paid_cents: number; credited_cents: number | null
}
const COLS = 'id, number, status, currency, borrower_id, booking_id, created_at, issued_at, due_on, paid_at, updated_at, subtotal_cents, tax_cents, total_cents, paid_cents, credited_cents';

async function shape(ctx: HookContext, rows: Row[]): Promise<ApiInvoice[]> {
	const ids = rows.map((r) => r.id);
	const ls = ids.length
		? await ctx.db.all<StoredLine & OfGear & { id: number; invoice_id: number; unit_cents: number; proposed: number }>(
				`SELECT invoice_id, ${LINE_COLS} FROM ${L} WHERE invoice_id IN (${ids.map(() => '?').join(', ')}) ORDER BY CASE kind WHEN 'rental' THEN 0 WHEN 'late' THEN 1 WHEN 'discount' THEN 3 ELSE 2 END, sort, id`,
				...ids
			)
		: [];
	// A draft's groups and codes are worked out as it is read, as on its page; any other keeps its own.
	const drafts = new Map<number, Array<(typeof ls)[number]>>();
	for (const r of rows) if (r.status === 'draft') drafts.set(r.id, await withParts(ctx, ls.filter((l) => l.invoice_id === r.id), r.booking_id));
	const linesOf = (r: Row) => drafts.get(r.id) ?? ls.filter((l) => l.invoice_id === r.id);
	return rows.map((r) => ({
		id: r.id, number: r.number, status: r.status, currency: r.currency, borrower_id: r.borrower_id, booking_id: r.booking_id,
		created_at: r.created_at, issued_at: r.issued_at, due_on: r.due_on, paid_at: r.paid_at, updated_at: r.updated_at,
		subtotal_cents: Number(r.subtotal_cents), tax_cents: Number(r.tax_cents), total_cents: Number(r.total_cents), paid_cents: Number(r.paid_cents), credited_cents: Number(r.credited_cents ?? 0),
		owed_cents: r.status === 'void' || r.status === 'draft' ? 0 : Math.max(0, Number(r.total_cents) - Number(r.paid_cents)),
		lines: linesOf(r).map((l) => {
			const s = shownLine(l);
			return {
				id: Number(l.id), kind: l.kind, label: l.label, qty: Number(l.qty), unit_cents: Number(l.unit_cents),
				amount_cents: Number(l.amount_cents), suggested: !!Number(l.proposed), name: s.name, detail: s.detail, codes: s.codes, days: s.days,
				rate_cents: s.rate, group: s.group.name
			};
		})
	}));
}

/** One invoice as its address answers it, for the addresses that change one (page-api.ts). */
export async function invoiceShown(ctx: HookContext, id: number): Promise<Record<string, unknown> & { id: number } | undefined> {
	const r = await ctx.db.get<Row>(`SELECT ${COLS} FROM ${I} WHERE id = ?`, id);
	return r ? { ...(await shape(ctx, [r]))[0] } : undefined;
}

const FROM = 'From the Pricing plugin (404 while it isn’t installed).';
export const apiScopes: ApiScope[] = [{ key: 'invoices:read', label: 'Read invoices', hint: 'Numbers, status, dates, totals and lines, from Pricing.', permission: 'pricing.use' }];

export const apiSchemas = {
	PaymentMethods: {
		type: 'object', properties: { methods: listOf({ type: 'object', properties: { how: { ...S.str, description: 'What `how` takes when a payment is written down.' }, label: S.str } }) }
	},
	InvoiceLine: {
		type: 'object',
		properties: {
			id: S.id, kind: { type: 'string', description: 'rental, late, damage, loss, discount, service or other.' },
			label: { type: 'string', description: 'The whole line in one sentence.' }, qty: S.int,
			unit_cents: { type: 'integer', description: 'What one costs for all its days.' }, amount_cents: S.int,
			suggested: { type: 'boolean', description: 'A charge suggested on a draft and not kept yet: not in the totals.' },
			name: { type: 'string', description: 'What it is, as printed: the gear’s name, or the charge. The whole label on an invoice issued before 0.30.0.' },
			detail: { type: 'string', description: 'The small print under the name; empty when there is none.' }, codes: listOf(S.str),
			days: { type: 'integer', description: 'Days charged; 0 for a charge that isn’t by the day.' },
			rate_cents: { type: 'integer', description: 'The price of one a day, or of one when it isn’t by the day.' },
			group: { type: 'string', description: 'The heading it stands under (Settings → Documents); empty when it has none.' }
		}
	},
	Invoice: {
		type: 'object',
		properties: {
			id: S.id, number: nullable({ type: 'string', description: 'Given when it is issued (null on a draft).' }), status: { type: 'string', enum: [...API_STATUSES] }, currency: S.str,
			borrower_id: S.id, booking_id: nullable(S.id), created_at: S.time, issued_at: nullable(S.time), due_on: nullable({ type: 'string', format: 'date' }), paid_at: nullable(S.time), updated_at: UPDATED,
			subtotal_cents: S.int, tax_cents: S.int, total_cents: S.int, paid_cents: S.int, credited_cents: { type: 'integer', description: 'Refunded by credit notes.' }, owed_cents: {
				type: 'integer', description: 'Total less paid; 0 for a draft or a void invoice.'
			},
			lines: listOf(named('InvoiceLine'))
		}
	}
};

export const apiRoutes: ApiRoute[] = [
	{
		op: 'listPaymentMethods', method: 'GET', path: '/payment-methods', scope: 'invoices:read', summary: 'List the ways to pay at the counter', description: FROM,
		ok: { status: 200, schema: 'PaymentMethods' },
		async run(ctx) {
			return ok({ methods: (await methodsOf(ctx.db)).map((m) => ({ how: m.key, label: m.label })) });
		}
	},
	{
		op: 'listInvoices', method: 'GET', path: '/invoices', scope: 'invoices:read', summary: 'List invoices', description: `${FROM} Totals are the invoice’s own, in whole cents.`,
		query: [
			...PAGE, { name: 'status', type: 'string', values: API_STATUSES, description: 'draft, open, paid or void.' },
			{ name: 'borrower_id', type: 'integer', description: 'Only this borrower’s.' },
			{ name: 'booking_id', type: 'integer', description: 'Only this booking’s.' }
		],
		ok: { status: 200, schema: 'Invoice', list: true },
		async run(ctx, { query }) {
			const { limit, after, since } = page(query);
			const and: Array<[string, unknown]> = [['id > ?', after]];
			const only = (sql: string, v: unknown) => void (v !== null && and.push([sql, v]));
			only('status = ?', oneOf(query, 'status', API_STATUSES));
			only('borrower_id = ?', intParam(query, 'borrower_id'));
			only('booking_id = ?', intParam(query, 'booking_id'));
			only('updated_at >= ?', since);
			const rows = await ctx.db.all<Row>(`SELECT ${COLS} FROM ${I} WHERE ${and.map((x) => x[0]).join(' AND ')} ORDER BY id LIMIT ?`, ...and.map((x) => x[1]), limit + 1);
			const out = paged(rows, limit);
			return ok({ ...out, data: await shape(ctx, out.data) });
		}
	},
	{
		op: 'getInvoice', method: 'GET', path: '/invoices/{id}', scope: 'invoices:read', summary: 'One invoice, with its lines', description: FROM, ok: { status: 200, schema: 'Invoice' },
		async run(ctx, { id }) {
			const r = await ctx.db.get<Row>(`SELECT ${COLS} FROM ${I} WHERE id = ?`, id);
			return r ? ok((await shape(ctx, [r]))[0]) : notFound('invoice');
		}
	}
];

const NOW = { sqlite: `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`, postgres: `to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` };

/** When each invoice last changed, kept by triggers (as the core's 017_updated_at): its own row, its lines, its
 *  payments and its credit notes. A writer that sets updated_at itself is left alone. */
export function updatedMigration(d: 'sqlite' | 'postgres'): string {
	const now = NOW[d];
	const head = `ALTER TABLE ${I} ADD COLUMN updated_at TEXT;
UPDATE ${I} SET updated_at = coalesce(paid_at, issued_at, created_at);
CREATE INDEX ${I}_updated ON ${I}(updated_at);
`;
	const children = [L, P, C];
	if (d === 'sqlite')
		return (
			head +
			`CREATE TRIGGER ${I}_touch_insert AFTER INSERT ON ${I} WHEN NEW.updated_at IS NULL BEGIN UPDATE ${I} SET updated_at = ${now} WHERE id = NEW.id; END;
CREATE TRIGGER ${I}_touch_update AFTER UPDATE ON ${I} WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE ${I} SET updated_at = ${now} WHERE id = NEW.id; END;
` +
			children
				.map(
					(t) => `CREATE TRIGGER ${t}_touch_invoice_insert AFTER INSERT ON ${t} BEGIN UPDATE ${I} SET updated_at = ${now} WHERE id = NEW.invoice_id; END;
CREATE TRIGGER ${t}_touch_invoice_update AFTER UPDATE ON ${t} BEGIN UPDATE ${I} SET updated_at = ${now} WHERE id = NEW.invoice_id OR id = OLD.invoice_id; END;
CREATE TRIGGER ${t}_touch_invoice_delete AFTER DELETE ON ${t} BEGIN UPDATE ${I} SET updated_at = ${now} WHERE id = OLD.invoice_id; END;
`
				)
				.join('')
		);
	return (
		head +
		`CREATE FUNCTION ${I}_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.updated_at IS NULL THEN NEW.updated_at := ${now}; END IF;
	ELSIF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
		NEW.updated_at := ${now};
	END IF;
	RETURN NEW;
END $fn$;
CREATE TRIGGER ${I}_touch BEFORE INSERT OR UPDATE ON ${I} FOR EACH ROW EXECUTE FUNCTION ${I}_touch();
CREATE FUNCTION ${I}_touch_parent() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN UPDATE ${I} SET updated_at = ${now} WHERE id = NEW.invoice_id; END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN UPDATE ${I} SET updated_at = ${now} WHERE id = OLD.invoice_id; END IF;
	RETURN NULL;
END $fn$;
` +
		children.map((t) => `CREATE TRIGGER ${t}_touch_invoice AFTER INSERT OR UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION ${I}_touch_parent();\n`).join('')
	);
}
