// A plugin's public page (src/lib/plugin-api.md, "Public pages"), at /pub/<id>/<key>/<rest> or at a short address the plugin
// names (/gear, /account). No one is signed in. A private page's address carries its own proof (a token) and is never
// indexed; a page marked `index: true` is a shop window: indexable, with the head its load gives (title, description,
// canonical, structured data). Blocks, or a bundled plugin's own component (PUBLIC_PAGES). 404 while the plugin is off.
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { allPlugins, enabledPlugins, isUploaded, wasInstalled } from './plugins.ts';
import { cleanAnswer, cleanPage, plain } from './blocks-clean.ts';
import { cutBlocks } from './blocks-cut.ts';
import { publicContext } from './public-context.ts';
import { readSettings } from './settings.ts';
import { allowFrom } from './rate.ts';
import { frontOf, readHome, shortsNow } from './site.ts';
import { cleanHead } from '../seo.ts';
import { pageAt, shortAddresses, shortFor } from '../home.ts';
import { readPath, sameApp } from '../addresses.ts';
import { PUBLIC_PAGES } from '../../plugins/components.ts';
import type { PublicHead } from '../plugin-api.ts';

/** Which plugin's page, and what follows it in the address. */
export interface PageAsked { plugin: string; key: string; rest: string }
/**
 * The page a short address opens. A plugin that is off still owns its addresses, so its page can say so.
 * @throws error(404) when nothing has this address.
 */
export async function askedAt(pathname: string): Promise<PageAsked> {
	const path = (readPath(pathname) ?? pathname).replace(/\/+$/, '');
	const hit = pageAt(path, await shortsNow()) ?? pageAt(path, shortAddresses(allPlugins().filter((p) => !isUploaded(p.id))));
	if (!hit) error(404, 'There is no such page.');
	return hit;
}

/**
 * The page that was asked for. A plugin that was uninstalled says so (503), anything else that isn't there is a
 * 404.
 */
async function pageFor(a: PageAsked) {
	const on = (await enabledPlugins()).find((p) => p.plugin.id === a.plugin);
	const pages = on?.plugin.public;
	const page = pages && Object.hasOwn(pages, a.key) ? pages[a.key] : undefined;
	// A plugin's page while it is uninstalled: said in words, with who to ask, not a bare 404. One that was never
	// installed here has no pages: /about at a school without a shop is just an address with nothing at it.
	if (!on && (await wasInstalled(a.plugin)) && allPlugins().some((p) => p.id === a.plugin && p.public && Object.hasOwn(p.public, a.key)))
		error(503, `This page is switched off right now. Ask ${(await readSettings()).name} about it.`);
	if (!on || !page) error(404, 'There is no such page.');
	return { on, page };
}
/** A bundled plugin's own component for this page, if it has one (an uploaded plugin is blocks only). */
const componentFor = (plugin: string, key: string) => (!isUploaded(plugin) && Object.hasOwn(PUBLIC_PAGES, plugin) && Object.hasOwn(PUBLIC_PAGES[plugin], key) ? PUBLIC_PAGES[plugin][key] : null);
/**
 * A shop window is browsed page after page (and by search engines): a looser limit than a private link.
 * @throws error(429) past 300 looks a minute from one network, or 60 for a private page and for forms.
 */
export function limitPublic(getIp: () => string, what: string, open: boolean) {
	if (!allowFrom(`pub${open ? 'open' : ''}:${what}`, getIp(), open ? 300 : 60, 60_000)) error(429, 'Too many requests. Wait a minute and try again.');
}

/**
 * Loads a plugin's public page.
 * @param e The request.
 * @param a Which plugin and which of its pages.
 * @returns What the page is drawn from: blocks, or the data of a page with a component of its own.
 * @throws redirect(301 or 303) to the short address when it has one; error(404) for no such page, error(429) for too
 * many requests, error(503) for a plugin that was uninstalled.
 */
