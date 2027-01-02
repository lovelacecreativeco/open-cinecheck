// Deals: work somebody may give, from the first email to won or lost. One list of stages for everybody; each stage is
// open, won or lost, so the words are the owner's and the sums still know what a deal came to.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import { linkBlocks, linkDeal, unlinkDeal } from './deal-links.ts';
import type { Block, FieldBlock, HookContext, PageContext, PluginDb, PluginPage } from '../../lib/plugin-api.ts';
import { formatMoney, moneyInputText, parseMoney } from '../../lib/money.ts';
import { day, intOf, lw, mig, notice, str, toDay, when, namedBy, formWords as words } from '../kit.ts';
import { emailBlocks, mailsAbout, writeTo } from './mail.ts';
import { DE, ST, LO } from './deal-tables.ts';
export { DE, ST, LO } from './deal-tables.ts';


const CO = 'p_crm_companies', CT = 'p_crm_contacts';
export type StageKind = 'open' | 'won' | 'lost';
export interface Stage { id: number; name: string; kind: StageKind; sort: number }
export interface Deal {
	id: number; name: string; company_id: number | null; contact_id: number | null; stage_id: number; value_cents: number; close_on: string | null; owner_id: number | null; notes: string;
	lost_reason: string; booking_id: number | null; created_at: string; updated_at: string; stage_at: string; closed_at: string | null;
}
export interface DealRow extends Deal { stage: string; kind: StageKind; company: string | null; contact: string | null; owner: string | null; borrower_id: number | null; email: string | null }
/** The most stages, and the longest a name, a reason or a note may be. */
export const STAGES_MOST = 12, NAME = 120, REASON = 200, NOTE = 2000, VALUE_MOST = 100_000_000_00;

// The activity log and webhooks get ids, stages and amounts: a deal's name or reason may hold somebody's name.
export const dealMigration = mig(
	'003_deals',
	`CREATE TABLE ${ST} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('open', 'won', 'lost')), sort INTEGER NOT NULL);
	 INSERT INTO ${ST} (name, kind, sort) VALUES ('New', 'open', 1);
	 INSERT INTO ${ST} (name, kind, sort) VALUES ('Talking', 'open', 2);
	 INSERT INTO ${ST} (name, kind, sort) VALUES ('Quote sent', 'open', 3);
	 INSERT INTO ${ST} (name, kind, sort) VALUES ('Won', 'won', 4);
	 INSERT INTO ${ST} (name, kind, sort) VALUES ('Lost', 'lost', 5);
	 CREATE TABLE ${DE} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, company_id INTEGER REFERENCES ${CO}(id) ON DELETE SET NULL, contact_id INTEGER REFERENCES ${CT}(id) ON DELETE SET NULL,
	   stage_id INTEGER NOT NULL REFERENCES ${ST}(id), value_cents INTEGER NOT NULL DEFAULT 0, close_on TEXT, owner_id INTEGER, notes TEXT NOT NULL DEFAULT '', lost_reason TEXT NOT NULL DEFAULT '',
	   booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, stage_at TEXT NOT NULL, closed_at TEXT);
	 CREATE INDEX ${DE}_stage ON ${DE}(stage_id);
	 CREATE INDEX ${DE}_company ON ${DE}(company_id);
	 CREATE INDEX ${DE}_contact ON ${DE}(contact_id);
	 CREATE INDEX ${DE}_booking ON ${DE}(booking_id);
	 CREATE TABLE ${LO} (id INTEGER PRIMARY KEY, deal_id INTEGER NOT NULL REFERENCES ${DE}(id) ON DELETE CASCADE, at TEXT NOT NULL, staff_id INTEGER, kind TEXT NOT NULL CHECK (kind IN ('stage', 'note')), body TEXT NOT NULL);
	 CREATE INDEX ${LO}_deal ON ${LO}(deal_id);`
);

type Done<X = object> = ({ ok: true } & X) | { ok: false; message: string; field?: string };
const no = (message: string, field?: string): { ok: false; message: string; field?: string } => ({ ok: false, message, ...(field ? { field } : {}) });
const SELECT = `SELECT d.*, s.name AS stage, s.kind, co.name AS company, c.name AS contact, c.borrower_id, c.email, w.name AS owner FROM ${DE} d JOIN ${ST} s ON s.id = d.stage_id LEFT JOIN ${CO} co ON co.id = d.company_id LEFT JOIN ${CT} c ON c.id = d.contact_id LEFT JOIN staff w ON w.id = d.owner_id`;
const plain = (d: DealRow): DealRow =>
	({
		...d, id: Number(d.id), value_cents: Number(d.value_cents), stage_id: Number(d.stage_id),
		company_id: d.company_id === null ? null : Number(d.company_id), contact_id: d.contact_id === null ? null : Number(d.contact_id),
		owner_id: d.owner_id === null ? null : Number(d.owner_id), booking_id: d.booking_id === null ? null : Number(d.booking_id),
		borrower_id: d.borrower_id === null ? null : Number(d.borrower_id)
	});
