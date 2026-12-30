// The timer on Home: what you are working on now, or what is there to start on.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { timeOnly } from '../kit.ts';
import { timeWords } from './scans.ts';
import { bookingTime, HOME, running, WORK } from './store.ts';
import { today } from './today.ts';

export const homeWidgets: HomeWidget[] = [{
	key: 'timer', title: 'Your timer', about: 'The {booking} your timer runs on, or today’s {bookings} to start on.', group: 'crew', icon: 'clock', sizes: ['third', 'half', 'quarter'],
	async load(ctx) {
		const on = await running(ctx.db, ctx.staffId);
		if (on) return {
			number: { value: timeWords(Math.max(60, (ctx.now.getTime() - Date.parse(on.started_at)) / 1000)), hint: `${WORK[on.work].label}, #${on.booking_id} ${on.borrower}, since ${timeOnly(on.started_at, ctx.zone)}`, href: bookingTime(on.booking_id) },
			links: [{ label: 'Stop it', href: HOME }]
		};
		return listOf(ctx, 'Start your timer on', (await today(ctx)).map((b) => ({ text: `#${b.id}, ${b.name}`, href: bookingTime(b.id), note: b.why })), { empty: 'Nothing goes out or comes back today.', all: HOME });
	}
}];
