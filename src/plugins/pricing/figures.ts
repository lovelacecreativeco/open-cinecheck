// Pricing's figures and reports (opencinecheck.com/docs/plugins/dashboards): what was invoiced, collected, quoted and is owed. Only money in the
// currency invoices are written in now is counted: yen and dollars don't add up.
import type { Dimension, Figure, FigureContext, FigureRow, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';
import { dayText } from '../../lib/format.ts';
import { toDay } from '../../lib/wall.ts';
import { validCurrency } from './price.ts';

const I = 'p_pricing_invoices', Q = 'p_pricing_quotes';
/** The currency this program bills in. */
export const cur = (ctx: { settings: Record<string, unknown> }) => validCurrency(String(ctx.settings.currency ?? '')) ?? 'USD';
type Inv = { id: number; borrower_id: number; booking_id: number | null; at: string; cents: number };
const row = (r: Inv, value = Number(r.cents)): FigureRow => ({ at: r.at, value, in: { invoice: r.id, borrower: r.borrower_id, booking: r.booking_id } });
/** Invoices issued in these days that still stand: one that was voided never counts. */
const issued = (ctx: FigureContext, what: string) =>
	ctx.db.all<Inv>(
		`SELECT id, borrower_id, booking_id, issued_at AS at, ${what} AS cents FROM ${I} WHERE status IN ('open', 'paid') AND currency = ? AND issued_at >= ? AND issued_at < ?`,
		cur(ctx), ...span(ctx)
	);
/** Credit notes given in these days, split into the part that was for the work and the part that was tax. */
const credits = async (ctx: FigureContext, part: 'work' | 'tax') =>
	(await ctx.db.all<Inv & { sub: number; tax: number; total: number }>(
		`SELECT i.id, i.borrower_id, i.booking_id, c.at, c.amount_cents AS cents, i.subtotal_cents AS sub, i.tax_cents AS tax, i.total_cents AS total FROM p_pricing_credits c JOIN ${I} i ON i.id = c.invoice_id WHERE i.status <> 'void' AND c.currency = ? AND c.at >= ? AND c.at < ?`,
		cur(ctx), ...span(ctx)
	))
		.map((r) => { const tax = Number(r.total) ? Math.round((Number(r.cents) * Number(r.tax)) / Number(r.total)) : 0; return row(r, -(part === 'tax' ? tax : Number(r.cents) - tax)); });
const open = (ctx: FigureContext, more = '', ...args: string[]) =>
	ctx.db.all<Inv & { due_on: string | null }>(
		`SELECT id, borrower_id, booking_id, due_on, total_cents - paid_cents AS cents, issued_at AS at FROM ${I} WHERE status = 'open' AND total_cents > paid_cents AND currency = ? ${more}`,
		cur(ctx), ...args
	);
const standing = (rows: Inv[]) => rows.map((r) => ({ value: Number(r.cents), in: row(r).in }));
const PEOPLE = ['invoice', 'borrower', 'booking'], WHEN = [...PEOPLE, 'weekday'];
/** Quotes that left in these days, by the day they were sent. Another version of the same quote doesn't count twice: the last one sent does. */
async function sent(ctx: FigureContext) {
	const rows = await ctx.db.all<{ id: number; borrower_id: number; booking_id: number | null; status: string; at: string; cents: number; grp: number | null }>(
		`SELECT id, borrower_id, booking_id, status, sent_at AS at, subtotal_cents AS cents, group_id AS grp FROM ${Q} WHERE sent_at IS NOT NULL AND currency = ? AND sent_at >= ? AND sent_at < ? ORDER BY sent_at, id`,
		cur(ctx), ...span(ctx)
	);
	const last = new Map<string, (typeof rows)[number]>();
	for (const r of rows) { const k = r.grp ? `g${r.grp}` : `q${r.id}`, had = last.get(k); if (!had || had.status !== 'accepted') last.set(k, r); }
	return [...last.values()];
}
const quoteIn = (r: { id: number; borrower_id: number; booking_id: number | null }) => ({ quote: r.id, borrower: r.borrower_id, booking: r.booking_id });

/** What Pricing's figures can be told apart by, besides the program's own. */
export const dimensions: Dimension[] = [
	{ key: 'invoice', label: 'Invoice', names: namesFrom(`SELECT id, coalesce(number, 'Draft') AS label FROM ${I} WHERE id IN (?)`, (id) => `/p/pricing/invoice?id=${id}`) },
	{ key: 'quote', label: 'Quote', names: namesFrom(`SELECT id, coalesce(number, 'Draft') AS label FROM ${Q} WHERE id IN (?)`, (id) => `/p/pricing/quote?id=${id}`) },
	{ key: 'pay_way', label: 'Way of paying', async names(ctx, keys) {
		const own: Record<string, string> = { stripe: 'Card (Stripe)', paypal: 'PayPal', refund: 'Money back' };
		for (const m of await ctx.db.all<{ key: string; label: string }>('SELECT key, label FROM p_pricing_methods')) own[m.key] = m.label;
		return Object.fromEntries(keys.map((k) => [k, { label: own[k] ?? k }]));
	} },
	{ key: 'priced', label: 'What was rented', async names(ctx, keys) {
		const of = (l: string) => keys.filter((k) => k[0] === l).map((k) => k.slice(1)), out: Record<string, { label: string; href?: string }> = {};
		const put = (l: string, had: Record<string, { label: string; href?: string }>) => { for (const [k, v] of Object.entries(had)) out[l + k] = v; };
		put('m', await namesFrom('SELECT id, name AS label FROM models WHERE id IN (?)', (id) => `/models/${id}`)(ctx, of('m')));
		put('k', await namesFrom('SELECT id, name AS label FROM kit_models WHERE id IN (?)')(ctx, of('k')));
		return out;
	} }
];

/** What Pricing counts. */
export const figures: Figure[] = [
	{
		key: 'invoiced', section: 'sales', label: 'Invoiced',
		about: 'Invoices issued in these days, before tax, less the credit notes given in them. Drafts and voided invoices aren’t in it.',
		unit: 'money', good: 'up', counts: 'income', by: WHEN,
		load: async (ctx) => [...(await issued(ctx, 'subtotal_cents')).map((r) => row(r)), ...(await credits(ctx, 'work'))]
	},
	{
		key: 'invoices', section: 'sales', label: 'Invoices', about: 'How many were issued in these days and still stand.', good: 'up',
		by: WHEN, load: async (ctx) => (await issued(ctx, 'subtotal_cents')).map((r) => row(r, 1))
	},
	{
		key: 'average', section: 'sales', label: 'Average invoice', about: 'What one comes to before tax, of those issued in these days.',
		unit: 'money', average: true, good: 'up', by: WHEN,
		load: async (ctx) => (await issued(ctx, 'subtotal_cents')).map((r) => ({ ...row(r), of: 1 }))
	},
	{ key: 'gear_income', section: 'sales', label: 'Rental income', about: 'The rental lines on invoices issued in these days, before tax and before a discount or credit note on the whole invoice.', unit: 'money', good: 'up', by: [
		'priced', 'model', 'category', ...PEOPLE
	], async load(ctx) {
		const rows = await ctx.db.all<Inv & { target: string | null; item_model: number | null }>(
			`SELECT i.id, i.borrower_id, i.booking_id, i.issued_at AS at, l.amount_cents AS cents, l.target, it.model_id AS item_model FROM p_pricing_lines l JOIN ${I} i ON i.id = l.invoice_id LEFT JOIN items it ON it.id = l.item_id WHERE l.kind = 'rental' AND l.proposed = 0 AND i.status IN ('open', 'paid') AND i.currency = ? AND i.issued_at >= ? AND i.issued_at < ?`,
			cur(ctx), ...span(ctx)
		);
		// A kit is of its main piece's category, as everywhere else in the program.
		const main = ctx.by.includes('category') || ctx.by.includes('model')
			? new Map((await ctx.db.all<{ id: number; m: number | null; c: number | null }>(
				'SELECT k.id, k.main_model_id AS m, m.category_id AS c FROM kit_models k LEFT JOIN models m ON m.id = k.main_model_id'
			)).map((k) => [Number(k.id), k.c]))
			: new Map<number, number | null>();
		const cat = ctx.by.includes('category')
			? new Map((await ctx.db.all<{ id: number; c: number | null }>('SELECT id, category_id AS c FROM models')).map((m) => [Number(m.id), m.c]))
			: new Map<number, number | null>();
		return rows.map((r) => {
			const t = r.target ?? (r.item_model ? `m${r.item_model}` : null), n = Number(t?.slice(1));
			return {
				...row(r),
				in: { ...row(r).in, priced: t && /^[mk]\d+$/.test(t) ? t : null, model: t?.[0] === 'm' ? n : null, category: t?.[0] === 'm' ? cat.get(n) : t?.[0] === 'k' ? main.get(n) : null }
			};
		});
	} },
	{
		key: 'tax', section: 'money', label: 'Tax invoiced',
		about: 'The tax on invoices issued in these days, less what credit notes gave back.', unit: 'money', by: WHEN,
		load: async (ctx) => [...(await issued(ctx, 'tax_cents')).map((r) => row(r)), ...(await credits(ctx, 'tax'))]
	},
	{
		key: 'credited', section: 'money', label: 'Credit notes', about: 'What was credited in these days, with its tax.', unit: 'money',
		good: 'down', by: WHEN,
		load: async (ctx) =>
			(await ctx.db.all<Inv>(
				`SELECT i.id, i.borrower_id, i.booking_id, c.at, c.amount_cents AS cents FROM p_pricing_credits c JOIN ${I} i ON i.id = c.invoice_id WHERE c.currency = ? AND c.at >= ? AND c.at < ?`,
				cur(ctx), ...span(ctx)
			)).map((r) => row(r))
	},
	{ key: 'collected', section: 'money', label: 'Collected', about: 'Payments taken in these days, with tax, less money given back.', unit: 'money', good: 'up', by: [...WHEN, 'pay_way', 'staff'], load: async (ctx) =>
		(await ctx.db.all<Inv & { way: string; staff_id: number | null }>(
			`SELECT i.id, i.borrower_id, i.booking_id, p.at, p.amount_cents AS cents, p.provider AS way, p.staff_id FROM p_pricing_payments p JOIN ${I} i ON i.id = p.invoice_id WHERE p.currency = ? AND p.at >= ? AND p.at < ?`,
			cur(ctx), ...span(ctx)
		)).map((r) => ({ ...row(r, r.way === 'refund' ? -Math.abs(Number(r.cents)) : Number(r.cents)), in: { ...row(r).in, pay_way: r.way, staff: r.staff_id } })) },
	{
		key: 'owed', section: 'money', label: 'Owed to you now', about: 'What is still open on every issued invoice, with tax.', unit: 'money',
		now: true, by: PEOPLE, load: async (ctx) => standing(await open(ctx))
	},
	{
		key: 'past_due', section: 'money', label: 'Past due now', about: 'What is open on invoices whose due day has gone by.', unit: 'money',
		now: true, good: 'down', by: PEOPLE, load: async (ctx) => standing(await open(ctx, 'AND due_on < ?', toDay(ctx.now, ctx.zone)))
	},
	{
		key: 'drafts', section: 'sales', label: 'Not invoiced yet',
		about: 'What draft invoices come to now, before tax. Nobody has been asked for it.', unit: 'money', now: true, by: PEOPLE,
		load: async (ctx) => standing(await ctx.db.all<Inv>(`SELECT id, borrower_id, booking_id, subtotal_cents AS cents, created_at AS at FROM ${I} WHERE status = 'draft' AND currency = ?`, cur(ctx)))
	},
	{
		key: 'quoted', section: 'sales', label: 'Quoted',
		about: 'Quotes sent in these days, before tax. A quote with several versions counts once, as it was last sent or accepted.',
		unit: 'money', good: 'up', by: ['quote', 'borrower', 'booking', 'weekday'],
		load: async (ctx) => (await sent(ctx)).map((r) => ({ at: r.at, value: Number(r.cents), in: quoteIn(r) }))
	},
	{ key: 'accepted', section: 'sales', label: 'Accepted', about: 'Quotes customers said yes to in these days, before tax, whenever they were sent.', unit: 'money', good: 'up', by: [
		'quote', 'borrower', 'booking', 'weekday'
	], load: async (ctx) =>
		(await ctx.db.all<Inv>(
			`SELECT id, borrower_id, booking_id, decided_at AS at, subtotal_cents AS cents FROM ${Q} WHERE status = 'accepted' AND currency = ? AND decided_at >= ? AND decided_at < ?`,
			cur(ctx), ...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: quoteIn(r) })) },
	{
		key: 'yes_rate', section: 'sales', label: 'Quotes accepted',
		about: 'Of the quotes sent in these days, how many were accepted so far. Recent ones may still be waiting for an answer.',
		unit: 'percent', good: 'up', by: ['quote', 'borrower', 'weekday'],
		load: async (ctx) => (await sent(ctx)).map((r) => ({ at: r.at, value: r.status === 'accepted' ? 1 : 0, of: 1, in: quoteIn(r) }))
	},
	{ key: 'waiting', section: 'sales', label: 'Waiting for an answer now', about: 'Quotes that were sent, are still good, and nobody has answered, before tax.', unit: 'money', now: true, by: ['quote', 'borrower', 'booking'], load: async (ctx) =>
		(await ctx.db.all<Inv>(
			`SELECT id, borrower_id, booking_id, subtotal_cents AS cents, sent_at AS at FROM ${Q} WHERE status = 'sent' AND currency = ? AND valid_until >= ?`,
			cur(ctx), toDay(ctx.now, ctx.zone)
		)).map((r) => ({ value: Number(r.cents), in: quoteIn(r) })) }
];

