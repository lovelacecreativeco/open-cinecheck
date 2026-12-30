// Reminders: emails to the borrower before a pick-up, before gear is due, once it is overdue, and when everything is
// back. They are automatic emails (Settings → Email → Automatic emails): each is said once per booking and per time it
// is about (a moved return time is reminded again), and what was said and the email are written together, so a crash or
// a second server never sends it twice and never loses it. Wording is the administrator's, with a reset to ours. While
// email is off, or the borrower has no address, the event is still raised and nothing is sent.
import { inTerms } from '../../lib/auto-emails.ts';
import type { Block, HookContext, Plugin } from '../../lib/plugin-api.ts';
import { isNoEnd, NO_END_MAIL } from '../../lib/no-end.ts';
import { lw, when } from '../kit.ts';


export const ID = 'reminders';
const SENT = 'p_reminders_sent';
const TX = 'p_reminders_texts';

export type Kind = 'pickup_soon' | 'due_soon' | 'overdue' | 'returned';
export const KINDS: Array<{ kind: Kind; label: string; when: string; subject: string; body: string }> = [
	{
		kind: 'pickup_soon', label: 'Pick-up soon', when: 'A pick-up is coming up', subject: 'Your gear is ready: pick it up {{pickup}}',
		body: 'Hi {{borrower}},\n\nBooking #{{booking}} is ready to pick up {{pickup}}:\n{{items}}\n\nIt is due back {{return}}.\n\n{{business}}'
	},
	{
		kind: 'due_soon', label: 'Due back soon', when: 'Gear that is out is due back soon', subject: 'Due back {{return}}',
		body: 'Hi {{borrower}},\n\nThe gear on booking #{{booking}} is due back {{return}}:\n{{items}}\n\nIf you need it longer, ask us before then.\n\n{{business}}'
	},
	{
		kind: 'overdue', label: 'Overdue', when: 'Gear is still out after its return time', subject: 'Overdue: booking #{{booking}}',
		body: 'Hi {{borrower}},\n\nThe gear on booking #{{booking}} was due back {{return}} and hasn’t all come back yet:\n{{items}}\n\nPlease bring it back as soon as you can, or tell us what happened.\n\n{{business}}'
	},
	{
		kind: 'returned', label: 'Everything is back', when: 'The last piece of a booking comes back',
		subject: 'Thanks: everything on booking #{{booking}} is back',
		body: 'Hi {{borrower}},\n\nEverything on booking #{{booking}} is back. Thank you.\n\n{{business}}'
	}
];
const HOLES = [
	{ key: 'borrower', label: 'their first name' }, { key: 'booking', label: 'its number' }, { key: 'pickup', label: 'the pick-up time' },
	{ key: 'return', label: 'the return time' }, { key: 'items', label: 'the gear, a line each (when overdue, what is still out)' }
];
const idOf = (k: Kind) => `${ID}.${k}`;

type Row = { id: number; pickup_at: string; return_at: string; name: string; email: string };

/** Its moment came: true when the email is on its way, or a plugin took it over. */
async function send(ctx: Pick<HookContext, 'db' | 'core' | 'zone' | 'settings'>, kind: Kind, b: Row, about: string, until?: string, again = 0): Promise<boolean> {
	// Overdue says what is still out, not all that was booked; and can carry it as a list to print.
	let list: ReturnType<NonNullable<typeof ctx.core.bookingList>> | null = null;
	const due = async () => (list ??= ctx.core.bookingList?.(b.id, 'due', { pdf: ctx.settings.attach_list !== false }) ?? null);
	const r = await ctx.core.autoEmail(idOf(kind), {
		to: b.email, once: `${b.id}:${about}`, bookingId: b.id, kind: `reminder_${kind}`, until: until ? new Date(until) : undefined,
		data: { pickup_at: b.pickup_at, return_at: b.return_at, ...(again ? { again } : {}) },
		values: async () => {
			const items = kind === 'overdue' ? ((await due())?.groups.flatMap((g) => g.rows) ?? []) : await ctx.db.all<{ name: string; qty: number }>(
				`SELECT coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id WHERE l.booking_id = ? ORDER BY name`,
				b.id
			);
			return {
				borrower: b.name.split(' ')[0] || b.name, booking: String(b.id), pickup: when(b.pickup_at, ctx.zone),
				return: isNoEnd(b.return_at) ? NO_END_MAIL : when(b.return_at, ctx.zone),
				items: items.map((i) => `- ${i.qty} × ${i.name}`).join('\n')
			};
		},
		attachments: async () => {
			const pdf = kind === 'overdue' ? (await due())?.pdf : null;
			return pdf ? [{ filename: pdf.filename, type: 'application/pdf', content: pdf.bytes }] : [];
		}
	});
	return r.did === 'queued' || r.did === 'taken';
}

