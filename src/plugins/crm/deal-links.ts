// What a deal has led to: its quotes, projects, contracts and the rest. A record says which deals it is part of on its own
// page, and is put on one from there, so nobody types a number.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { Block, HookContext, PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { namesOf, recordThere } from '../about-records.ts';
import { day, intOf, mig, notice, str } from '../kit.ts';
import { dealOf, dealsWhere } from './deals.ts';
import { DE } from './deal-tables.ts';

export const DL = 'p_crm_deal_links';
/** The kinds of record a deal leads to, when whatever keeps them is installed. */
export const LINK_KINDS: Record<string, string> = {
	quote: 'Quote', booking: 'Booking', project: 'Project', production: 'Production', contract: 'Contract', invoice: 'Invoice', purchase_order: 'Purchase order', subrental: 'Subrental', task: 'Task'
};
type Done = { ok: boolean; message: string; field?: string };
interface Link { id: number; deal_id: number; kind: string; record_id: number; at: string }
export const linkMigration = mig('004_deal_links', `CREATE TABLE ${DL} (id INTEGER PRIMARY KEY, deal_id INTEGER NOT NULL REFERENCES ${DE}(id) ON DELETE CASCADE, kind TEXT NOT NULL,
	record_id INTEGER NOT NULL, at TEXT NOT NULL, staff_id INTEGER, UNIQUE (deal_id, kind, record_id));
	CREATE INDEX ${DL}_record ON ${DL}(kind, record_id);`);

/** Says that a record is part of a deal. Said twice, it stays as it is. */
export async function linkDeal(ctx: Ctx, dealId: number, kind: string, id: number): Promise<Done> {
	const d = await dealOf(ctx.db, dealId), page = ((await ctx.core.recordPages?.()) ?? []).find((p) => p.kind === kind);
	if (!d) return { ok: false, field: 'deal', message: 'That deal isn’t here any more.' };
	if (!LINK_KINDS[kind] || !page) return { ok: false, field: 'kind', message: 'There is no page of that kind here.' };
	if (id < 1) return { ok: false, field: 'record', message: 'Give its number.' };
	if (!(await recordThere(ctx, kind, id))) return { ok: false, field: 'record', message: `${LINK_KINDS[kind]} #${id} isn’t here.` };
	const name = (await ctx.core.recordNames?.(kind, [id]))?.get(id) || `${LINK_KINDS[kind]} #${id}`;
	const r = await ctx.db.run(`INSERT INTO ${DL} (deal_id, kind, record_id, at, staff_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, dealId, kind, id, ctx.now.toISOString(), ctx.staffId);
	if (r.changes) await ctx.core.audit('crm_deal_linked', 'crm_deal', dealId, { kind, record: id });
	return { ok: true, message: `${name} is part of ${d.name}.` };
}
/** Takes one off its deal. The record itself stays. */
export async function unlinkDeal(ctx: Ctx, linkId: number): Promise<Done & { deal?: number }> {
	const l = await ctx.db.get<Link>(`SELECT * FROM ${DL} WHERE id = ?`, linkId);
	if (!l) return { ok: false, message: 'It isn’t on that deal any more.' };
	await ctx.db.run(`DELETE FROM ${DL} WHERE id = ?`, linkId);
	await ctx.core.audit('crm_deal_unlinked', 'crm_deal', Number(l.deal_id), { kind: l.kind, record: Number(l.record_id) });
	return { ok: true, deal: Number(l.deal_id), message: `${LINK_KINDS[l.kind] ?? 'It'} #${l.record_id} is off the deal.` };
}
/** On the deal's page: what it led to. */
export async function linkBlocks(ctx: PageContext, dealId: number): Promise<Block[]> {
	const rows = await ctx.db.all<Link>(`SELECT * FROM ${DL} WHERE deal_id = ? ORDER BY id DESC LIMIT 200`, dealId);
	if (!rows.length) return [];
	const name = await namesOf(ctx, rows.map((l) => ({ about_kind: l.kind, about_id: Number(l.record_id) })));
	return [{
		type: 'section', title: 'What came of it', id: 'links', blocks: [{
			type: 'table', caption: 'What came of it', columns: ['What', 'Put here'],
			rows: rows.map((l) => {
				const n = name({ about_kind: l.kind, about_id: Number(l.record_id) }), kind = LINK_KINDS[l.kind] ?? l.kind, text = n?.text ?? `${kind} #${l.record_id}`;
				return {
					cells: [{ text, href: n?.href, note: n && !text.startsWith(kind) ? kind : n ? undefined : 'Not here any more' }, day(l.at, ctx.zone)],
					actions: [{ label: 'Take it off', action: 'unlink', values: { link: l.id }, name: `Take it off: ${text}` }]
				};
			})
		}]
	}];
}
/** On a record's page: the deals it is part of, or a way to put it on one while a deal is open. */
export async function dealsOf(ctx: Pick<HookContext, 'db'>, kind: string, id: number): Promise<Array<{ label: string; href: string }>> {
	if (!LINK_KINDS[kind]) return [];
	const on = await ctx.db.all<{ id: number; name: string }>(`SELECT d.id, d.name FROM ${DL} l JOIN ${DE} d ON d.id = l.deal_id WHERE l.kind = ? AND l.record_id = ? ORDER BY d.id LIMIT 5`, kind, id);
	if (on.length) return on.map((d) => ({ label: `Deal: ${d.name}`, href: `/p/crm/deal?id=${d.id}` }));
	return kind !== 'booking' && kind !== 'task' && (await dealsWhere(ctx.db, "s.kind = 'open'", [], 1)).length ? [{ label: 'Put it on a deal', href: `/p/crm/put?kind=${kind}&id=${id}` }] : [];
}
/** Choosing the deal a record is part of. */
export const putPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, kind = p.get('kind') ?? '', id = intOf(p, 'id') ?? 0, up = { label: 'Deals', href: '/p/crm/deals' as const };
		if (!LINK_KINDS[kind] || !id) return {
			title: 'Put it on a deal', up,
			blocks: [notice('warn', 'Open it from the record’s own page', 'A quote, project or contract has a link “Put it on a deal”.')]
		};
		const deals = await dealsWhere(ctx.db, "s.kind <> 'lost'", [], 500);
		return {
			title: `Put ${LINK_KINDS[kind].toLowerCase()} #${id} on a deal`, up,
			blocks: [{
				type: 'form', action: 'put', submit: 'Put it on the deal',
				fields: [
					{ name: 'kind', label: 'Kind', type: 'hidden', value: kind }, { name: 'record', label: 'Number', type: 'hidden', value: id },
					{ name: 'deal', label: 'Deal', type: 'select', required: true, search: deals.length > 10, options: deals.map((d) => ({ value: d.id, label: `${d.name} (${d.stage})` })) }
				]
			}]
		};
	},
	actions: {
		async put(ctx) {
			const deal = intOf(ctx.form, 'deal') ?? 0, r = await linkDeal(ctx, deal, str(ctx.form, 'kind', 40), intOf(ctx.form, 'record') ?? 0);
			return r.ok ? { redirect: `/p/crm/deal?id=${deal}&saved=linked` } : { ...r, ...(r.field ? { errors: { [r.field]: r.message } } : {}) };
		}
	}
};
