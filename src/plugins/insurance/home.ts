// Insurance's widget for Home: whose insurance runs out soon.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { daysOf, listOf } from '../home-kit.ts';
import { day, toDay } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'expiring', title: 'Insurance that runs out', about: 'Certificates that end in the days ahead, with no newer one on file.', group: 'people', icon: 'safety', choices: [
		{ key: '30', label: 'Next 30 days' }, { key: '7', label: 'Next 7 days' }, { key: '90', label: 'Next 90 days' }
	], async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), until = toDay(new Date(ctx.now.getTime() + daysOf(ctx) * 864e5), ctx.zone);
		const rows = await ctx.db.all<{ holder_id: number; insurer: string; expires_on: string; name: string }>(
			"SELECT c.holder_id, c.insurer, c.expires_on, b.name FROM p_insurance_certs c JOIN borrowers b ON b.id = c.holder_id WHERE c.holder = 'borrower' AND c.removed_at IS NULL AND c.expires_on >= ? AND c.expires_on <= ? AND NOT EXISTS (SELECT 1 FROM p_insurance_certs x WHERE x.holder = c.holder AND x.holder_id = c.holder_id AND x.removed_at IS NULL AND x.expires_on > c.expires_on) ORDER BY c.expires_on, b.name LIMIT 500",
			today, until
		);
		return listOf(
			ctx, 'Insurance that runs out',
			rows.map((r) => ({ text: r.name, href: `/p/insurance?borrower=${r.holder_id}`, note: `${r.insurer}, ${day(`${r.expires_on.slice(0, 10)}T12:00:00Z`, 'UTC')}` })),
			{ empty: 'No insurance runs out in these days.', all: '/p/insurance' }
		);
	} }
];