const hours = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 ? v : d);

/** How many more times an overdue email goes out while something is still out. */
export const AGAIN_MOST = 10;
/** Which repeat of the overdue email is due: 0 for none yet. Days are whole ones since the first was due to go. Pure. */
export function againNo(returnAt: string, now: Date, first: number, every: number): number {
	if (!(every > 0)) return 0;
	return Math.min(AGAIN_MOST, Math.max(0, Math.floor((now.getTime() - new Date(returnAt).getTime() - first * 3600_000) / (every * 86400_000))));
}
/** The overdue email again, for whoever got the first one about this return time and still has gear. After a stretch
 *  with the program off, one goes, not one for each that was missed. */
async function again(ctx: Pick<HookContext, 'db' | 'core' | 'zone' | 'now' | 'settings'>): Promise<number> {
	const every = hours(ctx.settings.overdue_every, 0), first = hours(ctx.settings.overdue_hours, 1);
	if (!every) return 0;
	let n = 0;
	for (const b of await ctx.db.all<Row>(
		`SELECT b.id, b.pickup_at, b.return_at, br.name, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id JOIN auto_email_runs r ON r.id = ? AND r.once_key = b.id || ':' || b.return_at AND r.queued_at IS NOT NULL
		 WHERE b.status = 'out' AND b.dropped_at IS NULL AND b.return_at <= ? ORDER BY b.id`, idOf('overdue'), new Date(ctx.now.getTime() - every * 86400_000).toISOString()
	)) {
		const no = againNo(b.return_at, ctx.now, first, every);
		if (no
			&& !(await ctx.db.get(`SELECT 1 AS x FROM auto_email_runs WHERE id = ? AND once_key = ? AND queued_at IS NOT NULL`, idOf('overdue'), `${b.id}:${b.return_at}/${no}`))
			&& (await send(ctx, 'overdue', b, `${b.return_at}/${no}`, undefined, no))) n++;
	}
	return n;
}

/** Everything due now. Returns how many are on their way. */
export async function sendDue(ctx: Pick<HookContext, 'db' | 'core' | 'zone' | 'now' | 'settings'>): Promise<number> {
	const now = ctx.now.getTime();
	const iso = (ms: number) => new Date(ms).toISOString();
	const all = (kind: Kind, about: 'pickup_at' | 'return_at', where: string, ...p: string[]) =>
		ctx.db.all<Row>(
			`SELECT b.id, b.pickup_at, b.return_at, br.name, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${where} AND NOT EXISTS (SELECT 1 FROM auto_email_runs r WHERE r.id = ? AND r.once_key = b.id || ':' || b.${about} AND r.queued_at IS NOT NULL)`,
			...p, idOf(kind)
		);
	let n = 0;
	for (const b of await all(
		'pickup_soon', 'pickup_at',
		`b.status = 'reserved' AND b.pickup_at > ? AND b.pickup_at <= ? AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)`,
		iso(now), iso(now + hours(ctx.settings.pickup_hours, 24) * 3600_000)
	))
		if (await send(ctx, 'pickup_soon', b, b.pickup_at, b.pickup_at)) n++;
	for (const b of await all(
		'due_soon', 'return_at', `b.status = 'out' AND b.dropped_at IS NULL AND b.return_at > ? AND b.return_at <= ?`, iso(now),
		iso(now + hours(ctx.settings.due_hours, 24) * 3600_000)
	))
		if (await send(ctx, 'due_soon', b, b.return_at, b.return_at)) n++;
	// Overdue: once per return time, never for gear more than a week late (no burst on the day it is installed).
	for (const b of await all(
		'overdue', 'return_at', `b.status = 'out' AND b.dropped_at IS NULL AND b.return_at <= ? AND b.return_at > ?`,
		iso(now - hours(ctx.settings.overdue_hours, 1) * 3600_000), iso(now - 7 * 86400_000)
	))
		if (await send(ctx, 'overdue', b, b.return_at)) n++;
	n += await again(ctx);
	return n;
}

const mig = `CREATE TABLE ${SENT} (
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	about TEXT NOT NULL,
	sent_at TEXT NOT NULL,
	PRIMARY KEY (booking_id, kind, about)
);
CREATE TABLE ${TX} (
	kind TEXT PRIMARY KEY,
	subject TEXT NOT NULL,
	body TEXT NOT NULL,
	updated_at TEXT NOT NULL
);`;

// Their words and what was sent moved to the one list of automatic emails.
const toList = `INSERT INTO auto_emails (id, subject, body, updated_at) SELECT '${ID}.' || kind, subject, body, updated_at FROM ${TX};
INSERT INTO auto_email_runs (id, once_key, told_at, queued_at) SELECT '${ID}.' || kind, booking_id || ':' || about, sent_at, sent_at FROM ${SENT};
DROP TABLE ${TX};
DROP TABLE ${SENT};`;