const names = namesFrom('SELECT id, name AS label FROM borrowers WHERE id IN (?)');
/** Pricing's reports. */
export const reports: Report[] = [
	{ key: 'sales', section: 'sales', title: 'Overview', about: 'What was invoiced, to whom, and what still has to be.', words: 'revenue turnover income business', figures: [
		'invoiced', 'invoices', 'average', 'drafts'
	],
		parts: [{ title: 'Invoiced by {borrower}', figure: 'invoiced', by: 'borrower' }, { title: 'Invoiced by {group}', figure: 'invoiced', by: 'group' }] },
	{ key: 'gear', section: 'sales', title: 'Income by gear', about: 'What earns the most: each model and kit, and each category.', words: 'revenue product top earners roi', figures: ['gear_income'],
		parts: [{ title: 'What earned the most', figure: 'gear_income', by: 'priced' }, { title: 'Rental income by category', figure: 'gear_income', by: 'category' }] },
	{ key: 'quotes', section: 'sales', title: 'Quotes', about: 'What was offered, how much of it was accepted, and what is waiting.', words: 'offers conversion win rate estimates', figures: [
		'quoted', 'accepted', 'yes_rate', 'waiting'
	],
		parts: [{ title: 'Quoted by {borrower}', figure: 'quoted', by: 'borrower' }, { title: 'Quotes accepted by {borrower}', figure: 'yes_rate', by: 'borrower' }] },
	{ key: 'money', section: 'money', title: 'Collected', about: 'What came in, how it was paid, and what went back.', words: 'cash payments card receipts refunds', figures: ['collected', 'credited', 'owed'],
		parts: [{ title: 'Collected by way of paying', figure: 'collected', by: 'pay_way' }, { title: 'Collected by {borrower}', figure: 'collected', by: 'borrower' }] },
	{ key: 'owed', section: 'money', title: 'What is owed', about: 'Every open invoice, how late it is, and who owes the most.', words: 'receivables aging outstanding overdue unpaid debt', figures: ['owed', 'past_due'],
		parts: [{ title: 'Owed by {borrower}', figure: 'owed', by: 'borrower' }],
		lists: [{ key: 'open', title: 'Open invoices', about: 'The longest past due first.', columns: [
			'Invoice', '{borrower}', 'Due', 'Days past due', 'Owed'
		], empty: 'Nothing is owed.', async load(ctx) {
			const today = toDay(ctx.now, ctx.zone),
				rows = await open(ctx),
				who = await names(ctx, rows.map((r) => String(r.borrower_id))),
				nr = await dimensions[0].names(ctx, rows.map((r) => String(r.id)));
			const late = (d: string | null) => (d && d < today ? Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 864e5) : 0);
			return rows.sort((a, b) => late(b.due_on) - late(a.due_on) || Number(b.cents) - Number(a.cents)).map((r) =>
				[
					{ text: nr[r.id]?.label ?? '', href: nr[r.id]?.href },
					{ text: who[r.borrower_id]?.label ?? '', href: `/borrowers/${r.borrower_id}` },
					r.due_on ? dayText(`${r.due_on}T12:00:00Z`) : 'No date', late(r.due_on), { cents: Number(r.cents) }
				]);
		} }] },
	{ key: 'tax', section: 'money', title: 'Tax', about: 'The tax on what was invoiced, for the return you file.', words: 'vat sales tax gst return filing', figures: ['tax', 'invoiced'],
		lists: [{ key: 'rates', title: 'By rate', about: 'Invoices issued in these days. Credit notes are taken off below.', columns: [
			'Rate', 'Invoices', 'Before tax', 'Tax'
		], empty: 'Nothing was invoiced in these days.', async load(ctx) {
			const rows = await ctx.db.all<{ mp: number | null; bp: number | null; n: number; sub: number; tax: number }>(
				`SELECT tax_rate_mp AS mp, tax_rate_bp AS bp, count(*) AS n, sum(subtotal_cents) AS sub, sum(tax_cents) AS tax FROM ${I} WHERE status IN ('open', 'paid') AND currency = ? AND issued_at >= ? AND issued_at < ? GROUP BY tax_rate_mp, tax_rate_bp ORDER BY sum(tax_cents) DESC`,
				cur(ctx), ...span(ctx)
			);
			const off = [await credits(ctx, 'work'), await credits(ctx, 'tax')].map((l) => l.reduce((t, r) => t + r.value, 0));
			const rate = (r: (typeof rows)[number]) =>
				(r.mp === null && r.bp === null ? 'Not kept' : `${(r.mp !== null ? Number(r.mp) / 1000 : Number(r.bp) / 100).toLocaleString('en-US', { maximumFractionDigits: 3 })}%`);
			return [
				...rows.map((r) => [rate(r), Number(r.n), { cents: Number(r.sub) }, { cents: Number(r.tax) }]),
				...(off[0] || off[1] ? [['Credit notes', '', { cents: off[0] }, { cents: off[1] }]] : [])
			];
		} }] }
];
