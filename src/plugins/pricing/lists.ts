// Price lists (Pricing): named percents off the day rates ("Student rate", "Production house", "Partner 15%"), with a
// percent of their own for a category if wanted ("Expendables: 0%"). An administrator makes them and gives one to a
// person (a field on the borrower: their page, the list's bulk edit, the sheet) or, with the CRM, to a company. A new invoice or quote for that person, or for a contact at
// that company, prices its rental lines at the list's rate, and each line says so: "at the Production house rate, 15%
// off $45.00". The person's own list comes first; their company's applies when they have none. Lines keep the words
// and money they were made with, so an issued invoice never changes when a list does; a draft takes a changed list
// when it is recalculated. The math is pure (tests/unit/price-lists.test.ts).
import type { Posted as Act } from '../../lib/types/plugin-context.ts';
import type { Block, FieldChange, HookContext, PageContext, PluginDb, RecordField } from '../../lib/plugin-api.ts';
import { borrowerField, intOf, notice, str, cap, lw } from '../kit.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { bpPercent } from './totals.ts';
import { money, validCurrency } from './price.ts';

export const PL = 'p_pricing_lists';
export const PLC = 'p_pricing_list_cats';
/** Who has which list: a view of the people's field and the companies' table. Only read; the `give` action and the field write. */
export const PLO = 'p_pricing_list_of';
const PLCO = 'p_pricing_company_lists';
const FIELD = 'price_list';
type Db = PluginDb;

export const LISTS_MIGRATION = `CREATE TABLE ${PL} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, off_bp INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
	 CREATE TABLE ${PLC} (list_id INTEGER NOT NULL REFERENCES ${PL}(id) ON DELETE CASCADE, category_id INTEGER NOT NULL, off_bp INTEGER NOT NULL, PRIMARY KEY (list_id, category_id));
	 CREATE TABLE ${PLO} (holder TEXT NOT NULL CHECK (holder IN ('borrower', 'company')), holder_id INTEGER NOT NULL, made TEXT NOT NULL, list_id INTEGER NOT NULL REFERENCES ${PL}(id) ON DELETE CASCADE,
	   set_at TEXT NOT NULL, set_by INTEGER, PRIMARY KEY (holder, holder_id));
	 CREATE INDEX ${PLO}_list ON ${PLO}(list_id);`;
/** A person's list moves onto the person (the core's record fields); a company, which the core has no record of, keeps a
 *  table. The old table's name becomes a view of both, so every price is found as before. */
export const LISTS_ON_PEOPLE = `CREATE TABLE ${PLCO} (company_id INTEGER PRIMARY KEY, made TEXT NOT NULL, list_id INTEGER NOT NULL REFERENCES ${PL}(id) ON DELETE CASCADE, set_at TEXT NOT NULL, set_by INTEGER);
	 INSERT INTO ${PLCO} (company_id, made, list_id, set_at, set_by) SELECT holder_id, made, list_id, set_at, set_by FROM ${PLO} WHERE holder = 'company';
	 INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	   SELECT 'pricing', '${FIELD}', 'borrower', o.holder_id, o.made, CAST(o.list_id AS TEXT) FROM ${PLO} o JOIN borrowers b ON b.id = o.holder_id AND b.created_at = o.made WHERE o.holder = 'borrower';
	 DROP TABLE ${PLO};
	 CREATE VIEW ${PLO} AS
	   SELECT 'company' AS holder, company_id AS holder_id, made, list_id FROM ${PLCO}
	   UNION ALL
	   SELECT 'borrower', f.entity_id, f.made, CASE WHEN f.plugin = 'pricing' AND f.field = '${FIELD}' THEN CAST(f.value AS INTEGER) END
	   FROM record_fields f WHERE f.plugin = 'pricing' AND f.field = '${FIELD}' AND f.entity = 'borrower';`;

export interface PriceList { id: number; name: string; off_bp: number; cats: Record<number, number> }
/** The list that prices someone's rentals, and where it came from. */
export interface ListFor { list: PriceList; via: 'person' | 'company'; company?: string }

// ---------- the math (pure) ----------

const clampBp = (bp: number) => (Number.isFinite(bp) ? Math.min(10000, Math.max(0, Math.round(bp))) : 0);
/** The percent off for a line: its category's, when the list sets one, else the list's own. */
export const offFor = (l: Pick<PriceList, 'off_bp' | 'cats'>, categoryId: number | null | undefined) =>
	clampBp(categoryId !== null && categoryId !== undefined && Object.hasOwn(l.cats, categoryId) ? l.cats[categoryId] : l.off_bp);
