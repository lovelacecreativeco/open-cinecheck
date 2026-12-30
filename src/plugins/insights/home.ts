// Every Insights card as a widget for Home: the same figures the Dashboard shows, by the same code.
import type { HomeWidget, HookContext, WidgetBody } from '../../lib/plugin-api.ts';
import { PAST } from '../home-kit.ts';
import type { Value } from './index.ts';

/** What each says, for "Add a widget". A card without a line here says only that it is counted. */
const ABOUT: Record<string, string> = {
	bookings: 'How many were made, beside the days before.', checkouts: 'How many had gear handed over, beside the days before.', over_time: 'The same, day by day, as a chart.',
	returned: 'How many pieces came back.', top_models: 'What goes out most often.', by_weekday: 'Which days of the week are busiest at the counter.', never_out: 'What stood on the shelf all that time.',
	time_out: 'How much of the time each category was out.', worth: 'The value of what is in service, by category.', lab_visits: 'How many times somebody checked in to a lab.',
	hours: 'Hours clocked by the staff, together.', rooms: 'How many room bookings were approved.', productions: 'How many productions were approved.'
};
type Card = { key: string; title: string; chart?: true; now?: true };
/** Offers each card; `value` is the plugin's own service, asked with the days somebody chose. */
export const homeWidgets = (cards: Card[], value: (ctx: HookContext, args: Record<string, unknown>) => Promise<Value | null>): HomeWidget[] =>
	cards.map((c) => ({
		key: c.key, title: c.title, about: ABOUT[c.key] ?? 'Counted from the records.', group: 'reports', icon: 'chart',
		sizes: c.chart ? ['half', 'full', 'third'] : ['quarter', 'third', 'sixth'], permission: 'reports', slow: !!c.chart, ...(c.now ? {} : { choices: PAST }),
		async load(ctx): Promise<WidgetBody | null> {
			const v = await value(ctx, { key: c.key, days: Number(ctx.choice) || 30, terms: ctx.terms ?? {} });
			if (!v) return null;
			if (v.kind === 'stat') return {
				number: { value: typeof v.value === 'number' ? v.value.toLocaleString('en-US') : v.value, hint: v.before ? `${v.before.value.toLocaleString('en-US')} ${v.before.words}` : v.hint }
			};
			if (v.kind === 'list') return {
				rows: v.rows.slice(0, ctx.rows).map((r) => {
					const [a, b, z] = r.map((x) => (typeof x === 'object' ? x : { text: String(x), href: undefined }));
					return { text: a.text, href: a.href, note: b?.text, value: z?.text };
				}),
				empty: v.empty
			};
			const items = v.over === 'time' ? v.items : v.items.slice(0, ctx.rows + 2);
			return items.length ? { chart: { items, over: v.over, unit: v.unit, whole: v.whole } } : { empty: 'Nothing in these days.' };
		}
	}));
