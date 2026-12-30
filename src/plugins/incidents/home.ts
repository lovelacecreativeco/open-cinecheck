// Incidents' widgets for Home: what is open and which repairs are under way.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day } from '../kit.ts';

const KIND: Record<string, string> = { damage: 'Damage', loss: 'Loss', problem: 'Problem' },
	WHERE: Record<string, { text: string; tone: 'ok' | 'info' | 'warn' | 'error' }> = {
		open: { text: 'Open', tone: 'error' }, investigating: { text: 'Investigating', tone: 'info' },
		waiting_repair: { text: 'Waiting on repair', tone: 'warn' }
	};
export const homeWidgets: HomeWidget[] = [
	{ key: 'open', title: 'Open incidents', about: 'Damage, loss and problems nobody has closed, the oldest first.', group: 'care', icon: 'alert', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; kind: string; status: string; reported_at: string; gear: string | null }>(
			`SELECT t.id, t.kind, t.status, t.reported_at, coalesce(m.name, km.name) AS gear FROM p_incidents_incidents t LEFT JOIN models m ON m.id = t.model_id LEFT JOIN kits k ON k.id = t.kit_id LEFT JOIN kit_models km ON km.id = k.kit_model_id WHERE t.status IN ('open', 'investigating', 'waiting_repair') ORDER BY t.reported_at, t.id LIMIT 500`
		);
		return listOf(
			ctx, 'Open incidents',
			rows.map((r) =>
				({
					ref: `#${r.id}`, text: r.gear ?? KIND[r.kind], href: `/p/incidents/incident?id=${r.id}`,
					note: `${r.gear ? `${KIND[r.kind].toLowerCase()}, ` : ''}${day(r.reported_at, ctx.zone)}`, badge: WHERE[r.status]
				})),
			{ empty: 'No incident is open.', all: '/p/incidents' }
		);
	} },
	{ key: 'repairs', title: 'Repairs under way', about: 'Repair jobs that aren’t finished, with who does them.', group: 'care', icon: 'hands', async load(ctx) {
		const rows = await ctx.db.all<{ incident_id: number; status: string; repairer: string; repairer_name: string; due_on: string | null; gear: string | null }>(
			`SELECT k.incident_id, k.status, k.repairer, k.repairer_name, k.due_on, coalesce(m.name, km.name) AS gear FROM p_incidents_tickets k JOIN p_incidents_incidents t ON t.id = k.incident_id LEFT JOIN models m ON m.id = t.model_id LEFT JOIN kits kk ON kk.id = t.kit_id LEFT JOIN kit_models km ON km.id = kk.kit_model_id WHERE k.status IN ('open', 'in_progress', 'waiting_parts') ORDER BY k.due_on IS NULL, k.due_on, k.id LIMIT 500`
		);
		const say: Record<string, string> = { open: 'not started', in_progress: 'being worked on', waiting_parts: 'waiting for parts' };
		return listOf(
			ctx, 'Repairs under way',
			rows.map((r) =>
				({
					text: r.gear ?? `Incident #${r.incident_id}`, href: `/p/incidents/incident?id=${r.incident_id}`,
					note: [say[r.status], r.repairer_name || (r.repairer === 'in_house' ? 'in house' : ''), r.due_on ? `due ${day(`${r.due_on.slice(0, 10)}T12:00:00Z`, 'UTC')}` : ''].filter(Boolean).join(', ')
				})),
			{ empty: 'No repair is under way.', all: '/p/incidents' }
		);
	} }
];
