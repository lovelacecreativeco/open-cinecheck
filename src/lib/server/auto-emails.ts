// Automatic emails (Settings → Email → Automatic emails): every email the program sends by itself, in one list, each
// with its own switch and its own words. The core has a few; each installed plugin names its own (`autoEmails`).
//
// Nothing here is an email first. Something happens or falls due, and that is raised as an event (a line in the audit
// log, which Webhooks passes on) whether or not an email follows. Then the email is one thing that may hear it: it is
// written only when its switch is on, and a plugin may take it over (`hooks.autoEmail`) and do something else instead.
// So a program can turn all of them off and let another tool, such as a workflow builder, answer the events.
import { sql } from 'kysely';
import { ALWAYS, fillIn, inTerms, wordsProblem } from '../auto-emails.ts';
import type { AutoEmail, AutoEmailAnswer, AutoEmailInput, AutoEmailRow, EmailAttachment } from '../plugin-api.ts';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { CORE_EMAILS } from './core-emails.ts';
import { emailReady } from './email.ts';
import { queueEmail } from './email-queue.ts';
import { changeSettings, enabledPlugins, hookContext } from './plugins.ts';
import { readSettings, setSetting } from './settings.ts';


/** The audit action that says an automatic email's moment came. */
export const eventAction = (id: string): string => `due_${id.replace(/[^a-z0-9]+/g, '_')}`.slice(0, 60);

type Known = { id: string; def: AutoEmail; plugin: string | null; pluginName: string; settings: Record<string, unknown> };
async function known(s?: Store): Promise<Known[]> {
	const core = new Map((await all<{ key: string; value: string }>(
		sql`SELECT key, value FROM settings WHERE key IN (${sql.join(CORE_EMAILS.map((d) => d.setting ?? ''))})`, s
	)).map((r) => [r.key, r.value]));
	const out: Known[] = CORE_EMAILS.map((def) =>
		({ id: `core.${def.key}`, def, plugin: null, pluginName: '', settings: def.setting && core.has(def.setting) ? { [def.setting]: core.get(def.setting) === '1' } : {} }));
	for (const { plugin, settings } of await enabledPlugins(s)) for (const def of plugin.autoEmails ?? []) if (/^[a-z][a-z0-9_]{0,39}$/.test(def.key)) out.push({
		id: `${plugin.id}.${def.key}`, def, plugin: plugin.id, pluginName: plugin.name, settings
	});
	return out;
}
type Kept = { id: string; is_on: number | null; subject: string | null; body: string | null };
function asRow(k: Known, kept: Kept | undefined, terms: Record<string, string>): AutoEmailRow {
	const kept1 = kept?.is_on === null || kept?.is_on === undefined ? undefined : !!Number(kept.is_on);
	// Its plugin's own setting is its switch. Several emails can share one: then each has its own beside it.
	const own = k.def.setting && k.settings[k.def.setting] === false ? false : kept1 ?? (k.def.setting ? k.settings[k.def.setting] : undefined);
	const custom = typeof kept?.subject === 'string' && typeof kept.body === 'string';
	return {
		id: k.id, plugin: k.plugin, plugin_name: k.pluginName, group: k.def.group
			?? (k.plugin ? k.pluginName : 'Bookings'), label: inTerms(k.def.label, terms), when: inTerms(k.def.when, terms), to: k.def.to, on: typeof own === 'boolean'
				? own
				: k.def.on !== false, without: k.def.without
				? inTerms(k.def.without, terms)
				: null,
		subject: custom ? kept!.subject! : inTerms(k.def.subject, terms), body: custom ? kept!.body! : inTerms(k.def.body, terms), custom,
		placeholders: [...k.def.placeholders, ...ALWAYS.filter((a) => !k.def.placeholders.some((p) => p.key === a.key))],
		event: k.def.event ?? k.id
	};
}

