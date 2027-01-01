// A plugin's page and what its loader is handed, shared by the page itself (/p/<id>/<sub>) and by the blocks it
// fetches afterwards (/p/<id>/later/<block>/<sub>): the same permission is checked for both.
import { error, type RequestEvent } from '@sveltejs/kit';
import { enabledPlugins, pluginDb } from './plugins';
import { inner, sameApp } from '$lib/addresses';
import { cleanAnswer } from './blocks-clean';
import { coreFor } from './plugin-core';
import { readSettings } from './settings';
import { rowsAtATime } from './more';
import type { Block, PageContext, PluginPage } from '$lib/plugin-api';
import { can, pluginPagePermission, pluginRole } from '$lib/permissions';

type Ev = Pick<RequestEvent, 'locals' | 'url'> & { params: { plugin: string; sub?: string } };

/**
 * The plugin's page at this address, for somebody who may open it.
 * @returns The plugin, its settings and the page.
 * @throws error(404) when the plugin is off or has no such page, error(403) when this person may not open it.
 */
export async function pageFor(event: Ev) {
	const { plugin: id, sub } = event.params;
	const on = (await enabledPlugins()).find((p) => p.plugin.id === id);
	// Own keys only: "constructor" and the like are no page.
	const pages = on?.plugin.pages;
	const page = pages && Object.hasOwn(pages, sub ?? '') ? pages[sub ?? ''] : undefined;
	if (!on || !page) error(404, 'That plugin is switched off or has no such page.');
	// The permission the page needs (opencinecheck.com/docs/settings/roles): its own, else `<id>.admin` for an administrator page, else `<id>.use`.
	const need = pluginPagePermission(on.plugin.id, page);
	if (!can(event.locals.staff, need)) error(403, page.admin ? 'Only administrators can open this page.' : 'Your role doesn’t allow this. Ask an administrator if you need it.');
	return { on, page };
}

/** What a plugin's page is handed. Its address is without `/admin`, as the plugin wrote it. */
export async function pageContext(event: Ev, settings: Record<string, unknown>): Promise<PageContext> {
	const program = await readSettings();
	const staff = event.locals.staff!;
	// A plugin reads the page's address as it writes it, without /admin.
	const url = new URL(event.url);
	url.pathname = inner(url.pathname) ?? url.pathname;
	return {
		db: pluginDb(), url, rowsAtATime: rowsAtATime(), settings, staffId: staff.id, staffRole: pluginRole(staff, event.params.plugin),
		can: (perm: string) => can(staff, perm), terms: { ...program.terms }, zone: program.timeZone, program: program.name, now: new Date(),
		core: coreFor(staff.id), kiosk: event.locals.kiosk ? (inner(event.locals.kiosk) ?? event.locals.kiosk) : null
	};
}

/** One block a page left for later, made now: its blocks, or null when the page has none by that name. */
export async function laterBlocks(event: Ev, on: Awaited<ReturnType<typeof pageFor>>['on'], page: PluginPage, id: string): Promise<Block[] | null> {
	const made = await page.later?.(await pageContext(event, on.settings), id);
	return Array.isArray(made) ? made : null;
}

/** The page with its later blocks in place, made one after another: for a browser without JavaScript. */
export async function withCharts(event: Ev, on: Awaited<ReturnType<typeof pageFor>>['on'], page: PluginPage, out: unknown): Promise<unknown> {
	const blocks = (out as { blocks?: unknown } | null)?.blocks;
	if (!page.later || !Array.isArray(blocks)) return out;
	const all: unknown[] = [];
	for (const b of blocks as Array<{ type?: unknown; id?: unknown }>) {
		if (b?.type === 'later') all.push(...((await laterBlocks(event, on, page, String(b.id))) ?? []));
		else all.push(b);
	}
	return { ...(out as object), blocks: all };
}

/**
 * Runs one of a page's actions as the signed-in person: one only administrators may use is refused to others, and one that
 * fails is said in words. Shared by the plugin's own page and its part of a record's page.
 * @param staff Who pressed it.
 * @param pluginId The plugin whose page it is.
 * @param page The page that has the action.
 * @param ctx What the action is given, from `pageContext`.
 * @param name The action's name, as the form sent it.
 * @param form What was filled in.
 * @returns The answer as the page shows it, its status, and where the plugin sends the person on to, when it does.
 * @throws error(404) when the page has no such action.
 */
export async function runPageAction(staff: App.Locals['staff'], pluginId: string, page: PluginPage, ctx: PageContext, name: string, form: FormData): Promise<{ status: 200 | 400 | 403 | 500; answer: Record<string, unknown>; to?: string }> {
	const act = page.actions && Object.hasOwn(page.actions, name) ? page.actions[name] : undefined;
	if (typeof act !== 'function') error(404, 'No such action.');
	const _form = String(form.get('_form') ?? '').slice(0, 60), admin = pluginRole(staff, pluginId) === 'admin';
	if (page.adminActions?.includes(name) && !admin) return { status: 403, answer: { ok: false, message: 'Only administrators can do that.', _form } };
	let out: Awaited<ReturnType<typeof act>>;
	try {
		out = (await act({ ...ctx, form })) ?? { ok: true };
	} catch (e) {
		console.error(`[plugin ${pluginId}] action "${name}" failed: ${(e as Error).name}: ${String((e as Error).message).slice(0, 300)}`);
		return { status: 500, answer: { ok: false, message: admin ? `That didn’t work: ${String((e as Error).message).slice(0, 300)}` : 'That didn’t work. Ask an administrator to look at this plugin.', _form } };
	}
	const answer: Record<string, unknown> = { ...cleanAnswer(out), _form }, to = out && sameApp(out.redirect) ? out.redirect : undefined;
	return { status: answer.ok === false ? 400 : 200, answer, ...(to ? { to } : {}) };
}