/** A day rate with `bp` hundredths of a percent off, rounded to what the currency can hold. */
export const listRate = (dayCents: number, bp: number, currency = 'USD') => roundToCurrency(Math.round((Math.max(0, Math.round(dayCents)) * (10000 - clampBp(bp))) / 10000), currency);
/** "the Production house rate", "the Student rate" (a name that already ends in "rate" isn't said twice). */
export const rateName = (name: string) => `the ${/\brate$/i.test(name.trim()) ? name.trim() : `${name.trim()} rate`}`;
/** What a line says: "at the Production house rate, 15% off $45.00". */
export const listWords = (name: string, bp: number, dayCents: number, currency: string) => `at ${rateName(name)}, ${bpPercent(clampBp(bp))} off ${money(dayCents, currency)}`;
/** A gear line priced with a list: its day rate after the list and the words to print, or the rate as it was. */
export function priced(dayCents: number | null, list: PriceList | null, categoryId: number | null | undefined, currency: string): { dayCents: number | null; words: string } {
	if (dayCents === null || !list) return { dayCents, words: '' };
	const off = offFor(list, categoryId);
	if (!off) return { dayCents, words: '' };
	return { dayCents: listRate(dayCents, off, currency), words: listWords(list.name, off, dayCents, currency) };
}
/** A percent typed ("15", "12.5", "15%") as hundredths, 0 to 100 with at most two decimals; null when it isn't one. */
export function readPercent(v: string): number | null {
	const t = v.trim().replace(/\s*%$/, '');
	if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
	const bp = Math.round(Number(t) * 100);
	return bp <= 10000 ? bp : null;
}
const pctField = (bp: number) => (bp / 100).toString();

// ---------- reading ----------

async function listById(db: Db, id: number): Promise<PriceList | null> {
	const l = await db.get<{ id: number; name: string; off_bp: number }>(`SELECT id, name, off_bp FROM ${PL} WHERE id = ?`, id);
	if (!l) return null;
	const cats = await db.all<{ category_id: number; off_bp: number }>(`SELECT category_id, off_bp FROM ${PLC} WHERE list_id = ?`, id);
	return { id: Number(l.id), name: l.name, off_bp: Number(l.off_bp), cats: Object.fromEntries(cats.map((c) => [Number(c.category_id), Number(c.off_bp)])) };
}

/** When a person or a company was made: a list given to one never passes to a later record that reuses its id. */
async function madeOf(db: Db, holder: 'borrower' | 'company', id: number): Promise<string | null> {
	if (holder === 'borrower') return (await db.get<{ c: string }>(`SELECT created_at AS c FROM borrowers WHERE id = ?`, id))?.c ?? null;
	try {
		return (await db.get<{ c: string }>(`SELECT created_at AS c FROM p_crm_companies WHERE id = ?`, id))?.c ?? null;
	} catch {
		return null;
	}
}

/** The list given to this person or company, if any. */
export async function listOf(db: Db, holder: 'borrower' | 'company', id: number): Promise<PriceList | null> {
	const made = await madeOf(db, holder, id);
	if (made === null) return null;
	const row = await db.get<{ list_id: number }>(`SELECT list_id FROM ${PLO} WHERE holder = ? AND holder_id = ? AND made = ?`, holder, id, made);
	return row ? listById(db, Number(row.list_id)) : null;
}

/** The list that prices a person's rentals: their own, else their company's (through the CRM, when installed). */
export async function priceListFor(ctx: { db: Db; core?: HookContext['core'] }, borrowerId: number): Promise<ListFor | null> {
	if (!(await ctx.db.get(`SELECT 1 AS x FROM ${PL}`))) return null;
	const own = await listOf(ctx.db, 'borrower', borrowerId);
	if (own) return { list: own, via: 'person' };
	const scope = ctx.core ? await ctx.core.use<{ company: { id: number; name: string } | null }>('crm', 'companyScope', { borrowerId }) : null;
	if (!scope?.company) return null;
	const theirs = await listOf(ctx.db, 'company', scope.company.id);
	return theirs ? { list: theirs, via: 'company', company: scope.company.name } : null;
}

