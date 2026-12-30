import { can } from '$lib/permissions';
import { daySheet, sheetDay } from '$lib/server/day-sheet';
import { keepAtCounter } from '$lib/server/turnaround';
import { dayAt, toLocalInput } from '$lib/format';

// Any staff member may open it (ANY_STAFF): the same bookings Home lists. Phone numbers need `borrowers`.
/**
 * The pickups and returns of one day to print, today or `?day=YYYY-MM-DD`. Phone numbers are there for someone
 * with `borrowers`.
 */
export const load = async ({ url, locals }) => {
	const now = new Date();
	const day = sheetDay(url.searchParams.get('day'), now);
	const phones = can(locals.staff, 'borrowers');
	return {
		...(await daySheet(day, { phones, now })), keep: await keepAtCounter(day, { now }), phones, day: day.toISOString(),
		dayInput: toLocalInput(day).slice(0, 10), tomorrow: toLocalInput(dayAt(now, 1, 12)).slice(0, 10), printed: now.toISOString(),
		mayBackdate: can(locals.staff, 'backdate')
	};
};
