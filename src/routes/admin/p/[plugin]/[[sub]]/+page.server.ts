import { error, fail, redirect } from '@sveltejs/kit';
import { aboutLinks, allPlugins, pageLinks, isUploaded } from '$lib/server/plugins';
import { at, sameApp } from '$lib/addresses';
import { pageContext, pageFor, withCharts } from '$lib/server/plugin-page';
import { cleanAnswer, cleanPage } from '$lib/server/blocks-clean';
import { rowsAtATime } from '$lib/server/more';
import { readSettings } from '$lib/server/settings';
import { fillTerms } from '$lib/terms';
import { cutBlocks } from '$lib/server/blocks-cut';
import { MENU_GROUPS } from '$lib/plugin-api';
import type { PluginPage } from '$lib/plugin-api';
import { can, pluginRole } from '$lib/permissions';
import { kioskLock, kioskPlace } from '$lib/server/kiosk';
import { SESSION_COOKIE, staffForSession } from '$lib/server/auth';
import { isPost, readPost } from '$lib/server/read-post';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

type Ev = RequestEvent | Parameters<PageServerLoad>[0];

/** Does this browser's kiosk lock open that address (its own page, or one its start screen leads to)? */
async function lockOpens(event: Ev, url: URL): Promise<boolean> {
	const session = await staffForSession(event.cookies.get(SESSION_COOKIE));
	const lock = event.locals.staff ? await kioskLock(session?.kiosk, event.locals.staff.id) : null;
	return !lock || kioskPlace(lock, url, 'GET') !== null;
}

const isBlocks = (x: unknown): x is { blocks: Array<{ type: string }> } => !!x && typeof x === 'object' && Array.isArray((x as { blocks?: unknown }).blocks);

/**
 * A page a plugin adds for staff, as blocks the program draws. 404 when the plugin is off or has no such page.
 * @throws error(403) when this person may not; error(404) when there is no such thing; redirect(303) to where the
 * person goes next.
 */
export const load: PageServerLoad = async (event) => {
	const { on, page } = await pageFor(event);
	// A kiosk page is read by whoever holds the screen next: the browser keeps no copy for its Back button (the last
	// customer's booking), so Back asks the server again.
	if (page.kiosk) event.setHeaders({ 'cache-control': 'no-store' });
	let out: unknown;
	try {
		out = (await page.load?.(await pageContext(event, on.settings))) ?? {};
		// Without JavaScript the charts come with the page, when someone asks for them.
		if (event.url.searchParams.get('charts') === 'all') out = await withCharts(event, on, page, out);
	} catch (e) {
		// A plugin's own error: said on the page (the message to administrators, who can fix or remove it).
		console.error(`[plugin ${on.plugin.id}] page "${event.params.sub ?? ''}" failed: ${(e as Error).name}: ${String((e as Error).message).slice(0, 300)}`);
		out = {
			title: on.plugin.name,
			blocks: [{
				type: 'notice', tone: 'error', title: 'This page couldn’t be shown',
				text: pluginRole(event.locals.staff, on.plugin.id) === 'admin'
					? `The ${on.plugin.name} plugin failed: ${String((e as Error).message).slice(0, 300)}`
					: 'Ask an administrator to look at this plugin.'
			}]
		};
	}
	// A load may send the browser on (a kiosk with one choice opens straight to it): a same-app path only, and under a
	// kiosk lock only to a page the lock opens (anything else would bounce back here for ever).
	const to = out && typeof out === 'object' ? (out as { redirect?: unknown }).redirect : undefined;
	if (sameApp(to) && to.length <= 500) {
		const lock = event.locals.kioskHome;
		if (!lock || (await lockOpens(event, new URL(at(to), event.url)))) redirect(303, at(to));
	}
	// A block of a kind the app doesn't draw is left out, so one wrong block never takes the page down.
	// Blocks are checked before they are drawn: a wrong one is named for administrators, never a 500.
	const admin = pluginRole(event.locals.staff, on.plugin.id) === 'admin';
	const clean = cleanPage(out, on.plugin.name, admin);
	if (clean) out = cutBlocks(clean, event.url, rowsAtATime());
	else if (isUploaded(on.plugin.id))
		out = {
			title: on.plugin.name,
			blocks: [{
				type: 'notice', tone: 'error', title: 'This page couldn’t be shown',
				text: admin ? `The ${on.plugin.name} plugin’s page must return { title, blocks: [...] }.` : 'Ask an administrator to look at this plugin.'
			}]
		};
	// A blocks page's title is the page's own; other pages draw their own heading.
	const entry = on.plugin.menu?.find((m) => m.href === `/p/${on.plugin.id}${event.params.sub ? `/${event.params.sub}` : ''}`) ?? on.plugin.menu?.[0];
	// A plugin with no menu link (Webhooks) is reached from Settings, so its page says Settings, not a menu group.
	const group = entry ? MENU_GROUPS[entry.group && entry.group in MENU_GROUPS ? entry.group : 'program'] : null;
	// The record this page shows, when it says so: other plugins' links stand under it (a workflow's button).
	// A page with nothing but words on it says the record isn't there: nothing is offered for that one.
	const there = !isBlocks(out) || out.blocks.some((b) => !['notice', 'text', 'links'].includes(b.type));
	const id = page.record && there && !event.locals.kiosk ? Number(event.url.searchParams.get('id')) : 0;
	const links = Number.isSafeInteger(id) && id > 0 ? await aboutLinks({ kind: page.record!.kind, id }, (p) => can(event.locals.staff, `${p}.use`))
		: page.record || page.kiosk || event.locals.kiosk || !event.locals.staff ? [] : await pageLinks(event.locals.staff, `/p/${on.plugin.id}${event.params.sub ? `/${event.params.sub}` : ''}`);
	return {
		group, links, kioskable: !!page.kiosk && !event.locals.kiosk,
		kioskAway: !!event.locals.kioskHome && event.locals.kiosk !== event.locals.kioskHome, plugin: event.params.plugin,
		pluginName: fillTerms(on.plugin.menu?.find((m) => m.href === `/p/${on.plugin.id}`)?.label ?? on.plugin.name, (await readSettings()).terms),
		sub: event.params.sub ?? '', blocks: isBlocks(out), pageData: out as Record<string, unknown>
	};
};

