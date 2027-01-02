// Incidents on the gear they are about: an item's, a kit's and a model's own page say what is wrong with it now and what was
// before, and take a report there. The list, the board and what is owed keep their pages (pages.ts).
import type { Block, FieldBlock, PartOf, RecordPart, StaffContext } from '../../lib/plugin-api.ts';
import { siteWords } from '../../lib/terms.ts';
import { when } from '../kit.ts';
import { modelsOf, partField, partsKnown, statusCell } from './pages.ts';
import { INCIDENT_KINDS } from './rules.ts';
import { BLOCKING, ID, T, type Incident } from './record.ts';

const hidden = (name: string, value: string | number): FieldBlock => ({ name, label: '', type: 'hidden', value });
/** How many settled ones are listed. The rest are on the list of every incident. */
const EARLIER = 10;

/** What the report form is filled in with for this record, and what its table is narrowed to; null for one that isn't there. */
async function about(ctx: StaffContext, e: PartOf): Promise<{ where: string; ids: number[]; models: number[]; gear: FieldBlock[] | null; units: boolean } | null> {
	if (e.kind === 'item' || e.kind === 'kit') {
		const r = await ctx.db.get<{ code: string; status: string }>(`SELECT code, status FROM ${e.kind}s WHERE id = ?`, e.id);
		if (!r) return null;
		// A piece is held by what is wrong with its kit, and a kit by what is wrong with a piece in it.
		const where = e.kind === 'item' ? '(t.item_id = ? OR t.kit_id = (SELECT kit_id FROM items WHERE id = ?))' : '(t.kit_id = ? OR t.item_id IN (SELECT id FROM items WHERE kit_id = ?))';
		const open = await ctx.db.get(`SELECT 1 AS x FROM ${T} WHERE ${e.kind}_id = ? AND status IN ${BLOCKING}`, e.id);
		return {
			where, ids: [e.id, e.id], units: e.kind === 'kit', models: e.kind === 'item' ? await modelsOf(ctx.db, [e.id]) : await modelsOf(ctx.db, [], e.id),
			gear: open || r.status === 'retired' ? null : [hidden('what', r.code)]
		};
	}
	if (e.kind !== 'model') return null;
	const m = await ctx.db.get<{ tracking: string; option_label: string }>(`SELECT tracking, option_label FROM models WHERE id = ?`, e.id);
	if (!m) return null;
	const base = { where: '(t.model_id = ? OR t.item_id IN (SELECT id FROM items WHERE model_id = ?))', ids: [e.id, e.id], models: [e.id], units: m.tracking !== 'bulk' };
	// A labeled piece is reported on its own page.
	if (m.tracking !== 'bulk') return { ...base, gear: null };
	const options = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM model_options WHERE model_id = ? ORDER BY lower(name)`, e.id);
	return {
		...base, gear: [
			options.length
				? { name: 'counted', label: m.option_label.trim() || 'Option', type: 'select', required: true, options: options.map((o) => ({ value: `o:${o.id}`, label: o.name })) }
				: hidden('counted', `m:${e.id}`),
			{ name: 'qty', label: 'How many pieces', type: 'number', min: 1, max: 99999, value: 1, required: true }
		]
	};
}

/** An item's, a kit's or a model's part: what is open, a form to report something, and what was settled before. */
export async function gearPart(ctx: StaffContext, e: PartOf): Promise<RecordPart | null> {
	const a = await about(ctx, e);
	if (!a) return null;
	type Row = Incident & { code: string | null };
	const rows = (open: boolean) => ctx.db.all<Row>(
		`SELECT t.*, i.code FROM ${T} t LEFT JOIN items i ON i.id = t.item_id WHERE ${a.where} AND t.status ${open ? 'IN' : 'NOT IN'} ${BLOCKING} ORDER BY t.reported_at DESC, t.id DESC LIMIT ${open ? 50 : EARLIER}`, ...a.ids
	);
	const open = await rows(true), before = await rows(false);
	if (!open.length && !before.length && !a.gear) return null;
	const table = (caption: string, list: Row[]): Block => ({
		type: 'table', caption, columns: ['What is wrong', ...(a.units ? ['Piece'] : []), 'Kind', 'Status', 'Reported'],
		rows: list.map((r) => ({
			cells: [
				{ text: r.summary || `Incident #${r.id}`, href: `/p/${ID}/incident?id=${r.id}`, ...(r.part ? { note: r.part } : {}) },
				...(a.units ? [r.item_id ? { text: r.code ?? 'Gone', href: `/items/${r.item_id}` } : 'The whole kit'] : []),
				INCIDENT_KINDS[r.kind], statusCell(r.status), when(r.reported_at, ctx.zone)
			]
		}))
	});
	return {
		title: 'Damage and problems', link: { label: 'All incidents', href: `/p/${ID}` },
		blocks: [
			...(open.length ? [table('Open now', open)] : []),
			...(a.gear ? [{
				type: 'fold' as const, title: 'Report damage or a problem', blocks: [{
					type: 'form' as const, action: 'report', submit: 'Open the incident', fields: [
						...a.gear,
						{ name: 'kind', label: 'What happened', type: 'select' as const, required: true, value: 'damage', options: Object.entries(INCIDENT_KINDS).map(([value, label]) => ({ value, label })) },
						{ name: 'summary', label: 'What is wrong', type: 'textarea' as const, required: true, max: 300, hint: 'A few words. Staff only; photos and notes go on the incident.' },
						partField(await partsKnown(ctx.db, a.models)),
						...(e.kind === 'model' ? [] : [{ name: 'force', label: siteWords('If bookings ahead would be left short, take it out of service anyway and flag them', ctx.terms ?? {}), type: 'checkbox' as const }])
					]
				}]
			}] : []),
			...(before.length ? [{ type: 'fold' as const, title: 'Settled before', blocks: [table('Settled before', before)] }] : [])
		]
	};
}
