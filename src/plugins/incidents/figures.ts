// Damage, loss and repairs in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { span } from '../../lib/figure-names.ts';

type Row = {
	at: string; closed_at: string | null; kind: string; item_id: number | null; kit_id: number | null; model_id: number | null;
	booking_id: number | null; borrower_id: number | null; part: string; cents?: number
};
const COLS = 'i.kind, i.item_id, i.kit_id, i.model_id, i.booking_id, i.borrower_id, i.closed_at, i.part';
const own = (r: Row) => ({ incident_kind: r.kind, incident_part: r.part.toLowerCase() || null, item: r.item_id, ...(r.item_id ? {} : { model: r.model_id }), booking: r.booking_id, borrower: r.borrower_id });
const WAYS = ['incident_kind', 'incident_part', 'item', 'booking', 'borrower'];
const between = (ctx: FigureContext, col: string) =>
	ctx.db.all<Row>(`SELECT i.${col} AS at, i.reported_at, ${COLS} FROM p_incidents_incidents i WHERE i.${col} >= ? AND i.${col} < ?`, ...span(ctx)) as Promise<Array<Row & { reported_at: string }>>;
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [{
	key: 'incident_part', label: 'Part',
	/** As it was written first: HDMI port, not hdmi port. */
	names: async (ctx, keys) => {
		const rows = await ctx.db.all<{ part: string }>("SELECT part, min(id) AS first FROM p_incidents_incidents WHERE part <> '' GROUP BY part ORDER BY first DESC");
		const said = new Map(rows.map((r) => [r.part.toLowerCase(), r.part]));
		return Object.fromEntries(keys.map((k) => [k, { label: said.get(k) ?? k }]));
	}
}, { key: 'incident_kind', label: 'Kind', names: async () => ({ damage: { label: 'Damage' }, loss: { label: 'Loss' }, problem: { label: 'Problem' } }) }];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'opened', section: 'care', label: 'Incidents', about: 'Damage, losses and problems written down in these days.', good: 'down',
		by: [...WAYS, 'weekday'], load: async (ctx) => (await between(ctx, 'reported_at')).map((r) => ({ at: r.at, value: 1, in: own(r) }))
	},
	{
		key: 'open_now', section: 'care', label: 'Open now', about: 'Incidents nobody has closed.', now: true, good: 'down', by: WAYS,
		load: async (ctx) => (await ctx.db.all<Row>(`SELECT i.reported_at AS at, ${COLS} FROM p_incidents_incidents i WHERE i.closed_at IS NULL`)).map((r) => ({ value: 1, in: own(r) }))
	},
	{
		key: 'days_to_close', section: 'care', label: 'Days until closed',
		about: 'From written down to closed, on average, for incidents closed in these days.', unit: 'days', average: true, good: 'down',
		by: WAYS,
		load: async (ctx) => (await between(ctx, 'closed_at')).map((r) => ({ at: r.at, value: Math.max(0, Date.parse(r.at) - Date.parse(r.reported_at)) / 864e5, of: 1, in: own(r) }))
	},
	{ key: 'repair_cost', section: 'care', label: 'Repair costs', about: 'What finished repairs cost, on the day each was finished.', unit: 'money', good: 'down', counts: 'cost', by: WAYS, load: async (ctx) =>
		(await ctx.db.all<Row>(
			`SELECT t.closed_at AS at, t.actual_cents AS cents, ${COLS} FROM p_incidents_tickets t JOIN p_incidents_incidents i ON i.id = t.incident_id WHERE t.status = 'done' AND t.actual_cents IS NOT NULL AND t.closed_at >= ? AND t.closed_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: own(r) })) },
	{ key: 'charged', section: 'care', label: 'Charged for damage', about: 'What was put on an invoice for damage and losses, by the day the repair was finished.', unit: 'money', by: WAYS, load: async (ctx) =>
		(await ctx.db.all<Row>(
			`SELECT coalesce(t.closed_at, t.opened_at) AS at, t.charged_cents AS cents, ${COLS} FROM p_incidents_tickets t JOIN p_incidents_incidents i ON i.id = t.incident_id WHERE t.charged_cents IS NOT NULL AND coalesce(t.closed_at, t.opened_at) >= ? AND coalesce(t.closed_at, t.opened_at) < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: own(r) })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'incidents', section: 'care', title: 'Damage and losses', about: 'What breaks, with whom, how long it takes to put right and what it costs.', words: 'broken missing repair incident insurance', figures: [
		'opened', 'open_now', 'days_to_close', 'repair_cost', 'charged'
	],
		parts: [
			{ title: 'Incidents by kind', figure: 'opened', by: 'incident_kind' }, { title: 'Incidents by model', figure: 'opened', by: 'model' },
			{ title: 'Incidents by part', figure: 'opened', by: 'incident_part' },
			{ title: 'Incidents by {borrower}', figure: 'opened', by: 'borrower' },
			{ title: 'Repair costs by model', figure: 'repair_cost', by: 'model' }
		] }
];