/** Every automatic email there is now: the core's, then each installed plugin's. */
export async function autoEmails(s?: Store): Promise<AutoEmailRow[]> {
	const { terms } = await readSettings(s);
	const kept = new Map((await all<Kept>(sql`SELECT id, is_on, subject, body FROM auto_emails`, s)).map((r) => [r.id, r]));
	return (await known(s)).map((k) => asRow(k, kept.get(k.id), { ...terms }));
}

/** What to change on one: its switch, its words, or back to ours (`reset`). */
export interface AutoEmailChange { on?: boolean; subject?: string; body?: string; reset?: boolean }
/**
 * Turns one on or off, or changes its words.
 * @param id Which, like `reminders.overdue`.
 * @param c What to change. Words go together: a subject and a body.
 * @returns Refused with an error for each box, or null when there is no such email.
 */
export async function changeAutoEmail(id: string, c: AutoEmailChange, staffId: number | null, s?: Store): Promise<{ ok: true } | { ok: false; errors: { subject?: string; body?: string } } | null> {
	const k = (await known(s)).find((x) => x.id === id);
	if (!k) return null;
	const words = c.subject !== undefined || c.body !== undefined;
	const now = asRow(k, await get<Kept>(sql`SELECT id, is_on, subject, body FROM auto_emails WHERE id = ${id}`, s), { ...(await readSettings(s)).terms });
	const subject = (c.subject ?? now.subject).replace(/\s+/g, ' ').trim(), body = (c.body ?? now.body).replace(/\r\n?/g, '\n').trim();
	if (words) {
		const errors = wordsProblem(subject, body, now.placeholders.map((p) => p.key));
		if (Object.keys(errors).length) return { ok: false, errors };
	}
	await immediate(async () => {
		const at = new Date().toISOString();
		if (c.on !== undefined && c.on !== now.on) {
			// One that had a switch among its plugin's settings before this list keeps that one: the two are the same switch.
			const keep = (x: string, v: number | null) =>
				run(sql`INSERT INTO auto_emails (id, is_on, updated_at) VALUES (${x}, ${v}, ${at}) ON CONFLICT (id) DO UPDATE SET is_on = excluded.is_on, updated_at = excluded.updated_at`, s);
			if (!k.def.setting) await keep(id, c.on ? 1 : 0);
			else {
				// The others that share the setting stay as they are: it is on while any of them is.
				const rows = await autoEmails(s);
				const group = (await known(s)).filter((x) => x.plugin === k.plugin && x.def.setting === k.def.setting).map((x) =>
					({ id: x.id, on: x.id === id ? c.on! : !!rows.find((r) => r.id === x.id)?.on }));
				const any = group.some((g) => g.on);
				for (const g of group) if (group.length > 1) await keep(g.id, any ? (g.on ? 1 : 0) : null);
				if (k.plugin) await changeSettings(k.plugin, { [k.def.setting]: any }, staffId, s);
				else await setSetting(k.def.setting, any ? '1' : '0', s);
			}
			await audit(c.on ? 'auto_email_on' : 'auto_email_off', 'auto_email', null, { email: id }, staffId, s);
		}
		if (c.reset) await run(sql`UPDATE auto_emails SET subject = NULL, body = NULL, updated_at = ${at} WHERE id = ${id}`, s);
		else if (words) await run(
			sql`INSERT INTO auto_emails (id, subject, body, updated_at) VALUES (${id}, ${subject}, ${body}, ${at}) ON CONFLICT (id) DO UPDATE SET subject = excluded.subject, body = excluded.body, updated_at = excluded.updated_at`,
			s
		);
		if (c.reset || words) await audit(c.reset ? 'auto_email_reset' : 'auto_email_words', 'auto_email', null, { email: id }, staffId, s);
	}, s);
	return { ok: true };
}

/**
 * An automatic email's moment came. Raises its event, then sends the email when it is on and nobody took it over. Called
 * again for the same thing (`once`), it says the event only the first time, and sends the email when it hasn't yet: one
 * switched on a little late still goes.
 * @param id Which, like `reminders.overdue`.
 * @param e Who to, what its placeholders say, and what it is about. `values` and `attachments` may be functions, asked
 * only when they are needed.
 * @returns What became of it.
 */