/** "15% off day rates", "15% off day rates; Lighting 20%, Expendables 0%". */
async function listSummary(db: Db, l: PriceList): Promise<string> {
	const ids = Object.keys(l.cats).map(Number);
	const names = ids.length ? await db.all<{ id: number; name: string }>(`SELECT id, name FROM categories WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids) : [];
	const by = names.map((c) => `${c.name} ${bpPercent(l.cats[Number(c.id)])}`).sort();
	return `${bpPercent(l.off_bp)} off day rates${by.length ? `; ${by.join(', ')}` : ''}`;
}

/** For the CRM's company page (`core.use('pricing', 'priceListOf', { companyId })`): the company's list in words, and
 *  where to change it; null when there are no price lists. */
export async function priceListOf(ctx: HookContext, args: unknown): Promise<{ name: string; words: string; href: string } | null> {
	const companyId = Number((args as { companyId?: unknown })?.companyId);
	if (!Number.isInteger(companyId) || companyId < 1 || !(await ctx.db.get(`SELECT 1 AS x FROM ${PL}`))) return null;
	const l = await listOf(ctx.db, 'company', companyId);
	return { name: l?.name ?? '', words: l ? `${l.name}: ${await listSummary(ctx.db, l)}` : 'None: full day rates', href: `/p/pricing/price-lists?company=${companyId}#give` };
}

/** The Price list field on people, once there is a list to choose. */
export async function listFields(ctx: HookContext): Promise<RecordField[]> {
	const all = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${PL} ORDER BY lower(name), id`);
	return all.length
		? [{
			key: FIELD, on: ['borrower'], label: 'Price list', type: 'select', admin: true, options: all.map((l) => ({ value: String(l.id), label: l.name })),
			hint: 'Its percent comes off the day rates on new invoices and quotes. Empty: their company’s list, or full day rates.'
		}]
		: [];
}
/** Written down as it always was, wherever it is given: a page, bulk edit, a sheet, the API. */
export async function listChanging(ctx: HookContext, e: FieldChange): Promise<void> {
	if (e.field === FIELD && e.kind === 'borrower') await ctx.core.audit('price_list_given', 'borrower', e.id, { list: Number(e.to ?? 0) });
}

/** The notice on a person's page: what their list takes off, or the list they get from their company. Which list is their
 *  own is the field beside it. Nothing when they pay full day rates. */
export async function listNotice(ctx: HookContext, borrowerId: number) {
	const f = await priceListFor(ctx, borrowerId);
	if (!f) return [];
	const words = await listSummary(ctx.db, f.list), href = `/p/pricing/price-lists?id=${f.list.id}` as const;
	return f.via === 'person'
		? [{ tone: 'info' as const, title: words, action: { label: f.list.name, href } }]
		: [{ tone: 'info' as const, title: `Price list: ${f.list.name}`, text: `${words}. From their company, ${f.company}.`, action: { label: 'Open the price list', href } }];
}

/** The words on a draft invoice or quote: which list prices it. */
export async function listLine(ctx: { db: Db; core?: HookContext['core'] }, borrowerId: number): Promise<string> {
	const f = await priceListFor(ctx, borrowerId);
	if (!f) return '';
	return `Priced at ${rateName(f.list.name)} (${await listSummary(ctx.db, f.list)})${f.via === 'company' ? `, the price list of ${f.company}` : ''}.`;
}

// ---------- the page ----------

const companies = async (ctx: PageContext) => (await ctx.core.use<Array<{ id: number; name: string }>>('crm', 'companies', {})) ?? null;
const listOptions = (all: Array<{ id: number; name: string }>) => [{ value: '', label: 'None: full day rates' }, ...all.map((l) => ({ value: l.id, label: l.name }))];

export async function listsPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id');
	if (id) return onePage(ctx, id);
	const admin = ctx.staffRole === 'admin', sees = ctx.can?.('borrowers') ?? true;
	const forBorrower = intOf(ctx.url.searchParams, 'borrower');
	if (forBorrower && sees) return { redirect: `/borrowers/${forBorrower}` };
	const all = await ctx.db.all<{ id: number; name: string; off_bp: number; cats: number; given: number }>(
		`SELECT l.id, l.name, l.off_bp, (SELECT count(*) FROM ${PLC} c WHERE c.list_id = l.id) AS cats, (SELECT count(*) FROM ${PLO} o WHERE o.list_id = l.id) AS given FROM ${PL} l ORDER BY lower(l.name), l.id`
	);
	const cos = await companies(ctx);
	const blocks: Block[] = [];
	blocks.push({
		type: 'text',
		text: `A price list takes a percent off the day rates for the people and companies you give it to. New invoices and quotes for them are priced with it, and each line says so. Invoices already issued keep what they printed.${admin ? '' : ' Only an administrator makes price lists or gives them out.'}`
	});
	blocks.push({
		type: 'table',
		caption: 'Price lists',
		columns: ['Price list', 'Off day rates', 'Categories with their own percent', 'Given to'],
		empty: 'No price lists yet: everyone pays the day rates set on each model.',
		rows: all.map((l) =>
			({ cells: [
				{ text: l.name, href: `/p/pricing/price-lists?id=${l.id}` }, bpPercent(l.off_bp), Number(l.cats) || 'None',
				Number(l.given) ? `${l.given} ${Number(l.given) === 1 ? 'customer' : 'customers'}` : 'Nobody yet'
			] }))
	});
	if (admin)
		blocks.push({
			type: 'fold',
			title: 'Make a price list',
			id: 'new',
			open: !all.length,
			blocks: [
				{
					type: 'form',
					action: 'make',
					submit: 'Make the price list',
					fields: [
						{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, hint: 'Like “Production house” or “Student rate”. Lines say “at the Production house rate”.' },
						{ name: 'pct', label: 'Percent off the day rates', type: 'text', max: 10, required: true, hint: 'Like 15 or 12.5. A category can have its own percent after.' }
					]
				}
			]
		});
	// Who has which list: people first, then companies.
	const given = await ctx.db.all<{ holder: string; holder_id: number; list: string; list_id: number; who: string | null }>(
		`SELECT o.holder, o.holder_id, l.name AS list, l.id AS list_id, w.name AS who FROM ${PLO} o JOIN ${PL} l ON l.id = o.list_id LEFT JOIN borrowers w ON o.holder = 'borrower' AND w.id = o.holder_id AND w.created_at = o.made ORDER BY o.holder DESC, o.holder_id`
	);
	const coName = new Map((cos ?? []).map((c) => [Number(c.id), c.name]));
	const rows = given
		.map((g) => ({ ...g, name: g.holder === 'borrower' ? g.who : (coName.get(Number(g.holder_id)) ?? null) }))
		.filter((g) => g.name !== null);
	const people = cap(ctx.terms.borrower, 'Borrower');
	const giveBlocks: Block[] = [
		{
			type: 'table',
			caption: 'Who has a price list',
			columns: ['Who', 'Kind', 'Price list'], tags: [1, 2],
			empty: 'Nobody has a price list yet.',
			rows: rows.map((g) => ({
				cells: [
					g.holder === 'borrower' ? { text: g.name!, href: `/borrowers/${g.holder_id}` } : { text: g.name!, href: `/p/crm/company?id=${g.holder_id}` },
					g.holder === 'borrower' ? people : 'Company', { text: g.list, href: `/p/pricing/price-lists?id=${g.list_id}` }
				],
				actions: admin ? [{ label: 'Take it off', action: 'give', values: { holder: g.holder, holder_id: g.holder_id, list: '' }, name: `Take it off ${g.name}` }] : []
			}))
		}
	];
	if (admin && all.length) {
		const forCompany = intOf(ctx.url.searchParams, 'company');
		if (sees) giveBlocks.push(
			{ type: 'text', muted: true, text: `Give a ${lw(ctx.terms.borrower, 'borrower')} one on their own page, or many at once from the list.` },
			{ type: 'links', style: 'plain', items: [{ label: cap(ctx.terms.borrowers, 'Borrowers'), href: '/borrowers' }] }
		);
		else {
			// Whoever can't open people's pages gives it here.
			const own = forBorrower ? await listOf(ctx.db, 'borrower', forBorrower) : null;
			giveBlocks.push({
				type: 'form',
				action: 'give',
				title: `Give a ${lw(ctx.terms.borrower, 'borrower')} a price list`,
				submit: 'Save',
				fields: [
					{ name: 'holder', label: 'Kind', type: 'hidden', value: 'borrower' },
					await borrowerField(ctx.core, ctx.terms, { name: 'holder_id', ...(forBorrower ? { value: forBorrower } : {}) }),
					{ name: 'list', label: 'Price list', type: 'select', value: own ? own.id : '', options: listOptions(all) }
				]
			});
		}
		if (cos?.length) {
			const theirs = forCompany ? await listOf(ctx.db, 'company', forCompany) : null;
			giveBlocks.push({
				type: 'form',
				action: 'give',
				title: 'Give a company a price list',
				submit: 'Save',
				fields: [
					{ name: 'holder', label: 'Kind', type: 'hidden', value: 'company' },
					{
						name: 'holder_id', label: 'Company', type: 'select', required: true, search: true, ...(forCompany ? { value: forCompany } : {}),
						options: cos.map((c) => ({ value: c.id, label: c.name })),
						hint: `Its contacts who are ${lw(ctx.terms.borrowers, 'borrowers')} are priced with it, unless they have a price list of their own.`
					},
					{ name: 'list', label: 'Price list', type: 'select', value: theirs ? theirs.id : '', options: listOptions(all) }
				]
			});
		}
	}
	blocks.push({ type: 'section', title: 'Who has a price list', id: 'give', blocks: giveBlocks });
	blocks.push({
		type: 'links', style: 'plain',
		items: [{ label: 'Invoices', href: '/p/pricing' }, { label: 'Quotes', href: '/p/pricing/quotes' }, { label: 'Day rates: on each model', href: '/models' }]
	});
	return { title: 'Price lists', blocks };
}

async function onePage(ctx: PageContext, id: number) {
	const l = await listById(ctx.db, id);
	const back: Block = { type: 'links', style: 'plain', items: [{ label: 'All price lists', href: '/p/pricing/price-lists' }] };
	if (!l) return { title: 'Price list', blocks: [notice('error', 'That price list isn’t here', 'It may have been deleted.'), back] };
	const admin = ctx.staffRole === 'admin';
	const cats = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM categories ORDER BY lower(name), id`);
	const catName = new Map(cats.map((c) => [Number(c.id), c.name]));
	const given = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${PLO} WHERE list_id = ?`, id))?.n ?? 0);
	const own = Object.entries(l.cats).map(([c, bp]) => ({ id: Number(c), bp, name: catName.get(Number(c)) })).filter((c) => c.name !== undefined).sort((a, b) => a.name!.localeCompare(b.name!));
	const blocks: Block[] = [
		{
			type: 'facts',
			items: [
				{ label: 'Off day rates', value: bpPercent(l.off_bp) },
				{ label: 'Given to', value: given ? `${given} ${given === 1 ? 'customer' : 'customers'}` : 'Nobody yet' },
				{ label: 'A line reads, for example', value: `“${listWords(l.name, l.off_bp, 4500, validCurrency(String(ctx.settings.currency ?? '')) ?? 'USD')}”` }
			]
		},
		{
			type: 'table',
			caption: 'Categories with their own percent',
			columns: ['Category', 'Off day rates'], tags: [0],
			empty: `None: every category is ${bpPercent(l.off_bp)} off. Kit models have no category, so they take that too.`,
			rows: own.map((c) =>
				({ cells: [c.name!, bpPercent(c.bp)], actions: admin ? [{ label: 'Remove', action: 'uncat', values: { id, category: c.id }, name: `Remove ${c.name}’s own percent` }] : [] }))
		}
	];
	if (admin) {
		blocks.push({
			type: 'fold',
			title: 'Give a category its own percent',
			id: 'cat',
			blocks: [
				cats.length
					? {
							type: 'form',
							action: 'cat',
							submit: 'Save the percent',
							fields: [
								{ name: 'id', label: 'Price list', type: 'hidden', value: id },
								{ name: 'category', label: 'Category', type: 'select', required: true, options: cats.map((c) => ({ value: c.id, label: c.name })) },
								{ name: 'pct', label: 'Percent off its day rates', type: 'text', max: 10, required: true, hint: 'Like 20. 0 charges that category its full day rates.' }
							]
						}
					: { type: 'text', text: 'There are no categories yet. Give models a category on their pages first.' }
			]
		});
		blocks.push({
			type: 'fold',
			title: 'Change the name or percent',
			id: 'edit',
			blocks: [
				{ type: 'text', text: 'Drafts take the change when they are recalculated. Issued invoices and sent quotes keep what they printed.' },
				{
					type: 'form',
					action: 'save',
					submit: 'Save',
					fields: [
						{ name: 'id', label: 'Price list', type: 'hidden', value: id },
						{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, value: l.name },
						{ name: 'pct', label: 'Percent off the day rates', type: 'text', max: 10, required: true, value: pctField(l.off_bp) }
					]
				}
			]
		});
		blocks.push({
			type: 'fold',
			title: 'Delete this price list',
			id: 'delete',
			note: 'Can’t be undone',
			blocks: [
				{ type: 'text', text: `The ${given === 1 ? 'customer' : `${given} customers`} given it pay full day rates on new invoices after. Invoices and quotes already made keep their prices.` },
				{
					type: 'form', action: 'remove', submit: 'Delete the price list', tone: 'danger',
					fields: [{ name: 'id', label: 'Price list', type: 'hidden', value: id }, { name: 'sure', label: `Yes, delete ${l.name}`, type: 'checkbox', required: true }]
				}
			]
		});
	} else blocks.push({ type: 'text', muted: true, text: 'Only an administrator changes price lists.' });
	blocks.push(back);
	return { title: `Price list: ${l.name}`, blocks };
}

const nameTaken = async (db: Db, name: string, notId: number | null) => !!(await db.get(`SELECT 1 AS x FROM ${PL} WHERE lower(name) = lower(?) AND id <> ?`, name, notId ?? -1));

function readList(ctx: Act): { ok: true; name: string; bp: number } | { ok: false; message: string; errors: Record<string, string>; values: Record<string, string> } {
	const values = { name: str(ctx.form, 'name', 80), pct: str(ctx.form, 'pct', 10) };
	const name = values.name.replace(/\s+/g, ' ');
	if (!name) return { ok: false, message: 'Give the price list a name.', errors: { name: 'Give it a name, like Production house.' }, values };
	const bp = readPercent(values.pct);
	if (bp === null) return { ok: false, message: 'Type the percent off as a number from 0 to 100, like 15.', errors: { pct: 'A number from 0 to 100, like 15.' }, values };
	return { ok: true, name, bp };
}

export const listActions: Record<string, (ctx: Act) => Promise<Record<string, unknown>>> = {
	async make(ctx) {
		const r = readList(ctx);
		if (!r.ok) return r;
		if (await nameTaken(ctx.db, r.name, null)) return {
			ok: false, message: `There is a price list called ${r.name} already.`, errors: { name: 'Choose another name.' },
			values: { name: r.name, pct: str(ctx.form, 'pct', 10) }
		};
		const at = ctx.now.toISOString();
		const id = (await ctx.db.run(`INSERT INTO ${PL} (name, off_bp, created_at, updated_at) VALUES (?, ?, ?, ?)`, r.name, r.bp, at, at)).lastInsertRowid;
		await ctx.core.audit('price_list_saved', 'price_list', id, { off_bp: r.bp, made: true });
		return { redirect: `/p/pricing/price-lists?id=${id}` };
	},
	async save(ctx) {
		const id = intOf(ctx.form, 'id');
		if (!id || !(await listById(ctx.db, id))) return { ok: false, message: 'That price list isn’t here any more.' };
		const r = readList(ctx);
		if (!r.ok) return r;
		if (await nameTaken(ctx.db, r.name, id)) return { ok: false, message: `There is a price list called ${r.name} already.`, errors: { name: 'Choose another name.' } };
		await ctx.db.run(`UPDATE ${PL} SET name = ?, off_bp = ?, updated_at = ? WHERE id = ?`, r.name, r.bp, ctx.now.toISOString(), id);
		await ctx.core.audit('price_list_saved', 'price_list', id, { off_bp: r.bp });
		return { ok: true, message: 'Saved. Drafts take it when they are recalculated.' };
	},
	async cat(ctx) {
		const id = intOf(ctx.form, 'id');
		const category = intOf(ctx.form, 'category');
		if (!id || !(await listById(ctx.db, id))) return { ok: false, message: 'That price list isn’t here any more.' };
		if (!category || !(await ctx.db.get(`SELECT 1 AS x FROM categories WHERE id = ?`, category))) return { ok: false, message: 'Choose a category.', errors: { category: 'Choose a category.' } };
		const bp = readPercent(str(ctx.form, 'pct', 10));
		if (bp === null) return {
			ok: false, message: 'Type the percent off as a number from 0 to 100, like 20.', errors: { pct: 'A number from 0 to 100, like 20.' },
			values: { category: String(category), pct: str(ctx.form, 'pct', 10) }
		};
		await ctx.core.transaction(async () => {
			await ctx.db.run(`DELETE FROM ${PLC} WHERE list_id = ? AND category_id = ?`, id, category);
			await ctx.db.run(`INSERT INTO ${PLC} (list_id, category_id, off_bp) VALUES (?, ?, ?)`, id, category, bp);
			await ctx.db.run(`UPDATE ${PL} SET updated_at = ? WHERE id = ?`, ctx.now.toISOString(), id);
		});
		await ctx.core.audit('price_list_saved', 'price_list', id, { category, off_bp: bp });
		return { ok: true, message: 'Saved.' };
	},
	async uncat(ctx) {
		const id = intOf(ctx.form, 'id');
		const r = await ctx.db.run(`DELETE FROM ${PLC} WHERE list_id = ? AND category_id = ?`, id ?? 0, intOf(ctx.form, 'category') ?? 0);
		if (!r.changes) return { ok: false, message: 'That category has no percent of its own on this list.' };
		await ctx.core.audit('price_list_saved', 'price_list', id, { category_removed: true });
		return { ok: true, message: 'Removed: that category takes the list’s own percent.' };
	},
	async remove(ctx) {
		const id = intOf(ctx.form, 'id');
		if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it, then press Delete the price list.', errors: { sure: 'Tick this to delete it.' } };
		const done = await ctx.core.transaction(async () => {
			// A number can be used again: nobody keeps one that would be the next list's.
			await ctx.db.run(`DELETE FROM record_fields WHERE plugin = 'pricing' AND field = '${FIELD}' AND entity = 'borrower' AND value = ?`, String(id ?? 0));
			await ctx.db.run(`DELETE FROM ${PLCO} WHERE list_id = ?`, id ?? 0);
			await ctx.db.run(`DELETE FROM ${PLC} WHERE list_id = ?`, id ?? 0);
			return (await ctx.db.run(`DELETE FROM ${PL} WHERE id = ?`, id ?? 0)).changes;
		});
		if (!done) return { ok: false, message: 'That price list isn’t here any more.' };
		await ctx.core.audit('price_list_deleted', 'price_list', id, {});
		return { redirect: '/p/pricing/price-lists' };
	},
	/** Give a person or a company a list, or (an empty list) take theirs off. */
	async give(ctx) {
		const holder = str(ctx.form, 'holder', 10);
		const who = intOf(ctx.form, 'holder_id');
		const listRaw = str(ctx.form, 'list', 12);
		const list = listRaw ? intOf(ctx.form, 'list') : null;
		if (holder !== 'borrower' && holder !== 'company') return { ok: false, message: 'Choose who gets it.' };
		if (!who) return { ok: false, message: 'Choose who gets it.', errors: { holder_id: 'Choose who gets it.' } };
		if (listRaw && (!list || !(await listById(ctx.db, list)))) return { ok: false, message: 'That price list isn’t here any more.', errors: { list: 'Choose it again.' } };
		const made = await madeOf(ctx.db, holder, who);
		if (made === null) return {
			ok: false,
			message: holder === 'borrower' ? `That ${lw(ctx.terms.borrower, 'borrower')} isn’t here any more.` : 'That company isn’t here any more.',
			errors: { holder_id: 'Choose again.' }
		};
		await ctx.core.transaction(async () => {
			if (holder === 'borrower') {
				await ctx.db.run(`DELETE FROM record_fields WHERE plugin = 'pricing' AND field = '${FIELD}' AND entity = 'borrower' AND entity_id = ?`, who);
				if (list) await ctx.db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('pricing', '${FIELD}', 'borrower', ?, ?, ?)`, who, made, String(list));
			} else {
				await ctx.db.run(`DELETE FROM ${PLCO} WHERE company_id = ?`, who);
				if (list) await ctx.db.run(`INSERT INTO ${PLCO} (company_id, made, list_id, set_at, set_by) VALUES (?, ?, ?, ?, ?)`, who, made, list, ctx.now.toISOString(), ctx.staffId);
			}
		});
		await ctx.core.audit('price_list_given', holder === 'borrower' ? 'borrower' : 'crm_company', who, { list: list ?? 0 });
		return { ok: true, message: list ? 'Saved. New invoices and quotes for them are priced with it.' : 'Taken off: they pay full day rates on new invoices.' };
	}
};
