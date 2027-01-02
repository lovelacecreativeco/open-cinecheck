import { adminOnly, requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { emailConfig, emailCount, emailLooksOk, emailWays, recentEmail, saveEmailSettings, sendEmail } from '$lib/server/email';
import { moreOf } from '$lib/more';
import { dontSend, sendAgain } from '$lib/server/email-queue';
import { autoEmails } from '$lib/server/auto-emails';
import { whatChanged } from '$lib/activity';
import { secretsProblem } from '$lib/server/secrets';
import { allPlugins, enabledPlugins } from '$lib/server/plugins';

const ADMIN_ONLY = 'change how email is sent.';

/**
 * How email is sent, the ways plugins add, how many automatic emails are on, and the last emails: waiting ones first.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings');
	adminOnly(locals.staff, ADMIN_ONLY);
	const on = new Set((await enabledPlugins()).map((e) => e.plugin.id));
	// Email services that could be installed: the page offers them only while one isn't.
	const more = allPlugins().filter((p) => p.email && !on.has(p.id) && ['postmark', 'emailit'].includes(p.id)).map((p) => p.name);
	const auto = await autoEmails(), moreRecent = moreOf(url, await emailCount(), 'more-emails');
	return {
		auto: { on: auto.filter((e) => e.on).length, total: auto.length }, config: await emailConfig(), ways: await emailWays(),
		recent: await recentEmail(moreRecent.shown), moreRecent, secrets: secretsProblem(), me: locals.staff!.email, more
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves how email is sent. What the server's own variables set can't be changed here.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	save: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const was = await emailConfig(), ways = await emailWays(), say = (v: string) => ways.find((w) => w.value === v)?.label ?? v;
		const r = await saveEmailSettings(await request.formData());
		if (!r.ok) return fail(400, { which: 'save', errors: r.errors });
		const now = await emailConfig();
		await audit(
			'email_settings', 'settings', null,
			{
				via: now.via,
				...whatChanged([
					['Sent by', say(was.via), say(now.via)], ['From', was.from, now.from], ['Replies go to', was.replyTo, now.replyTo],
					['Server', was.smtp.host, now.smtp.host], ['Port', was.smtp.port, now.smtp.port], ['User name', was.smtp.user, now.smtp.user]
				])
			},
			locals.staff!.id
		);
		return { which: 'save', saved: true };
	},
	/**
	 * Sends one test email. 502 when the mail server refuses it.
	 * @returns fail(400 or 502) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	test: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const to = String((await request.formData()).get('to') ?? '').trim();
		if (!emailLooksOk(to)) return fail(400, { which: 'test', errors: { to: 'Write the address to send the test to.' } });
		const r = await sendEmail({
			to, subject: 'A test from Open CineCheck',
			text: 'This is a test email from Open CineCheck. If you can read it, email is set up.\n\nNothing else needs doing.', kind: 'test',
			once: true
		});
		return r.ok ? { which: 'test', sent: to } : fail(502, { which: 'test', failed: r.error });
	},
	/**
	 * Sends one again that wasn't sent, may have gone, or was stopped.
	 * @returns fail(409) when its words are gone.
	 * @throws error(403) without an administrator.
	 */
	again: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const id = Number((await request.formData()).get('id'));
		return Number.isInteger(id) && (await sendAgain(id, locals.staff!.id))
			? { which: 'again' }
			: fail(409, { which: 'again', failed: 'That email can’t be sent again: it went, or its words aren’t kept any more.' });
	},
	/**
	 * Stops one that is waiting.
	 * @returns fail(409) when it isn't waiting any more.
	 * @throws error(403) without an administrator.
	 */
	stop: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const id = Number((await request.formData()).get('id'));
		return Number.isInteger(id) && (await dontSend(id, locals.staff!.id))
			? { which: 'stop' }
			: fail(409, { which: 'stop', failed: 'That email isn’t waiting any more: it has gone, or is going now.' });
	}
};
