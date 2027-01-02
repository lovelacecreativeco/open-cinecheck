// Crew in the reports (opencinecheck.com/docs/plugins/dashboards): how much people work on jobs, how often a place stays open, and what it costs.
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';
import { costOf, countedHere } from './costs.ts';
import { daysOf, HOLDS, HOME, PEOPLE, placesWhere, SEE_COST } from './store.ts';

/** Places that were over in these days, on bookings that went ahead. A job counts on the day it ends. */
const over = (ctx: FigureContext) => placesWhere(ctx.db, `b.status IN ${HOLDS} AND p.end_at >= ? AND p.end_at < ? AND p.end_at <= ?`, ...span(ctx), ctx.now.toISOString());
type Over = Awaited<ReturnType<typeof over>>[number];
const of = (p: Over) => ({ crew: p.person_id, job: p.role, booking: p.booking_id });
const BY = ['crew', 'job', 'booking', 'weekday'];
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [
	{ key: 'crew', label: 'Who', permission: 'crew.admin', names: namesFrom(`SELECT p.id, coalesce(s.name, p.name) AS label FROM ${PEOPLE} p LEFT JOIN staff s ON s.id = p.staff_id WHERE p.id IN (?)`, (id) => `${HOME}/person?id=${id}`) },
	{ key: 'job', label: 'What they do', names: async (_ctx, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }])) }
];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'days', section: 'staff', label: 'Crew days', about: 'Days people worked on jobs, on the day each job ended.', unit: 'days', by: BY, load: async (ctx) => (await over(ctx)).filter((p) => p.person_id).map((p) => ({ at: p.end_at, value: daysOf(p.start_at, p.end_at, ctx.zone), in: of(p) })) },
	{ key: 'unfilled', section: 'staff', label: 'Places nobody came for', about: 'Places on jobs that were over with nobody on them.', good: 'down', by: ['job', 'booking', 'weekday'], load: async (ctx) => (await over(ctx)).filter((p) => !p.person_id).map((p) => ({ at: p.end_at, value: 1, in: { job: p.role, booking: p.booking_id } })) },
	{ key: 'cost', section: 'staff', label: 'What crew cost', about: 'What people got for jobs that ended in these days. A job with no pay written isn’t in it, and with Time on bookings installed what staff cost is counted there.', unit: 'money', good: 'down', counts: 'cost', permission: SEE_COST, by: BY, load: async (ctx) =>
		(await countedHere(ctx, await over(ctx))).filter((p) => p.person_id).flatMap((p) => { const c = costOf(p, ctx.zone).cents; return c ? [{ at: p.end_at, value: c, in: of(p) }] : []; }) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'crew', section: 'staff', title: 'Crew on jobs', about: 'Who worked how much on jobs, doing what, and what it cost.', words: 'crew freelancer grip driver labor days', figures: ['days', 'unfilled', 'cost'], parts: [
		{ title: 'Days by person', figure: 'days', by: 'crew' }, { title: 'Days by what they do', figure: 'days', by: 'job' }, { title: 'Cost by person', figure: 'cost', by: 'crew' }, { title: 'Places nobody came for', figure: 'unfilled', by: 'job' }
	] }
];
