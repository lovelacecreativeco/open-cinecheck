// Which project a booking belongs to, beside it in a list.
import type { BookingColumn, HookContext, ListAsk } from '../../lib/plugin-api.ts';
import { marks } from '../kit.ts';
import { J, P } from './changes.ts';

/** The `bookingColumns` hook. */
export async function projectColumn(ctx: HookContext, e: ListAsk): Promise<BookingColumn[]> {
	const rows = e.bookingIds.length
		? await ctx.db.all<{ booking_id: number; id: number; name: string }>(`SELECT j.booking_id, p.id, p.name FROM ${J} j JOIN ${P} p ON p.id = j.project_id WHERE j.booking_id IN (${marks(e.bookingIds.length)})`, ...e.bookingIds)
		: [];
	const open = await ctx.db.all<{ name: string }>(`SELECT name FROM ${P} WHERE locked_at IS NULL ORDER BY name LIMIT 500`);
	return [{
		key: 'project', label: 'Project', kind: 'tags', shown: true, choices: [...new Set(open.map((p) => p.name))],
		cells: rows.map((r) => ({ bookingId: Number(r.booking_id), tags: [r.name], href: `/p/projects/project?id=${r.id}` }))
	}];
}