export const reminders: Plugin = {
	id: ID,
	name: 'Reminders',
	description: 'Emails borrowers before a pick-up, before gear is due back, once it is overdue, and when everything is back. You write the words.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'clock',
	adds: ['Pick-up soon, due soon, overdue and thank-you emails', 'Each sent once per booking and time', 'Wording you edit, with a reset'],
	migrations: [{ name: '001_reminders', sql: mig }, { name: '002_automatic_emails', sql: toList }],
	autoEmails: KINDS.map((k) => ({ key: k.kind, label: k.label, when: k.when, to: 'The borrower', subject: k.subject, body: k.body, setting: `send_${k.kind}`, placeholders: HOLES })),
	settings: [
		{ key: 'pickup_hours', label: 'Pick-up reminder, hours before', type: 'number', default: 24, min: 1, max: 168 },
		{ key: 'due_hours', label: 'Due-back reminder, hours before', type: 'number', default: 24, min: 1, max: 168 },
		{ key: 'overdue_hours', label: 'Overdue email, hours after it was due', type: 'number', default: 1, min: 0, max: 72 },
		{
			key: 'overdue_every', label: 'Overdue email again, every so many days', type: 'number', default: 0, min: 0, max: 30,
			hint: 'While something is still out, at most 10 more times. 0 sends it once.'
		},
		{ key: 'send_pickup_soon', label: 'Send pick-up reminders', type: 'boolean', default: true },
		{ key: 'send_due_soon', label: 'Send due-back reminders', type: 'boolean', default: true },
		{ key: 'send_overdue', label: 'Send overdue emails', type: 'boolean', default: true },
		{ key: 'attach_list', label: 'Attach the list of what’s still out to overdue emails (PDF)', type: 'boolean', default: true },
		{ key: 'send_returned', label: 'Send a thank-you when everything is back', type: 'boolean', default: true }
	],
	menu: [{ label: 'Reminders', href: `/p/${ID}`, group: 'signals', place: 'last', icon: 'clock', admin: true }],
	hooks: {
		async tick(ctx) {
			await sendDue(ctx);
		},
		async afterCheckin(ctx, e) {
			const b = await ctx.db.get<Row & { status: string }>(
				`SELECT b.id, b.pickup_at, b.return_at, b.status, br.name, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`,
				e.bookingId
			);
			if (b?.status === 'returned') await send(ctx, 'returned', b, 'returned');
		}
	},
	pages: {
		'': {
			admin: true,
			async load(ctx) {
				const ready = await ctx.core.emailReady();
				const sent = await ctx.db.all<{ kind: string; n: number }>(
					`SELECT id AS kind, count(*) AS n FROM auto_email_runs WHERE id LIKE '${ID}.%' AND queued_at > ? GROUP BY id`,
					new Date(ctx.now.getTime() - 30 * 86400_000).toISOString()
				);
				const blocks: Block[] = [];
				if (!ready) blocks.push({
					type: 'notice', tone: 'warn', title: 'Email is off, so nothing is sent', text: 'Choose how email is sent under Settings → Email.',
					action: { label: 'Open Email settings', href: '/settings/email' }
				});
				blocks.push({ type: 'stats', items: KINDS.map((k) => ({ label: k.label, value: sent.find((x) => x.kind === idOf(k.kind))?.n ?? 0, hint: 'last 30 days' })) });
				blocks.push({ type: 'form', id: 'now', action: 'now', submit: 'Send what’s due now', tone: 'quiet', fields: [], title: 'They go out by themselves about once a minute.' });
				const list = (await ctx.core.autoEmails!()).filter((x) => x.plugin === ID);
				blocks.push({
					type: 'table', caption: 'What is sent', columns: ['Email', 'When', 'Now'],
					rows: list.map((x) => ({ cells: [{ text: x.label, href: `/settings/email/automatic/${x.id}` }, inTerms(x.when, ctx.terms), x.on ? 'On' : 'Off'] }))
				});
				return {
					title: 'Reminders',
					intro: `Emails to ${lw(ctx.terms.borrowers, 'borrowers')}, sent once per ${lw(ctx.terms.booking, 'booking')} and time. Open one below to change its words or turn it off. Their timing is under Settings → Plugins.`,
					blocks
				};
			},
			actions: {
				async now(ctx) {
					if (!(await ctx.core.emailReady())) return { ok: false, message: 'Email is off, so nothing was sent. Choose how email is sent under Settings → Email.' };
					const n = await sendDue(ctx);
					return { ok: true, message: n ? `${n} on ${n === 1 ? 'its' : 'their'} way. Settings → Email says when each has gone.` : 'Nothing is due right now.' };
				}
			}
		}
	}
};
