// Whose class a booking is for, beside it in a list: the borrower's classes in the newest term, and who teaches them.
import type { BookingColumn, HookContext, ListAsk } from '../../lib/plugin-api.ts';
import { marks } from '../kit.ts';
import { C, M } from './plan.ts';

/** The `bookingColumns` hook. Only the term taught now: last year's classes don't say what gear is for today. */
export async function classColumns(ctx: HookContext, e: ListAsk): Promise<BookingColumn[]> {
	const term = (await ctx.db.get<{ term: string }>(`SELECT term FROM ${C} ORDER BY id DESC LIMIT 1`))?.term ?? null;
	const all = await ctx.db.all<{ name: string; instructor: string }>(`SELECT name, instructor FROM ${C} WHERE term = ? ORDER BY name, id`, term ?? '');
	const rows = e.bookingIds.length && term !== null
		? await ctx.db.all<{ id: number; name: string; instructor: string }>(
				`SELECT b.id, c.name, c.instructor FROM bookings b JOIN ${M} m ON m.borrower_id = b.borrower_id JOIN ${C} c ON c.id = m.class_id WHERE b.id IN (${marks(e.bookingIds.length)}) AND c.term = ? ORDER BY c.name, c.id`,
				...e.bookingIds, term
			)
		: [];
	const by = (of: 'name' | 'instructor') => e.bookingIds.map((bookingId) => ({ bookingId, tags: [...new Set(rows.filter((r) => Number(r.id) === bookingId).map((r) => r[of]).filter(Boolean))] })).filter((c) => c.tags.length);
	// Each student's group is their class already, when a roster sets it: the same words twice help nobody.
	const twice = ctx.settings.groupFromClass !== false;
	const names = (of: 'name' | 'instructor') => [...new Set(all.map((c) => c[of]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
	return [
		{ key: 'class', label: 'Classes', kind: 'tags', shown: !twice, choices: names('name'), cells: by('name') },
		{ key: 'instructor', label: 'Instructor', kind: 'tags', shown: e.list === 'bookings', choices: names('instructor'), cells: by('instructor') }
	];
}
