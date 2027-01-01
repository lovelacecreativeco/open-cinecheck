// Consigned gear on its own page: an item's, or a counted model's. Whose it is and what they get, a form to change the share,
// and, for gear that is all yours, a small way in. Owners, statements and payouts keep their pages (consign.ts).
import type { Block, FieldBlock, PartOf, RecordPart, StaffContext } from '../../lib/plugin-api.ts';
import { day, toDay } from '../kit.ts';
import { CI, CS, consignNumber, ownerChoices, ownerName, shareFields, shareText, type Consignment } from './consign.ts';
import { cur } from './rules.ts';
import { SI } from './tables.ts';

const hidden = (name: string, value: string | number): FieldBlock => ({ name, label: '', type: 'hidden', value });
const wall = (d: string) => day(`${d}T12:00:00Z`, 'UTC');
const NOBODY = 'An owner no longer on the list';
const WAY_IN = 'It belongs to somebody else';

/** The form that takes this gear on consignment from today, or nothing while there is nobody it could belong to. */
async function wayIn(ctx: StaffContext, title: string, fields: FieldBlock[]): Promise<Block[]> {
	const owners = await ownerChoices(ctx);
	if (!owners.length) return [];
	return [{
		type: 'fold', title, blocks: [{
			type: 'form', action: 'consign', submit: 'Consign it', fields: [
				{ name: 'owner', label: 'Owner', type: 'select', required: true, search: true, options: owners }, ...fields, ...shareFields(cur(ctx.settings)),
				hidden('start', toDay(ctx.now, ctx.zone)), { name: 'end', label: 'Ends', type: 'date', hint: 'Leave empty when no end is agreed.' }
			]
		}]
	}];
}
const changeForm = (c: Consignment, currency: string): Block => ({
	type: 'fold', title: 'Change their share',
	...(c.units > 1 ? { note: `For all ${c.units} pieces of ${consignNumber(c.id)}.` } : {}),
	blocks: [{ type: 'form', action: 'share', submit: 'Save the share', fields: [hidden('id', c.id), ...shareFields(currency, c)] }]
});

async function itemPart(ctx: StaffContext, id: number): Promise<RecordPart | null> {
	const i = await ctx.db.get<{ code: string; model_id: number; status: string }>(`SELECT code, model_id, status FROM items WHERE id = ?`, id);
	if (!i) return null;
	const c = await ctx.db.get<Consignment>(`SELECT c.* FROM ${CS} c JOIN ${CI} x ON x.consignment_id = c.id WHERE x.item_id = ?`, id);
	if (c) {
		const now = c.status === 'active', currency = cur(ctx.settings);
		return {
			title: 'Consigned', page: 'consignment', link: { label: 'What it earned', href: `/p/supply/consignment?id=${c.id}` },
			blocks: [
				{
					type: 'facts', items: [
						{ label: 'Owner', value: (await ownerName(ctx, c.owner)) ?? NOBODY }, { label: 'Their share', value: shareText(c, currency) },
						{ label: now ? 'Since' : 'From', value: wall(c.start_on) }, ...(c.end_on ? [{ label: now ? 'Ends' : 'Ended', value: wall(c.end_on) }] : [])
					]
				},
				...(now ? [changeForm(c, currency)] : [])
			]
		};
	}
	// Gear rented from somebody else for a while has an owner already, and retired gear earns nobody anything.
	if (i.status === 'retired' || (await ctx.db.get(`SELECT 1 AS x FROM ${SI} WHERE item_id = ?`, id))) return null;
	const blocks = await wayIn(ctx, WAY_IN, [hidden('gear', i.model_id), hidden('codes', i.code)]);
	return blocks.length ? { title: 'Owner', page: 'consignment', blocks } : null;
}

async function modelPart(ctx: StaffContext, id: number): Promise<RecordPart | null> {
	const m = await ctx.db.get<{ tracking: string; on_hand: number; option_label: string }>(`SELECT tracking, on_hand, option_label FROM models WHERE id = ?`, id);
	if (m?.tracking !== 'bulk') return null;
	const options = await ctx.db.all<{ id: number; name: string; on_hand: number }>(`SELECT id, name, on_hand FROM model_options WHERE model_id = ? ORDER BY lower(name)`, id);
	const live = await ctx.db.all<Consignment>(`SELECT * FROM ${CS} WHERE model_id = ? AND counted = 1 AND status = 'active' ORDER BY id`, id), currency = cur(ctx.settings);
	const blocks: Block[] = [];
	if (live.length) {
		const rows = [];
		for (const c of live) rows.push({
			cells: [
				{ text: (await ownerName(ctx, c.owner)) ?? NOBODY, href: `/p/supply/consignment?id=${c.id}` },
				`${c.units}${c.option_id ? ` × ${options.find((o) => Number(o.id) === Number(c.option_id))?.name ?? ''}` : ''}`, shareText(c, currency), c.end_on ? wall(c.end_on) : 'No end'
			]
		});
		blocks.push({ type: 'table', caption: 'Consigned pieces', columns: ['Owner', 'Pieces', 'Their share', 'Ends'], rows });
		// With several owners each one's share is changed on its own page, a press on the name away.
		if (live.length === 1) blocks.push(changeForm(live[0], currency));
	}
	const stock = options.length ? options.reduce((n, o) => n + Number(o.on_hand), 0) : Number(m.on_hand), taken = live.reduce((n, c) => n + Number(c.units), 0);
	if (stock > taken)
		blocks.push(...await wayIn(ctx, live.length ? 'More of them belong to somebody else' : 'Some of them belong to somebody else', [
			options.length
				? { name: 'gear', label: m.option_label.trim() || 'Option', type: 'select', required: true, options: options.map((o) => ({ value: `${id}:${o.id}`, label: o.name })) }
				: hidden('gear', id),
			{ name: 'units', label: 'How many pieces are theirs', type: 'number', min: 1, max: stock - taken, required: true }
		]));
	return blocks.length ? { title: live.length ? 'Consigned pieces' : 'Owner', page: 'consignment', blocks } : null;
}

/** What an item's and a counted model's own page says of whose it is. */
export const ownerPart = (ctx: StaffContext, e: PartOf): Promise<RecordPart | null> | null =>
	(e.kind === 'item' ? itemPart(ctx, e.id) : e.kind === 'model' ? modelPart(ctx, e.id) : null);