export async function loadPublic(e: Pick<RequestEvent, 'url' | 'getClientAddress' | 'setHeaders' | 'cookies' | 'locals'>, a: PageAsked) {
	const { url, setHeaders, cookies } = e;
	const { on, page } = await pageFor(a);
	const id = on.plugin.id, open = page.index === true;
	limitPublic(e.getClientAddress, a.plugin, open);
	const shorts = await shortsNow();
	// One address for each page: the long one goes on to the short one, with its question.
	const short = shortFor(id, a.key, a.rest, shorts);
	if (short && (readPath(url.pathname) ?? url.pathname) !== short) {
		if (!open) setHeaders({ 'cache-control': 'no-store' });
		redirect(open ? 301 : 303, short.split('/').map(encodeURIComponent).join('/') + url.search);
	}
	const mine = (path: string) => path.startsWith(`/pub/${id}/`) || pageAt(path, shorts)?.plugin === id;
	let out: unknown;
	try {
		out = await page.load({ ...(await publicContext(id, on.settings, url, a.rest, cookies, e.getClientAddress())), staff: !!e.locals?.staff });
	} catch (err) {
		console.error(`[plugin ${id}] public page "${a.key}" failed: ${(err as Error).message}`);
		error(500, 'This page couldn’t be shown. Try again later.');
	}
	// A load may send the browser on to another of the plugin's own public pages (a customer portal that is signed in
	// goes from its sign-in page to the account; a one-time handoff fills a cart, then shows it), or home. Nowhere else.
	if (out && typeof out === 'object' && 'redirect' in out) {
		const to = String((out as { redirect: unknown }).redirect);
		if (to === '/' || (mine(to.split('?')[0]) && !/[\s\\]|\.\./.test(to))) {
			setHeaders({ 'cache-control': 'no-store' });
			// With the home page off, / is the staff's way in: a visitor gets the plugin's own first page instead.
			redirect(303, to === '/' && !(await readHome()).on ? (shorts.find((s) => s.plugin === id && s.address !== short)?.address ?? to) : to);
		}
		error(500, 'This page couldn’t be shown.');
	}
	// A made-up or expired address is a 404 (with the plugin's words), not a page that says so.
	if (out && typeof out === 'object' && 'missing' in out) error(404, String((out as { missing: unknown }).missing).slice(0, 300) || 'There is no such page.');
	// The staff page it belongs to is for staff: nobody else's browser is sent it.
	const { staffBack: back, ...shown } = (out ?? {}) as { staffBack?: { label?: unknown; href?: unknown } };
	const staffBack = back && e.locals?.staff && typeof back.label === 'string' && sameApp(back.href) ? { label: back.label.slice(0, 80), href: back.href } : null;
	out = shown;
	const p = await readSettings();
	const raw = (out as { head?: PublicHead })?.head ?? null;
	// Only an indexable page says anything about itself in the head; any public page may name its own top bar.
	const head = cleanHead(open ? raw : raw?.brand ? { brand: raw.brand, title: raw.title } : null, {
		plugin: id, origin: process.env.ORIGIN ?? '', fallbackTitle: String((out as { title?: unknown })?.title ?? on.plugin.name).slice(0, 70),
		short: mine
	});
	const indexed = open && !head.noindex;
	// Private pages: never stored, never indexed. A shop window may differ per browser (a cart), so it is kept private.
	setHeaders({ 'cache-control': open ? 'private, no-cache' : 'no-store', ...(indexed ? {} : { 'x-robots-tag': 'noindex' }) });
	// The pages of a plugin with short addresses are part of the program's front: its menu on top.
	const site = shorts.some((s) => s.plugin === id) ? await frontOf({ url, cookies }) : null;
	const base = { plugin: id, key: a.key, head, indexed, open, siteName: p.name, brand: head.brand, site, ...(staffBack ? { staffBack } : {}) };
	if (componentFor(id, a.key) !== null) {
		const data = plain(out);
		if (!data || typeof data !== 'object') error(500, 'This page couldn’t be shown.');
		return { ...base, pageData: data as Record<string, unknown>, component: true };
	}
	const clean = cleanPage(out, on.plugin.name, false);
	if (!clean) error(500, 'This page couldn’t be shown.');
	return { ...base, pageData: cutBlocks(clean, url) as unknown as Record<string, unknown>, component: false };
}

/**
 * Runs a form of a plugin's public page. The action's name comes in the field `_action`.
 * @param e The request, with the posted form.
 * @param a Which plugin and which of its pages.
 * @returns What the plugin said. A refusal comes with status 400.
 * @throws error(404) for no such page or action, error(429) for too many posts, and what the plugin itself refuses
 * with.
 */
export async function actPublic(e: Pick<RequestEvent, 'url' | 'request' | 'getClientAddress' | 'cookies'>, a: PageAsked) {
	const { on, page } = await pageFor(a);
	// Posts are limited tightly whatever the page: a form anyone can send.
	limitPublic(e.getClientAddress, a.plugin, false);
	const form = await e.request.formData();
	const name = String(form.get('_action') ?? '');
	const act = page.actions && Object.hasOwn(page.actions, name) ? page.actions[name] : undefined;
	if (typeof act !== 'function') error(404, 'No such action.');
	let out: Record<string, unknown>;
	try {
		out = (await act({ ...(await publicContext(on.plugin.id, on.settings, e.url, a.rest, e.cookies, e.getClientAddress())), form })) ?? { ok: true };
	} catch (err) {
		console.error(`[plugin ${on.plugin.id}] public action "${name}" failed: ${(err as Error).message}`);
		return fail(500, { ok: false, message: 'That didn’t work. Try again in a minute.', _form: String(form.get('_form') ?? '').slice(0, 60) });
	}
	// A public page may send the browser on to a payment provider (an https address) or within this app.
	if (typeof out.redirect === 'string' && (sameApp(out.redirect) || /^https:\/\//.test(out.redirect))) redirect(303, out.redirect, { external: true });
	const answer: Record<string, unknown> = { ...cleanAnswer(out), _form: String(form.get('_form') ?? '').slice(0, 60) };
	return answer.ok === false ? fail(400, answer) : answer;
}
