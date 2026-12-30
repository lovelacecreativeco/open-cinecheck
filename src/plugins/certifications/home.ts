// Certifications' widget for Home: whose training runs out soon.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { daysOf, listOf } from '../home-kit.ts';
import { day, toDay } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'expiring', title: 'Training that runs out', about: 'Whose training ends in the days ahead and hasn’t been renewed.', group: 'people', icon: 'star', choices: [
		{ key: '30', label: 'Next 30 days' }, { key: '7', label: 'Next 7 days' }, { key: '90', label: 'Next 90 days' }
	], async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), until = toDay(new Date(ctx.now.getTime() + daysOf(ctx) * 864e5), ctx.zone);
		const rows = await ctx.db.all<{ borrower_id: number; name: string; cert: string; ends: string }>(
			'SELECT g.borrower_id, b.name, c.name AS cert, max(g.expires_on) AS ends FROM p_certifications_grants g JOIN p_certifications_certs c ON c.id = g.cert_id JOIN borrowers b ON b.id = g.borrower_id WHERE g.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM p_certifications_grants x WHERE x.borrower_id = g.borrower_id AND x.cert_id = g.cert_id AND x.revoked_at IS NULL AND (x.expires_on IS NULL OR x.expires_on > ?)) GROUP BY g.borrower_id, b.name, c.name HAVING max(g.expires_on) >= ? ORDER BY max(g.expires_on), b.name LIMIT 500',
			until, today
		);
		return listOf(
			ctx, 'Training that runs out',
			rows.map((r) => ({ text: r.name, href: `/p/certifications/borrower?borrower=${r.borrower_id}`, note: `${r.cert}, ${day(`${r.ends}T12:00:00Z`, 'UTC')}` })),
			{ empty: 'Nobody’s training runs out in these days.', all: '/p/certifications' }
		);
	} }
];
