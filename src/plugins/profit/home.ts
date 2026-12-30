// Job profit's widget for Home: the bookings that keep too little.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { formatMoney } from '../../lib/money.ts';
import { listOf } from '../home-kit.ts';
import { fresh, LOW, lowOf, type Kept } from './results.ts';
import { bookingHref, HOME, RES } from './store.ts';

export const homeWidgets: HomeWidget[] = [{
	key: 'low', title: '{bookings} that keep too little', about: 'Live {bookings} that cost more than they bring in, or keep less than the percent in Settings.', group: 'finances', icon: 'alert',
	async load(ctx) {
		await fresh(ctx);
		const low = lowOf(ctx.settings), currency = (await ctx.core.currency?.()) ?? 'USD';
		const rows = (await ctx.db.all<Kept & { name: string }>(
			`SELECT r.*, p.name FROM ${RES} r JOIN bookings b ON b.id = r.booking_id JOIN borrowers p ON p.id = b.borrower_id
			 WHERE b.status IN ('reserved', 'out') AND ${LOW} ORDER BY r.margin_cents LIMIT 2000`, low
		));
		return listOf(ctx, '{bookings} that keep too little', rows.map((r) =>
			({ text: `#${r.booking_id}, ${r.name}`, href: bookingHref(Number(r.booking_id)), note: formatMoney(Number(r.margin_cents), currency) })), {
			empty: 'Every {booking} keeps enough.', all: `${HOME}?show=low`
		});
	}
}];