export async function autoEmail(id: string, e: AutoEmailInput, staffId: number | null, s?: Store): Promise<AutoEmailAnswer> {
	const k = (await known(s)).find((x) => x.id === id);
	if (!k) return { did: 'unknown', first: false };
	return immediate(async () => {
		const at = new Date().toISOString(), once = e.once?.slice(0, 200) ?? null;
		const to = [...new Set([e.to].flat().map((x) => x.trim()).filter(Boolean))];
		let first = true;
		if (once !== null) {
			first = (await run(sql`INSERT INTO auto_email_runs (id, once_key, told_at) VALUES (${id}, ${once}, ${at}) ON CONFLICT (id, once_key) DO NOTHING`, s)).changes === 1;
			if (!first && (await get<{ queued_at: string | null }>(sql`SELECT queued_at FROM auto_email_runs WHERE id = ${id} AND once_key = ${once}`, s))?.queued_at) return { did: 'before', first };
		}
		// The event first, on or off. One the program already has an event for (`event`) was said by whoever called.
		if (first && !k.def.event) await audit(
			eventAction(id), e.about?.entity ?? (e.bookingId ? 'booking' : 'auto_email'), e.about?.id ?? e.bookingId ?? null,
			{ email: id, ...(e.data ?? {}) }, staffId, s
		);
		const done = async () => { if (once !== null) await run(sql`UPDATE auto_email_runs SET queued_at = ${at} WHERE id = ${id} AND once_key = ${once}`, s); };
		const row = asRow(k, await get<Kept>(sql`SELECT id, is_on, subject, body FROM auto_emails WHERE id = ${id}`, s), { ...(await readSettings(s)).terms });
		let made: { subject: string; text: string; attachments: EmailAttachment[] } | null = null;
		const make = async () => {
			if (made) return made;
			const values: Record<string, string> = { business: (await readSettings(s)).name, ...(typeof e.values === 'function' ? await e.values() : e.values) };
			return (made = {
				subject: fillIn(row.subject, values).replace(/\s+/g, ' ').slice(0, 200), text: fillIn(row.body, values),
				attachments: (typeof e.attachments === 'function' ? await e.attachments() : e.attachments) ?? []
			});
		};
		for (const { plugin, settings } of await enabledPlugins(s)) {
			if (!plugin.hooks?.autoEmail) continue;
			try {
				if ((await plugin.hooks.autoEmail(await hookContext(s, settings, staffId), {
					id, label: row.label, on: row.on, first, to, bookingId: e.bookingId ?? null, data: e.data ?? {}, secret: !!e.secret,
					...(await make())
				})) === 'taken') {
					await done();
					return { did: 'taken', first };
				}
			} catch (err) {
				console.error(`plugin ${plugin.id} autoEmail failed:`, (err as Error).message);
			}
		}
		if (!row.on) return { did: 'off', first };
		if (!to.length) return { did: 'no_address', first };
		if (!(await emailReady(s))) return { did: 'email_off', first };
		const m = await make();
		// One that can't be sent at all (not an address) is said in the email log once, and isn't asked for again.
		await done();
		let went = 0, no = '';
		for (const x of to) {
			const q = await queueEmail(
				{ to: x, subject: m.subject, text: m.text, kind: e.kind ?? id.replace(/[^a-z0-9]+/g, '_'), bookingId: e.bookingId ?? null, attachments: m.attachments, until: e.until, secret: e.secret },
				s
			);
			if (q.ok) went++;
			else no = q.error;
		}
		return went ? { did: 'queued', first } : { did: 'refused', first, message: no };
	}, s);
}

/** Would this one be sent now: it is on, and email is set up. For a page that says "we've emailed you". */
export async function autoEmailReady(id: string, s?: Store): Promise<boolean> {
	const k = (await known(s)).find((x) => x.id === id);
	return !!k && asRow(k, await get<Kept>(sql`SELECT id, is_on, subject, body FROM auto_emails WHERE id = ${id}`, s), {}).on && (await emailReady(s));
}