export const stagesOf = async (db: PluginDb): Promise<Stage[]> =>
	(await db.all<Stage>(`SELECT * FROM ${ST} ORDER BY CASE kind WHEN 'open' THEN 0 WHEN 'won' THEN 1 ELSE 2 END, sort, id`)).map((s) => ({ ...s, id: Number(s.id), sort: Number(s.sort) }));
export const dealOf = async (db: PluginDb, id: number): Promise<DealRow | undefined> => { const d = await db.get<DealRow>(`${SELECT} WHERE d.id = ?`, id); return d && plain(d); };
/** Deals that fit, the one that waited longest first. */
export const dealsWhere = async (db: PluginDb, where: string, args: Array<string | number>, most = 200): Promise<DealRow[]> =>
	(await db.all<DealRow>(`${SELECT} WHERE ${where} ORDER BY d.stage_at, d.id LIMIT ?`, ...args, most)).map(plain);
export const currencyOf = async (core: HookContext['core']) => (await core.currency?.()) ?? 'USD';

/** What can be written about a deal. A field that is left out stays as it is. */
export interface DealInput {
	name?: string; company_id?: number | null; contact_id?: number | null; value_cents?: number; close_on?: string | null;
	owner_id?: number | null; notes?: string; booking_id?: number | null; stage_id?: number
}
/** Adds a deal, or changes one. A contact brings their company along when none is chosen. */
export async function saveDeal(ctx: Ctx, id: number | null, i: DealInput): Promise<Done<{ id: number }>> {
	return ctx.core.transaction(async () => {
		const had = id ? await dealOf(ctx.db, id) : undefined;
		if (id && !had) return no('That deal isn’t here any more.');
		const v = {
			name: had?.name ?? '', company_id: had?.company_id ?? null, contact_id: had?.contact_id ?? null, value_cents: had?.value_cents ?? 0,
			close_on: had?.close_on ?? null, owner_id: had ? had.owner_id : ctx.staffId, notes: had?.notes ?? '',
			booking_id: had?.booking_id ?? null, ...Object.fromEntries(Object.entries(i).filter(([, x]) => x !== undefined))
		} as Required<Omit<DealInput, 'stage_id'>>;
		v.name = v.name.replace(/\s+/g, ' ').trim();
		if (!v.name) return no('Say what it is about: “Spring commercial, two weeks”.', 'name');
		if (v.name.length > NAME) return no(`Keep the name under ${NAME} characters.`, 'name');
		if (v.notes.length > NOTE) return no(`Keep it under ${NOTE} characters.`, 'notes');
		if (!Number.isInteger(v.value_cents) || v.value_cents < 0 || v.value_cents > VALUE_MOST) return no('Write an amount like 2500 or 2,500.00.', 'value');
		if (v.close_on && (!/^\d{4}-\d{2}-\d{2}$/.test(v.close_on) || Number.isNaN(Date.parse(v.close_on)))) return no('Choose a day.', 'close_on');
		const there = async (table: string, x: number | null) => !x || !!(await ctx.db.get(`SELECT 1 AS x FROM ${table} WHERE id = ?`, x));
		if (!(await there(CT, v.contact_id))) return no('Choose somebody from the list.', 'contact');
		if (v.contact_id
			&& !v.company_id
			&& (!had || v.contact_id !== had.contact_id)) v.company_id = (await ctx.db.get<{ c: number | null }>(`SELECT company_id AS c FROM ${CT} WHERE id = ?`, v.contact_id))?.c
			?? null;
		if (!(await there(CO, v.company_id))) return no('Choose a company from the list.', 'company');
		if (!(await there('bookings', v.booking_id))) return no('No booking has that number.', 'booking');
		if (v.owner_id && v.owner_id !== had?.owner_id && !(await ctx.core.staff()).some((s) => s.id === v.owner_id)) return no('Choose somebody from the list.', 'owner');
		const now = ctx.now.toISOString(), cols = ['name', 'company_id', 'contact_id', 'value_cents', 'close_on', 'owner_id', 'notes', 'booking_id'] as const;
		if (had) {
			await ctx.db.run(
				`UPDATE ${DE} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
				...cols.map((c) => v[c] || (c === 'name' || c === 'notes' ? '' : c === 'value_cents' ? 0 : null)), now, had.id
			);
			await ctx.core.audit('crm_deal_saved', 'crm_deal', had.id, {});
			if (i.stage_id && i.stage_id !== had.stage_id) { const m = await moveDeal(ctx, had.id, i.stage_id, ''); if (!m.ok) return m; }
			return { ok: true, id: had.id };
		}
		const stages = await stagesOf(ctx.db), stage = i.stage_id ? stages.find((s) => s.id === i.stage_id) : stages.find((s) => s.kind === 'open');
		if (!stage) return no('Choose a stage from the list.', 'stage');
		const made = Number((await ctx.db.run(
			`INSERT INTO ${DE} (${cols.join(', ')}, stage_id, created_at, updated_at, stage_at, closed_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?, ?, ?, ?)`,
			...cols.map((c) => v[c] || (c === 'name' || c === 'notes' ? '' : c === 'value_cents' ? 0 : null)), stage.id, now, now, now,
			stage.kind === 'open' ? null : now
		)).lastInsertRowid);
		await ctx.core.audit('crm_deal_added', 'crm_deal', made, { stage: stage.name });
		if (stage.kind !== 'open') await ctx.core.audit(stage.kind === 'won' ? 'crm_deal_won' : 'crm_deal_lost', 'crm_deal', made, { value_cents: v.value_cents });
		return { ok: true, id: made };
	});
}
/**
 * Moves a deal to another stage. Won and lost close it; an open one opens it again.
 * @param reason Why it was lost, in a few words; kept only for a lost one.
 */
export async function moveDeal(ctx: Ctx, id: number, stageId: number, reason: string): Promise<Done<{ stage: Stage; same?: true }>> {
	return ctx.core.transaction(async () => {
		const d = await dealOf(ctx.db, id), stage = (await stagesOf(ctx.db)).find((s) => s.id === stageId), why = reason.replace(/\s+/g, ' ').trim();
		if (!d) return no('That deal isn’t here any more.');
		if (!stage) return no('Choose a stage from the list.', 'stage');
		if (why.length > REASON) return no(`Keep the reason under ${REASON} characters.`, 'reason');
		if (stage.id === d.stage_id && (stage.kind !== 'lost' || !why || why === d.lost_reason)) return { ok: true, stage, same: true };
		const now = ctx.now.toISOString(), lost = stage.kind === 'lost' ? why || (d.kind === 'lost' ? d.lost_reason : '') : '';
		await ctx.db.run(
			`UPDATE ${DE} SET stage_id = ?, stage_at = ?, closed_at = ?, lost_reason = ?, updated_at = ? WHERE id = ?`, stage.id,
			stage.id === d.stage_id ? d.stage_at : now, stage.kind === 'open' ? null : d.kind === stage.kind ? d.closed_at : now, lost, now, id
		);
		if (stage.id !== d.stage_id) {
			await ctx.db.run(`INSERT INTO ${LO} (deal_id, at, staff_id, kind, body) VALUES (?, ?, ?, 'stage', ?)`, id, now, ctx.staffId, `${d.stage} → ${stage.name}${lost ? `: ${lost}` : ''}`);
			await ctx.core.audit('crm_deal_moved', 'crm_deal', id, { from: d.stage, to: stage.name });
			if (stage.kind !== 'open' && d.kind !== stage.kind) await ctx.core.audit(stage.kind === 'won' ? 'crm_deal_won' : 'crm_deal_lost', 'crm_deal', id, { value_cents: d.value_cents });
		}
		return { ok: true, stage };
	});
}
export async function noteDeal(ctx: Ctx, id: number, body: string): Promise<Done<{ id: number }>> {
	if (!(await dealOf(ctx.db, id))) return no('That deal isn’t here any more.');
	if (!body.trim()) return no('Write the note first.', 'body');
	if (body.length > NOTE) return no(`Keep it under ${NOTE} characters.`, 'body');
	const made = Number((await ctx.db.run(`INSERT INTO ${LO} (deal_id, at, staff_id, kind, body) VALUES (?, ?, ?, 'note', ?)`, id, ctx.now.toISOString(), ctx.staffId, body.trim())).lastInsertRowid);
	await ctx.core.audit('crm_deal_noted', 'crm_deal', id, { note: made });
	return { ok: true, id: made };
}
export async function deleteDeal(ctx: Ctx, id: number): Promise<boolean> {
	const d = await dealOf(ctx.db, id);
	if (!d) return false;
	await ctx.db.run(`DELETE FROM ${DE} WHERE id = ?`, id);
	await ctx.core.audit('crm_deal_deleted', 'crm_deal', id, {});
	return true;
}
/** Adds a stage, or gives one another name or place. What it means (open, won or lost) stays as it was made. */
export async function saveStage(ctx: Ctx, id: number | null, i: { name: string; kind: StageKind; place: number | null }): Promise<Done<{ id: number }>> {
	return ctx.core.transaction(async () => {
		const all = await stagesOf(ctx.db), had = id ? all.find((s) => s.id === id) : undefined, name = i.name.replace(/\s+/g, ' ').trim();
		if (id && !had) return no('That stage isn’t here any more.');
		if (!name || name.length > 40) return no('Give it a name, up to 40 characters.', 'name');
		if (all.some((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) return no('There is a stage with that name already.', 'name');
		if (!had && all.length >= STAGES_MOST) return no(`${STAGES_MOST} stages are the most: a board with more can’t be read.`, 'name');
		const kind = had?.kind ?? i.kind, like = all.filter((s) => s.kind === kind && s.id !== id);
		const made = had ? had.id : Number((await ctx.db.run(`INSERT INTO ${ST} (name, kind, sort) VALUES (?, ?, 0)`, name, kind)).lastInsertRowid);
		if (had) await ctx.db.run(`UPDATE ${ST} SET name = ? WHERE id = ?`, name, made);
		const place = i.place ?? (had ? all.filter((s) => s.kind === kind).findIndex((s) => s.id === id) + 1 : like.length + 1), order = [...like.map((s) => s.id)];
		order.splice(Math.max(0, Math.min(order.length, place - 1)), 0, made);
		for (const [n, x] of order.entries()) await ctx.db.run(`UPDATE ${ST} SET sort = ? WHERE id = ?`, n + 1, x);
		await ctx.core.audit('crm_stage_saved', 'plugin', null, { stage: name });
		return { ok: true, id: made };
	});
}
export async function dropStage(ctx: Ctx, id: number): Promise<Done> {
	return ctx.core.transaction(async () => {
		const all = await stagesOf(ctx.db), s = all.find((x) => x.id === id);
		if (!s) return no('That stage isn’t here any more.');
		if (all.filter((x) => x.kind === s.kind).length === 1) return no(
			`There has to be one stage for ${s.kind === 'open' ? 'open deals' : `deals that are ${s.kind}`}. Give this one another name instead.`
		);
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${DE} WHERE stage_id = ?`, id))?.n ?? 0);
		if (n) return no(`${n} ${n === 1 ? 'deal is' : 'deals are'} in it. Move ${n === 1 ? 'it' : 'them'} to another stage first.`);
		await ctx.db.run(`DELETE FROM ${ST} WHERE id = ?`, id);
		await ctx.core.audit('crm_stage_deleted', 'plugin', null, { stage: s.name });
		return { ok: true };
	});
}

