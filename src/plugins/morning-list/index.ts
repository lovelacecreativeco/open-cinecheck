// Morning list: the day at the counter by email, before the counter opens: who picks up, what comes back and what is
// late, each with its gear. It is the same day Home and the day on paper have (`core.dayAtCounter`), so on a day the
// program can't be reached the list is already in somebody's inbox. An automatic email like any other (Settings → Email →
// Automatic emails): said once a day, and a workflow can take it over. Names are on it, never a phone number or a note.
import type { Block, HookContext, Plugin } from '../../lib/plugin-api.ts';
import { day, inSiteWords, notice, timeOnly, toDay, toWall, when } from '../kit.ts';

export const ID = 'morning-list';
const EMAIL = `${ID}.day`;
/** The most people it goes to. */
const MOST = 20;
/** Hours after its time it may still go (the program was off): later than that the day is half over. */
const LATE = 6;

/** The addresses in a box of them, with what isn't one. Pure. */
export function addresses(v: unknown): { good: string[]; bad: string[] } {
	const all = [...new Set(String(v ?? '').split(/[\s,;]+/).filter(Boolean))];
	const ok = (x: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(x);
	return { good: all.filter(ok).slice(0, MOST), bad: all.filter((x) => !ok(x)) };
}

type Ctx = Pick<HookContext, 'core' | 'zone' | 'now' | 'settings'>;
type Row = { id: number; borrower: string; pickup_at: string; return_at: string; gear: string[] };

/** The day in plain lines, for the email and for the page. Null when nothing happens that day. */
export async function dayInWords(ctx: Ctx): Promise<string | null> {
	const d = await ctx.core.dayAtCounter!(ctx.now), z = ctx.zone;
	const part = (title: string, rows: Row[], at: (r: Row) => string) =>
		(rows.length ? [`${title} (${rows.length})`, ...rows.map((r) => [`- ${at(r)}  ${r.borrower}, #${r.id}`, ...r.gear.map((g) => `    ${g}`)].join('\n'))].join('\n') : '');
	const again = d.keep ?? [],
		keep = again.length
			? [
				'Keep at the counter, out again today',
				...again.map((k) => `- ${k.qty > 1 ? `${k.qty} × ` : ''}${k.name}${k.code ? ` (${k.code})` : ''}: from #${k.from}, for #${k.to} at ${timeOnly(k.at, z)}`)
			].join('\n')
			: '';
	const parts = [
		part('Late', d.late, (r) => `due ${when(r.return_at, z)}`),
		part('Dropped off, to scan in', d.dropped ?? [], (r) => when((r as Row & { dropped_at: string }).dropped_at, z)),
		part('Going out', d.pickups, (r) => timeOnly(r.pickup_at, z)), part('Coming back', d.back, (r) => timeOnly(r.return_at, z)), keep
	].filter(Boolean);
	return parts.length ? parts.join('\n\n') : null;
}

const hourOf = (ctx: Ctx) => (typeof ctx.settings.hour === 'number' ? ctx.settings.hour : 7);

/** Sends today's when its hour has come and it hasn't gone yet. */
export async function sendToday(ctx: Ctx): Promise<boolean> {
	const h = Number(toWall(ctx.now, ctx.zone).slice(11, 13)), at = hourOf(ctx);
	if (h < at || h >= at + LATE) return false;
	const { good } = addresses(ctx.settings.to);
	let words: string | null | undefined;
	const list = async () => (words === undefined ? (words = await dayInWords(ctx)) : words);
	if (!ctx.settings.quiet_days && !(await list())) return false;
	const r = await ctx.core.autoEmail(EMAIL, {
		to: good, once: toDay(ctx.now, ctx.zone), kind: 'morning_list', until: new Date(ctx.now.getTime() + LATE * 3600_000), data: { day: toDay(ctx.now, ctx.zone) },
		values: async () => ({ day: day(ctx.now, ctx.zone), list: (await list()) ?? 'Nothing goes out or comes back today, and nothing is late.' })
	});
	return r.did === 'queued' || r.did === 'taken';
}

export const morningList: Plugin = {
	id: ID,
	name: 'Morning list',
	description: 'Emails the day to the counter each morning: who picks up, what comes back and what is late.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'list',
	adds: ['The day’s pick-ups, returns and late gear by email, at the hour you choose', 'The gear on each, so the day can run while the program is down', 'Wording you edit, with a reset'],
	migrations: [],
	autoEmails: [{
		key: 'day', label: 'The day’s list', when: 'Each morning, for the counter', to: 'The addresses in its settings', without: 'Nobody gets the day’s list by email. Home still shows it.',
		subject: '{{day}}: what goes out and comes back', body: '{{list}}\n\n{{business}}',
		placeholders: [{ key: 'day', label: 'the day' }, { key: 'list', label: 'the day’s bookings, with the gear on each' }]
	}],
	settings: [
		{
			key: 'to', label: 'Send it to', type: 'textarea', maxLength: 1000, default: '', required: true,
			hint: 'One or more email addresses, with commas between, at most 20. Everyone on it reads the borrowers’ names.'
		},
		{ key: 'hour', label: 'At this hour', type: 'number', default: 7, min: 0, max: 23, hint: 'On a 24-hour clock: 7 is 7 AM, in the program’s time zone.' },
		{ key: 'quiet_days', label: 'Send it on days with nothing on them too', type: 'boolean', default: false }
	],
	menu: [{ label: 'Morning list', href: `/p/${ID}`, group: 'counter', icon: 'list' }],
	hooks: {
		async tick(ctx) {
			await sendToday(ctx);
		}
	},
	pages: inSiteWords({
		'': {
			async load(ctx) {
				const { good, bad } = addresses(ctx.settings.to), on = (await ctx.core.autoEmails!()).find((x) => x.id === EMAIL)?.on, ready = await ctx.core.emailReady();
				const hour = timeOnly(`2026-01-01T${String(hourOf(ctx)).padStart(2, '0')}:00:00Z`, 'UTC');
				const blocks: Block[] = [];
				if (!ready) blocks.push({
					type: 'notice', tone: 'warn', title: 'Email is off, so nothing is sent', text: 'Choose how email is sent under Settings → Email.',
					action: { label: 'Set up email', href: '/settings/email' }
				});
				else if (!on) blocks.push({
					type: 'notice', tone: 'warn', title: 'This email is switched off', text: 'Turn it on under Settings → Email → Automatic emails.',
					action: { label: 'Open it', href: `/settings/email/automatic/${EMAIL}` }
				});
				else if (!good.length) blocks.push(notice('warn', 'Nobody gets it yet', 'Add at least one address under Settings → Plugins → Morning list.'));
				else blocks.push(notice('info', `Sent at ${hour} to ${good.join(', ')}`, ctx.settings.quiet_days ? 'Every day.' : 'Only on days with something on them.'));
				if (bad.length) blocks.push(notice('error', 'Not an email address', `${bad.join(', ')}. Nothing is sent there.`));
				const d = await ctx.core.dayAtCounter!(ctx.now), z = ctx.zone;
				const rows = [
					...d.late.map((r) => ({ what: 'Late', at: when(r.return_at, z), r })),
					...(d.dropped ?? []).map((r) => ({ what: 'Dropped off, to scan in', at: when(r.dropped_at, z), r })),
					...d.pickups.map((r) => ({ what: 'Going out', at: timeOnly(r.pickup_at, z), r })),
					...d.back.map((r) => ({ what: 'Coming back', at: timeOnly(r.return_at, z), r }))
				];
				blocks.push({
					type: 'table', caption: `Today: ${day(ctx.now, z)}`, columns: ['What', 'When', 'Who', 'Gear'],
					empty: 'Nothing goes out or comes back today, and nothing is late.',
					rows: rows.map(({ what, at, r }) => ({ cells: [what, at, { text: `${r.borrower}, #${r.id}`, href: `/bookings/${r.id}` }, r.gear.join(', ')] }))
				});
				if (ready && good.length) blocks.push({ type: 'form', action: 'now', submit: 'Send it now', fields: [] });
				return { title: 'Morning list', intro: 'The day at the counter by email. This is what today’s says.', blocks };
			},
			actions: {
				async now(ctx) {
					const { good } = addresses(ctx.settings.to);
					if (!good.length) return { ok: false, message: 'Add an address first, under Settings → Plugins → Morning list.' };
					const r = await ctx.core.autoEmail(EMAIL, {
						to: good, kind: 'morning_list', data: { day: toDay(ctx.now, ctx.zone), by_hand: true },
						values: async () => ({ day: day(ctx.now, ctx.zone), list: (await dayInWords(ctx)) ?? 'Nothing goes out or comes back today, and nothing is late.' })
					});
					return r.did === 'queued'
						? { ok: true, message: `On its way to ${good.join(', ')}.` }
						: r.did === 'taken'
							? { ok: true, message: 'Handed to the plugin that answers this email.' }
							: { ok: false, message: r.did === 'off' ? 'This email is switched off.' : r.did === 'email_off' ? 'Email is off. Set it up under Settings → Email.' : 'It couldn’t be sent.' };
				}
			}
		}
	})
};
