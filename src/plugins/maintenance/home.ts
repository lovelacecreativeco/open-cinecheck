// Maintenance's widget for Home: what is due for service.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { dueItems } from './due.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'due', title: 'Due for service', about: 'Pieces and kits whose service is due, and why.', group: 'care', icon: 'hands', async load(ctx) {
		return listOf(
			ctx, 'Due for service',
			(await dueItems(ctx.db, ctx.now)).map((d) => ({ ref: d.code, text: d.model, href: `/admin/${d.kind === 'kit' ? 'kits' : 'items'}/${d.id}`, note: d.why })),
			{ empty: 'Nothing is due for service.', all: '/p/maintenance/service' }
		);
	} }
];
