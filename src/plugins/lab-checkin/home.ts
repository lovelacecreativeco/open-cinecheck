// Lab check in and out's widget for Home: who is in a lab now.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { timeOnly } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'in_now', title: 'In a lab now', about: 'Who is checked in to a lab, and since when.', group: 'spaces', icon: 'key', async load(ctx) {
		const rows = await ctx.db.all<{ name: string; lab: string; in_at: string }>(
			'SELECT b.name, l.name AS lab, v.in_at FROM p_lab_checkin_visits v JOIN p_lab_checkin_labs l ON l.id = v.lab_id JOIN borrowers b ON b.id = v.borrower_id WHERE v.out_at IS NULL ORDER BY v.in_at LIMIT 500'
		);
		return listOf(ctx, 'In a lab now', rows.map((r) => ({ text: r.name, note: `${r.lab}, since ${timeOnly(r.in_at, ctx.zone)}` })), { empty: 'Nobody is in a lab.', all: '/p/lab-checkin' });
	} }
];
