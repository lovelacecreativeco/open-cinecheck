// Crew's widgets for Home: places nobody is on yet, and who works where in the days ahead.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { AHEAD, daysOf, listOf } from '../home-kit.ts';
import { dayAt, span } from '../kit.ts';
import { crewOf } from './costs.ts';
import { HOME, placesWhere } from './store.ts';

const until = (ctx: Parameters<HomeWidget['load']>[0]) => dayAt(ctx.now, daysOf(ctx, 7), 0, 0, ctx.zone).toISOString();
export const homeWidgets: HomeWidget[] = [
	{ key: 'open', title: 'Crew still to find', about: 'Places on bookings that begin soon and have nobody on them.', group: 'crew', icon: 'alert', choices: AHEAD, async load(ctx) {
		const rows = await placesWhere(ctx.db, `p.person_id IS NULL AND b.status IN ('reserved', 'out') AND p.start_at < ? AND p.end_at > ?`, until(ctx), ctx.now.toISOString());
		return listOf(ctx, 'Crew still to find', rows.map((p) => ({ text: `${p.role} for ${p.borrower}`, note: `${span(p.start_at, p.end_at, ctx.zone)}${p.asked ? `, asked ${p.asked}` : ''}`, href: crewOf(p.booking_id), tone: 'warn' as const })), { empty: 'Every place has somebody.', all: HOME });
	} },
	{ key: 'on', title: 'Who works where', about: 'Who is on a job in the days ahead.', group: 'crew', icon: 'who', choices: AHEAD, async load(ctx) {
		const rows = await placesWhere(ctx.db, `p.person_id IS NOT NULL AND b.status IN ('reserved', 'out') AND p.start_at < ? AND p.end_at > ?`, until(ctx), ctx.now.toISOString());
		return listOf(ctx, 'Who works where', rows.map((p) => ({ text: p.person!, note: `${p.role} for ${p.borrower}, ${span(p.start_at, p.end_at, ctx.zone)}`, href: crewOf(p.booking_id) })), { empty: 'Nobody is on a job.', all: HOME });
	} }
];
