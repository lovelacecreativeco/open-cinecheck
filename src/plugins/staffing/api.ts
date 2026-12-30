// What the schedule's pages show and no table holds as such, in the API: how many days of vacation somebody has left,
// and when they can work. The rest of its addresses are in page-api.ts.
import { Bad, fault, fields, intParam, listOf, nullable, ok, S } from '../../lib/api-kit.ts';
import type { ApiRoute, HookContext } from '../../lib/plugin-api.ts';
import { toDay } from '../kit.ts';
import { people, saveAvailability } from './week.ts';
import { days as week } from './week.ts';
import { balance } from './leave.ts';
import { CELLS, cellKey, cellsToRanges, STEP } from './schedule.ts';

const minutes = 'Minutes after midnight, in half hours: 540 is 9:00.';
const TIME = {
	type: 'object', required: ['weekday', 'start_minute', 'end_minute'],
	properties: { weekday: { type: 'integer', minimum: 1, maximum: 7, description: '1 is Monday, 7 is Sunday.' }, start_minute: { ...S.int, description: minutes }, end_minute: S.int }
};
export const apiSchemas = {
	TimeOffBalances: {
		type: 'object',
		properties: {
			year: S.int, balances: listOf({
				type: 'object',
				properties: {
					staff_id: S.id, name: S.str, has: nullable({ ...S.int, description: 'Days of vacation in the year; null when nobody said.' }), taken: { ...S.int, description: 'Approved.' },
					asked: { ...S.int, description: 'Asked for, not answered yet.' }, left: nullable(S.int)
				}
			})
		}
	},
	WorkTimes: { type: 'object', properties: { staff_id: S.id, times: listOf(TIME), wish_minutes: nullable({ ...S.int, description: 'The hours a week they would like, in minutes.' }) } },
	SetWorkTimes: {
		type: 'object', required: ['times'],
		properties: {
			times: { type: 'array', maxItems: 100, items: TIME, description: 'Every time they can work, each week. An empty list: none.' }, wish_minutes: { type: 'integer', minimum: 0, maximum: 4800 }
		}
	}
};

/** Nobody in person: an API key. The activity record says so. */
const as = (ctx: HookContext) => ({ ...ctx, staffId: ctx.staffId! });
/** When somebody can work, as ranges. */
async function shown(ctx: HookContext, id: number | null) {
	const p = (await people(as(ctx))).find((x) => x.id === id);
	if (!p) return null;
	const times = [1, 2, 3, 4, 5, 6, 7].flatMap((d) => cellsToRanges(CELLS.filter((m) => p.avail.has(cellKey(d, m)))).map((r) => ({ weekday: d, start_minute: r.start, end_minute: r.end })));
	return { staff_id: p.id, times, wish_minutes: p.wish || null };
}
const nobody = () => fault(404, 'not_found', 'Nobody on the staff has that id.');

export const apiRoutes: ApiRoute[] = [
	{
		op: 'listTimeOffBalances', method: 'GET', path: '/time-off/balances', scope: 'time-off:read', permission: 'staffing.admin', summary: 'How many days of vacation everybody has left',
		query: [{ name: 'year', type: 'integer', description: 'This year when left out.' }], ok: { status: 200, schema: 'TimeOffBalances' },
		async run(ctx, { query }) {
			const year = intParam(query, 'year') || Number(toDay(ctx.now, ctx.zone).slice(0, 4));
			if (year < 2000 || year > 2100) throw new Bad('`year` must be a year like 2026.', 'year');
			const w = week(ctx);
			return ok({ year, balances: await Promise.all((await ctx.core.staff()).map(async (p) => ({ staff_id: Number(p.id), name: p.name, ...(await balance(ctx, Number(p.id), year, w)) }))) });
		}
	},
	{
		op: 'getAvailability', method: 'GET', path: '/staff/{id}/availability', scope: 'schedule:read', summary: 'When somebody can work', idOf: 'The person on the staff.',
		ok: { status: 200, schema: 'WorkTimes' },
		async run(ctx, { id }) {
			const a = await shown(ctx, id);
			return a ? ok(a) : nobody();
		}
	},
	{
		op: 'setAvailability', method: 'POST', path: '/staff/{id}/availability', scope: 'schedule:manage', permission: 'staffing.admin', writes: true, undoes: true,
		summary: 'Say when somebody can work', description: 'It takes the place of what they said before. Shifts they have already stay.', idOf: 'The person on the staff.',
		body: 'SetWorkTimes', ok: { status: 200, schema: 'WorkTimes' },
		async run(ctx, { id, body }) {
			const v = fields(body, ['times', 'wish_minutes']), wish = v.wish_minutes === undefined ? null : v.wish_minutes, half = (x: unknown) => Number.isInteger(x) && (x as number) % STEP === 0;
			if (wish !== null && (!Number.isInteger(wish) || (wish as number) < 0 || (wish as number) > 4800)) throw new Bad('`wish_minutes` must be from 0 to 4800.', 'wish_minutes');
			if (!Array.isArray(v.times) || v.times.length > 100) throw new Bad('`times` must be a list of at most 100 times.', 'times');
			const cells = (v.times as Array<Record<string, unknown> | null>).flatMap((t) => {
				const d = Number(t?.weekday), from = t?.start_minute, to = t?.end_minute;
				if (!Number.isInteger(d) || d < 1 || d > 7 || !half(from) || !half(to) || (from as number) >= (to as number) || (to as number) > 1440)
					throw new Bad('Each of `times` needs a `weekday` from 1 to 7 and a `start_minute` before its `end_minute`, in half hours.', 'times');
				return CELLS.filter((m) => m >= (from as number) && m < (to as number)).map((minute) => ({ weekday: d, minute }));
			});
			const one = [...new Map(cells.map((c) => [cellKey(c.weekday, c.minute), c])).values()];
			if (!(await shown(ctx, id))) return nobody();
			const r = await saveAvailability(as(ctx), id!, one, wish as number | null);
			return r.ok ? ok(await shown(ctx, id)) : fault(409, 'refused', r.message);
		}
	}
];