// ---------- pages ----------

const DAY = 86_400_000;
export const card = (d: DealRow, now: Date, zone: string, currency: string) => ({
	id: d.id, name: d.name, who: d.company ?? d.contact ?? '', owner: d.owner ?? '', value: d.value_cents
		? formatMoney(d.value_cents, currency)
		: '', close: d.close_on ? day(`${d.close_on}T12:00:00Z`, 'UTC') : '',
	late: d.kind === 'open' && !!d.close_on && d.close_on < toDay(now, zone), days: Math.max(0, Math.floor((now.getTime() - Date.parse(d.stage_at)) / DAY)), stage: d.stage_id, reason: d.lost_reason
});
/** Cards in a column of the board, and deals of one stage in the list. */
const PER_STAGE = 50, LISTED = 500;
/** Every open deal and what was closed in the last 30 days, as a list. `?view=board` shows the same as a board, a column for each stage. */
export const boardPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			who = p.get('who') === 'mine' ? ctx.staffId : intOf(p, 'who'),
			stages = await stagesOf(ctx.db),
			currency = await currencyOf(ctx.core),
			since = new Date(ctx.now.getTime() - 30 * DAY).toISOString(),
			view = p.get('view') === 'board' ? 'board' as const : 'list' as const, columns = [], rows: Extract<Block, { type: 'table' }>['rows'] = [], open = { count: 0, cents: 0 };
		for (const s of stages) {
			const where = `d.stage_id = ?${who ? ' AND d.owner_id = ?' : ''}${s.kind === 'open' ? '' : ' AND d.closed_at >= ?'}`, args = [s.id, ...(who ? [who] : []), ...(s.kind === 'open' ? [] : [since])];
			const sum = await ctx.db.get<{ n: number; v: number }>(`SELECT count(*) AS n, coalesce(sum(value_cents), 0) AS v FROM ${DE} d WHERE ${where}`, ...args),
				deals = await dealsWhere(ctx.db, where, args, view === 'board' ? PER_STAGE : LISTED), cards = deals.map((d) => card(d, ctx.now, ctx.zone, currency));
			if (s.kind === 'open') { open.count += Number(sum!.n); open.cents += Number(sum!.v); }
			columns.push({
				id: s.id, name: s.name, kind: s.kind, count: Number(sum!.n), value: Number(sum!.v) ? formatMoney(Number(sum!.v), currency) : '',
				deals: view === 'board' ? cards : []
			});
			if (view === 'list') rows.push(...cards.map((x, n) => ({
				cells: [
					{ text: x.name, href: `/p/crm/deal?id=${x.id}` }, x.who || '—', { text: s.name, tone: s.kind === 'won' ? 'ok' as const : s.kind === 'open' ? 'info' as const : undefined },
					{ text: x.value || '—', sort: deals[n].value_cents ?? 0 }, x.close ? { text: x.close, sort: deals[n].close_on!, ...(x.late ? { tone: 'danger' as const, note: 'Passed' } : {}) } : '—', x.owner || '—'
				]
			})));
		}
		const owners = await ctx.db.all<{ id: number; name: string }>(
			`SELECT DISTINCT w.id, w.name FROM ${DE} d JOIN staff w ON w.id = d.owner_id JOIN ${ST} s ON s.id = d.stage_id AND s.kind = 'open' ORDER BY w.name`
		);
		return {
			title: 'Deals', up: { label: 'CRM', href: '/p/crm' }, columns, stages: stages.map(({ id, name, kind }) => ({ id, name, kind })),
			tables: view === 'list' && rows.length ? [{ type: 'table', caption: 'Deals', columns: ['Deal', 'Who it is for', 'Stage', 'May bring', 'Decided by', 'Who looks after it'], figures: [3], people: [5], rows, empty: 'No deals here.' }] : [],
			who: p.get('who') ?? '', view, open: { count: open.count, value: open.cents ? formatMoney(open.cents, currency) : '' },
			owners: owners.map((o) => ({ id: Number(o.id), name: o.name })).filter((o) => o.id !== ctx.staffId),
			any: !!(await ctx.db.get(`SELECT 1 AS x FROM ${DE}`)), admin: ctx.staffRole === 'admin', most: PER_STAGE,
			saved: SAID[p.get('saved') ?? ''] ?? ''
		};
	},
	actions: {
		async move(ctx) {
			const r = await moveDeal(ctx, intOf(ctx.form, 'id') ?? 0, intOf(ctx.form, 'stage') ?? 0, str(ctx.form, 'reason', REASON + 1));
			return r.ok
				? { ok: true, message: r.same ? 'It is there already.' : r.stage.kind === 'won' ? `Won: it is in ${r.stage.name}.` : r.stage.kind === 'lost' ? `Moved to ${r.stage.name}. Open it to say why.` : `Moved to ${r.stage.name}.` }
				: { ok: false, message: r.message };
		}
	}
};
const SAID: Record<string, string> = { deleted: 'The deal is deleted.' };
const back = { label: 'Deals', href: '/p/crm/deals' };
async function fieldsOf(ctx: PageContext, d: Partial<DealRow>, stages: Stage[] | null): Promise<FieldBlock[]> {
	const cos = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${CO} ORDER BY lower(name), id LIMIT 5000`),
		cts = await ctx.db.all<{ id: number; name: string; company: string | null }>(
			`SELECT c.id, c.name, co.name AS company FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id ORDER BY lower(c.name), c.id LIMIT 5000`
		),
		staff = await ctx.core.staff();
	const none = { value: '', label: '—' }, currency = await currencyOf(ctx.core);
	return [
		{ name: 'name', label: 'What it is about', type: 'text', max: 60, required: true, value: d.name ?? '', maxLength: NAME, hint: '“Spring commercial, two weeks”.' },
		{
			name: 'contact', label: 'Person', type: 'select', value: d.contact_id ? String(d.contact_id) : '',
			options: [none, ...cts.map((c) => ({ value: String(c.id), label: c.company ? `${c.name} (${c.company})` : c.name }))], search: true,
			hint: 'Their company comes along when you leave it empty.'
		},
		{ name: 'company', label: 'Company', type: 'select', value: d.company_id ? String(d.company_id) : '', options: [none, ...cos.map((c) => ({ value: String(c.id), label: c.name }))], search: true },
		{ name: 'value', label: `What it may bring (${currency})`, type: 'text', value: d.value_cents ? moneyInputText(d.value_cents) : '' },
		...(stages
			? [{ name: 'stage', label: 'Stage', type: 'select' as const, required: true, value: String(d.stage_id ?? stages[0].id), options: stages.map((s) => ({ value: String(s.id), label: s.name })) }]
			: []),
		{ name: 'close_on', label: 'Decided by', type: 'date', value: d.close_on ?? '', hint: 'When you expect a yes or a no.' },
		{
			name: 'owner', label: 'Who looks after it', type: 'select', value: String(d.owner_id ?? (d.id ? '' : ctx.staffId)),
			options: [none, ...staff.map((s) => ({ value: String(s.id), label: s.name }))]
		},
		{ name: 'booking', label: 'Booking number', type: 'text', max: 12, value: d.booking_id ? String(d.booking_id) : '', hint: 'Once there is one.' },
		{ name: 'notes', label: 'About it', type: 'textarea', value: d.notes ?? '', maxLength: NOTE }
	] as FieldBlock[];
}
async function readForm(ctx: PageContext & { form: FormData }): Promise<Done<{ v: DealInput }>> {
	const f = ctx.form, money = str(f, 'value', 40), cents = money ? parseMoney(money, VALUE_MOST) : 0, booking = str(f, 'booking', 12).replace(/^#/, '');
	if (cents === null) return no('Write an amount like 2500 or 2,500.00.', 'value');
	if (booking && !/^\d{1,9}$/.test(booking)) return no('Write the booking’s number, like 214.', 'booking');
	return {
		ok: true,
		v: {
			name: str(f, 'name', NAME + 1), company_id: intOf(f, 'company'), contact_id: intOf(f, 'contact'), value_cents: cents,
			close_on: str(f, 'close_on', 10) || null, owner_id: intOf(f, 'owner'), notes: str(f, 'notes', NOTE + 1),
			booking_id: booking ? Number(booking) : null, ...(f.has('stage') ? { stage_id: intOf(f, 'stage') ?? 0 } : {})
		}
	};
}
const bad = (f: FormData, r: { message: string; field?: string }) => ({ ok: false, message: r.message, ...(r.field ? { errors: { [r.field]: r.message } } : {}), values: words(f) });
export const dealPage: PluginPage = {
	record: { kind: 'crm_deal', name: 'A deal', named: namedBy('p_crm_deals') },
	async load(ctx) {
		const p = ctx.url.searchParams, id = intOf(p, 'id'), stages = await stagesOf(ctx.db);
		if (!id) {
			const contact = intOf(p, 'contact'), company = intOf(p, 'company'), to = stages.find((s) => s.kind === 'open' && s.id === intOf(p, 'stage')) ?? stages[0];
			return {
				title: 'Add a deal', up: back,
				blocks: [{
					type: 'form', action: 'save', submit: 'Add the deal',
					fields: await fieldsOf(ctx, { contact_id: contact, company_id: company, stage_id: to.id }, stages.filter((s) => s.kind === 'open'))
				} as Block]
			};
		}
		const d = await dealOf(ctx.db, id);
		if (!d) return { title: 'Deal', up: back, blocks: [notice('error', 'That deal isn’t here', 'It may have been deleted.')] };
		const currency = await currencyOf(ctx.core),
			log = await ctx.db.all<{ at: string; kind: string; body: string; who: string | null }>(
				`SELECT l.at, l.kind, l.body, w.name AS who FROM ${LO} l LEFT JOIN staff w ON w.id = l.staff_id WHERE l.deal_id = ? ORDER BY l.id DESC LIMIT 200`,
				id
			),
			saved = p.get('saved');
		const mails = await mailsAbout(ctx, [{ kind: 'crm_deal', id }]), write = d.email ? await writeTo(ctx, d.contact ?? '', d.email, d.name) : null;
		const facts = [
			{ label: 'Stage', value: `${d.stage}, since ${day(d.stage_at, ctx.zone)}` }, { label: 'What it may bring', value: d.value_cents ? formatMoney(d.value_cents, currency) : '' }, {
				label: d.closed_at ? 'Closed' : 'Decided by',
				value: d.closed_at ? day(d.closed_at, ctx.zone) : d.close_on ? day(`${d.close_on}T12:00:00Z`, 'UTC') : ''
			},
			{ label: 'Who looks after it', value: d.owner ?? '' }, { label: 'Why it was lost', value: d.lost_reason }
		].filter((f) => f.value);
		const links = [
			...(d.company_id ? [{ label: `Open ${d.company}`, href: `/p/crm/company?id=${d.company_id}` }] : []),
			...(d.contact_id ? [{ label: `Open ${d.contact}`, href: `/p/crm/contact?id=${d.contact_id}` }] : []), ...(write ? [write] : []),
			...(d.booking_id
				? [{ label: `Open ${lw(ctx.terms.booking, 'booking')} #${d.booking_id}`, href: `/bookings/${d.booking_id}` }]
				: d.borrower_id && d.kind !== 'lost' ? [{ label: `Make a ${lw(ctx.terms.booking, 'booking')} for ${d.contact}`, href: `/bookings/new?borrower=${d.borrower_id}` }] : [])
		];
		const said: Record<string, string> = { 1: 'Saved.', note: 'Note added.', linked: 'It is on the deal.', off: 'It is off the deal.', moved: `It is in ${d.stage} now.` };
		const blocks: Block[] = [
			...(saved && said[saved] ? [notice('ok', said[saved])] : []),
			{ type: 'facts', items: facts }, ...(links.length ? [{ type: 'links' as const, style: 'plain' as const, items: links }] : []), ...(d.notes ? [{ type: 'text' as const, text: d.notes }] : []),
			{
				type: 'form', id: 'move', title: 'Move it', action: 'move', submit: 'Move', inline: true,
				fields: [
					{ name: 'id', label: 'id', type: 'hidden', value: id },
					{
						name: 'stage', label: 'To', type: 'select', required: true,
						value: String(
							stages.find((s) => s.kind === 'open' && s.id !== d.stage_id && s.sort > (d.kind === 'open' ? stages.find((x) => x.id === d.stage_id)!.sort : 0))?.id
								?? stages.find((s) => s.kind === 'won')!.id
						),
						options: stages.filter((s) => s.id !== d.stage_id || s.kind === 'lost').map((s) => ({ value: String(s.id), label: s.name }))
					},
					{ name: 'reason', label: 'Why, when it is lost', type: 'text', value: d.lost_reason, maxLength: REASON }
				]
			} as Block,
			...(await linkBlocks(ctx, id)),
			...emailBlocks(mails, ctx.zone),
			{
				type: 'section', title: 'What happened', id: 'log',
				blocks: [{
					type: 'table', caption: 'What happened', columns: ['When', 'What', 'Who'],
					empty: 'Nothing yet. Notes and every move from stage to stage stand here.',
					rows: log.map((l) => ({ cells: [when(l.at, ctx.zone), l.body, l.who ?? '—'] }))
				}]
			},
			{
				type: 'form', id: 'note-form', title: 'Add a note', action: 'note', submit: 'Add the note',
				fields: [{ name: 'id', label: 'id', type: 'hidden', value: id }, { name: 'body', label: 'Note', type: 'textarea', required: true, maxLength: NOTE }]
			} as Block,
			{
				type: 'fold', title: 'Change details', id: 'details',
				blocks: [{ type: 'form', action: 'save', submit: 'Save', fields: [{ name: 'id', label: 'id', type: 'hidden', value: id }, ...(await fieldsOf(ctx, d, null))] } as Block]
			}
		];
		if (ctx.staffRole === 'admin') blocks.push({
			type: 'fold', title: 'Delete this deal', id: 'delete', note: 'Administrators',
			blocks: [{
				type: 'table', caption: 'Delete', columns: ['Deal', 'What happens'],
				rows: [{
					cells: [d.name, 'Its notes go too, and it is no longer in the reports. A deal that came to nothing is better moved to a lost stage.'],
					actions: [{ label: 'Delete the deal', action: 'drop', values: { id }, confirm: `Delete ${d.name} for good? It can’t be brought back.`, tone: 'danger' }]
				}]
			}]
		});
		return { title: d.name, up: back, blocks };
	},
	adminActions: ['drop'],
	actions: {
		async save(ctx) {
			const read = await readForm(ctx), id = intOf(ctx.form, 'id');
			if (!read.ok) return bad(ctx.form, read);
			const r = await saveDeal(ctx, id, read.v);
			return r.ok ? { redirect: `/p/crm/deal?id=${r.id}&saved=1` } : bad(ctx.form, r);
		},
		async move(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, r = await moveDeal(ctx, id, intOf(ctx.form, 'stage') ?? 0, str(ctx.form, 'reason', REASON + 1));
			return r.ok ? { redirect: `/p/crm/deal?id=${id}&saved=moved` } : bad(ctx.form, r);
		},
		async note(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, r = await noteDeal(ctx, id, str(ctx.form, 'body', NOTE + 1));
			return r.ok ? { redirect: `/p/crm/deal?id=${id}&saved=note` } : bad(ctx.form, r);
		},
		async link(ctx) {
			const id = intOf(ctx.form, 'deal') ?? 0, r = await linkDeal(ctx, id, str(ctx.form, 'kind', 40), intOf(ctx.form, 'record') ?? 0);
			return r.ok ? { redirect: `/p/crm/deal?id=${id}&saved=linked` } : { ...r, ...(r.field ? { errors: { [r.field]: r.message } } : {}) };
		},
		async unlink(ctx) { const r = await unlinkDeal(ctx, intOf(ctx.form, 'link') ?? 0); return r.ok ? { redirect: `/p/crm/deal?id=${r.deal}&saved=off` } : r; },
		async drop(ctx) { return (await deleteDeal(ctx, intOf(ctx.form, 'id') ?? 0)) ? { redirect: '/p/crm/deals?saved=deleted' } : { ok: false, message: 'That deal isn’t here any more.' }; }
	}
};
const KIND: Record<StageKind, string> = { open: 'Still open', won: 'Won: it is closed', lost: 'Lost: it is closed' };
export const stagesPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const stages = await stagesOf(ctx.db),
			n = new Map((await ctx.db.all<{ stage_id: number; n: number }>(`SELECT stage_id, count(*) AS n FROM ${DE} GROUP BY stage_id`)).map((r) => [Number(r.stage_id), Number(r.n)])),
			saved = ctx.url.searchParams.get('saved');
		const place = (s: Stage) => stages.filter((x) => x.kind === s.kind).findIndex((x) => x.id === s.id) + 1;
		return { title: 'Stages of a deal', up: back, intro: 'One list for everybody. A deal goes through the open ones, left to right on the board, until it is won or lost.', blocks: [
			...(saved ? [notice('ok', saved === 'gone' ? 'The stage is deleted.' : 'Saved.')] : []),
			{
				type: 'table', caption: 'Stages', columns: ['Stage', 'What it means', 'Deals in it'], figures: [2], ordered: true,
				rows: stages.map((s) =>
					({
						cells: [s.name, KIND[s.kind], n.get(s.id) ?? 0],
						actions: [{ label: 'Delete', name: `Delete ${s.name}`, action: 'drop', values: { id: s.id }, confirm: `Delete the stage “${s.name}”?`, tone: 'danger' as const }]
					}))
			} as Block,
			...stages.map((s): Block =>
				({
					type: 'fold', id: `stage-${s.id}`, title: `Change “${s.name}”`,
					blocks: [{
						type: 'form', action: 'save', submit: 'Save',
						fields: [
							{ name: 'id', label: 'id', type: 'hidden', value: s.id },
							{ name: 'name', label: 'Name', type: 'text', max: 60, required: true, value: s.name, maxLength: 40 },
							{ name: 'place', label: 'Place among those like it', type: 'number', value: place(s), min: 1, max: STAGES_MOST }
						]
					} as Block]
				})),
			{
				type: 'form', id: 'new', title: 'Add a stage', action: 'save', submit: 'Add the stage',
				fields: [
					{ name: 'name', label: 'Name', type: 'text', max: 60, required: true, maxLength: 40 },
					{ name: 'kind', label: 'What it means', type: 'select', value: 'open', options: Object.entries(KIND).map(([value, label]) => ({ value, label })), hint: 'This can’t be changed later.' }
				]
			} as Block
		] };
	},
	actions: {
		async save(ctx) {
			const kind = str(ctx.form, 'kind', 10) as StageKind,
				r = await saveStage(ctx, intOf(ctx.form, 'id'), { name: str(ctx.form, 'name', 60), kind: kind in KIND ? kind : 'open', place: intOf(ctx.form, 'place') });
			return r.ok ? { redirect: `/p/crm/stages?saved=1&id=${r.id}` } : bad(ctx.form, r);
		},
		async drop(ctx) { const r = await dropStage(ctx, intOf(ctx.form, 'id') ?? 0); return r.ok ? { redirect: '/p/crm/stages?saved=gone' } : { ok: false, message: r.message }; }
	}
};
/** A company's or a contact's deals, open ones first. */
export async function dealsTable(ctx: PageContext, about: { companyId?: number; contactId?: number }): Promise<Block[]> {
	const rows = await dealsWhere(ctx.db, about.companyId ? 'd.company_id = ?' : 'd.contact_id = ?', [about.companyId ?? about.contactId ?? 0], 100), currency = await currencyOf(ctx.core);
	const add = `/p/crm/deal?${about.companyId ? `company=${about.companyId}` : `contact=${about.contactId}`}`;
	return [
		...(rows.length
			? [{
				type: 'table' as const, caption: 'Deals', columns: ['Deal', 'Stage', 'What it may bring', 'Who looks after it'], figures: [2],
				rows: [...rows.filter((d) => d.kind === 'open'), ...rows.filter((d) => d.kind !== 'open').reverse()].map((d) =>
					({ cells: [{ text: d.name, href: `/p/crm/deal?id=${d.id}` as const }, d.stage, d.value_cents ? formatMoney(d.value_cents, currency) : '—', d.owner ?? '—'] }))
			}]
			: []),
		{ type: 'links', style: 'plain', items: [{ label: 'Add a deal', href: add }] }
	];
}