/** Run one of a page's actions as the signed-in person: admin-only actions refused for staff, same-app redirects only. */
async function runAction(event: RequestEvent, page: PluginPage, settings: Record<string, unknown>, name: string, form: FormData) {
	const act = page.actions && Object.hasOwn(page.actions, name) ? page.actions[name] : undefined;
	if (typeof act !== 'function') error(404, 'No such action.');
	if (page.adminActions?.includes(name)
		&& pluginRole(event.locals.staff, event.params.plugin) !== 'admin') return fail(403, { ok: false, message: 'Only administrators can do that.', _form: String(form.get('_form') ?? '') });
	let out: Awaited<ReturnType<typeof act>>;
	try {
		out = (await act({ ...(await pageContext(event, settings)), form })) ?? { ok: true };
	} catch (e) {
		console.error(`[plugin ${event.params.plugin}] action "${name}" failed: ${(e as Error).name}: ${String((e as Error).message).slice(0, 300)}`);
		return fail(500, {
			ok: false,
			message: pluginRole(event.locals.staff, event.params.plugin) === 'admin'
				? `That didn’t work: ${String((e as Error).message).slice(0, 300)}`
				: 'That didn’t work. Ask an administrator to look at this plugin.',
			_form: String(form.get('_form') ?? '').slice(0, 60)
		});
	}
	if (out && sameApp(out.redirect)) {
		// A locked screen (a customer signing) stays on its own page: going back to the rental is for staff, after unlocking.
		const kiosk = event.locals.kiosk;
		if (kiosk && !(await lockOpens(event, new URL(at(out.redirect), event.url)))) redirect(303, `${kiosk}${kiosk.includes('?') ? '&' : '?'}done=1`);
		redirect(303, at(out.redirect));
	}
	const answer: Record<string, unknown> = { ...cleanAnswer(out), _form: String(form.get('_form') ?? '').slice(0, 60) };
	return answer.ok === false ? fail(400, answer) : answer;
}

// SvelteKit needs action names up front. Pages drawn as data (and every uploaded plugin) post to `act` with
// `_action` naming the plugin's action, so a plugin uploaded after the app started still works. Bundled plugins'
// Svelte pages keep their own named actions. Each one checks that the plugin in the address is on and the page has it.

const names = new Set(allPlugins().flatMap((p) => Object.values(p.pages ?? {}).flatMap((pg) => Object.keys(pg.actions ?? {}))));
names.delete('act');
/** The forms of this page. docs/api has each one’s fields and answers. */
export const actions: Actions = {
	/**
	 * Runs one of the page's actions. `?/<name>` does the same for any action named by a plugin that comes with the
	 * program.
	 * @returns fail(400 or 403 or 500) with what to put right, when it was refused.
	 * @throws error(403) when this person may not; error(404) when there is no such thing; redirect(303) to where the
	 * person goes next.
	 */
	act: async (event: RequestEvent) => {
		const { on, page } = await pageFor(event);
		const form = await readPost(event.request);
		if (!isPost(form)) return form;
		return runAction(event, page, on.settings, String(form.get('_action') ?? ''), form);
	},
	...Object.fromEntries(
		[...names].map((name) => [
			name,
			async (event: RequestEvent) => {
				const { on, page } = await pageFor(event);
				const form = await readPost(event.request);
				return isPost(form) ? runAction(event, page, on.settings, name, form) : form;
			}
		])
	)
};
