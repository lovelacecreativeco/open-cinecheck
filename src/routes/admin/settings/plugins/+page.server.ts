import { PLUGIN_AUDIENCES, type PluginAudience } from '$lib/plugin-api';
import { adminOnly, requirePerm } from '$lib/server/roles';
import { at } from '$lib/addresses';
import { can } from '$lib/permissions';
import { fail, redirect } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { missingPlugins, pluginList, saveSettings, setEnabled, isUploaded, allPlugins, pluginDb, settingsFor } from '$lib/server/plugins';
import { removeUpload, saveUpload, uploadsOn, UPLOAD_MAX_BYTES, uploadedInfo } from '$lib/server/plugin-uploads';
import { text } from '$lib/server/forms';
import { MENU_GROUPS } from '$lib/plugin-api';
import { readSettings } from '$lib/server/settings';
import { fillTerms, siteWords } from '$lib/terms';
import { pluginViews } from '$lib/server/plugin-view';
import { PLUGIN_SETS } from '$lib/plugin-sets';
import { installPluginSet } from '$lib/server/plugin-sets';
import { audienceOf } from '$lib/templates';

// Settings → Plugins: every plugin as a card, installed or removed with one press (src/lib/plugin-api.md). Anyone on staff
// can look; only administrators change anything, and only administrators upload (and only when the server allows it).
const ADMIN_ONLY = 'install or remove plugins.';

/**
 * Every plugin, whether it is on, its settings, and the starter sets.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	// "Find a plugin" is a plain GET form: it works without JavaScript, and with it the list filters as you type.
	const show = url.searchParams.get('show');
	const { terms, template } = await readSettings();
	return {
	find: {
		q: (url.searchParams.get('q') ?? '').trim().slice(0, 80), show: show === 'installed' || show === 'not' ? show : 'all',
		for: Object.hasOwn(PLUGIN_AUDIENCES, url.searchParams.get('for') ?? '') ? (url.searchParams.get('for') as PluginAudience) : ('all' as const)
	} as { q: string; show: 'all' | 'installed' | 'not'; for: PluginAudience | 'all' },
	// A plugin's Open link only for someone its main page lets in: the same check the page itself makes.
	// Descriptions and what each adds, in the site's own words (Student, Checkout; Customer, Rental).
	plugins: await pluginViews(locals.staff, terms),
	// Installed once, but no file or bundled plugin by that id now (an uploaded file lost in a restore).
	missing: await missingPlugins(),
	sets: PLUGIN_SETS,
	// The site's own kind of program (school, rental house or other): its starter sets come first.
	kind: audienceOf(template),
	isAdmin: can(locals.staff, 'settings'),
	deleted: url.searchParams.get('deleted') === '1',
	uploads: { on: uploadsOn(), maxKb: UPLOAD_MAX_BYTES / 1024, files: uploadedInfo().map((u) => ({ id: u.id, sha: u.sha.slice(0, 12), kb: Math.max(1, Math.round(u.bytes / 1024)) })) }
	};
};

const listWords = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const nameOf = (id: string) => allPlugins().find((p) => p.id === id)?.name ?? id;

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Installs a plugin, with its tables. One that needs a key first opens its settings.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator; redirect(303) to /admin/settings/plugins/<id>?installed=1.
	 */
	install: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const id = text(await request.formData(), 'id', 40);
		try {
			if (!(await setEnabled(id, true, locals.staff!.id))) return fail(400, { which: 'plugin', of: id, message: 'No plugin has that name.' });
		} catch (e) {
			// A migration that fails (a typo in an uploaded plugin's SQL) is rolled back and said on its card.
			return fail(400, { which: 'plugin', of: id, message: `${nameOf(id)} couldn’t be installed: ${String((e as Error).message).slice(0, 300)}` });
		}
		const menu = allPlugins().find((p) => p.id === id)?.menu ?? [];
		// One that does nothing until a key is added says so, and its settings open.
		const needs = (await pluginList()).find((p) => p.id === id)?.needs ?? [];
		// One that does nothing until a key is added opens its own settings page, which says what to add.
		if (needs.length) redirect(303, `/admin/settings/plugins/${id}?installed=1`);
		const under = [...new Set(menu.map((m) => MENU_GROUPS[m.group && m.group in MENU_GROUPS ? m.group : 'program']))];
		// A plugin with a page and no menu entry (Webhooks) says where its page is: Settings has a card for it.
		const page = (await pluginList()).find((p) => p.id === id)?.page;
		const terms = (await readSettings()).terms;
		const where = menu.length
			? ` ${menu.map((m) => `“${fillTerms(m.label, terms)}”`).join(' and ')} ${menu.length === 1 ? 'is' : 'are'} in the menu now, under ${under.join(' and ')}.`
			: page && id === 'webhooks' ? ' Open it from its page in the Settings menu, or the Open button here.' : '';
		return { which: 'plugin', of: id, saved: true, newMenu: menu.map((m) => at(m.href)), message: `${nameOf(id)} is installed.${where}` };
	},
	// A starter set: each of its plugins not yet on is installed, in order. One that fails is named, the rest go on.
	/**
	 * Installs the plugins of a starter set that aren't on yet. One that fails is named and the rest go on.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	installSet: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const wanted = text(await request.formData(), 'set', 40);
		const set = PLUGIN_SETS.find((x) => x.id === wanted);
		if (!set) return fail(400, { which: 'set', message: 'No set has that name.' });
		// The set's own choices (the School set: the class's instructor approves) are made only where nobody chose yet.
		const done = await installPluginSet(set, locals.staff!.id);
		const added = done.added;
		const failed = done.failed.map(nameOf);
		const chose = done.chose.map((c) => `In ${nameOf(c.plugin)}, ${c.said}.`);
		const needs = (await pluginList()).filter((p) => added.includes(p.id) && p.needs.length).map((p) => p.name);
		const msg = added.length
			? `${set.name} set: ${added.length} plugin${added.length === 1 ? '' : 's'} installed. Their pages are in the menu now.`
			: `Everything in the ${set.name} set was already installed.`;
		return {
			which: 'set',
			// Exactly what this press installed, so "Turn these off again" takes back these and nothing else.
			added,
			saved: !failed.length,
			message: `${msg}${failed.length ? ` ${listWords(failed)} couldn’t be installed: open ${failed.length === 1 ? 'its' : 'their'} card${failed.length === 1 ? '' : 's'} to try again.` : ''}${needs.length ? ` ${listWords(needs)} need${needs.length === 1 ? 's' : ''} a setting before ${needs.length === 1 ? 'it does' : 'they do'} anything: open ${needs.length === 1 ? 'its' : 'their'} settings.` : ''}${chose.length ? ` ${chose.join(' ')}` : ''} Any of them can be uninstalled on its own.`,
			// Steps about a plugin this press didn't install (a second set after the first) aren't shown again.
			next: (set.next ?? []).filter((n) => (n.plugin ? added.includes(n.plugin) : added.length > 0)).map(({ label, href }) => ({ label, href }))
		};
	},
	// "Turn these off again", after a set: uninstalls the plugins that press installed (sent back as hidden fields).
	// One that now holds live things (open invoices) stays on and is named; its own card can still uninstall it.
	/**
	 * Turns off again what a set just installed. One that now holds live things stays on and is named.
	 * @throws error(403) without an administrator.
	 */
	uninstallSet: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const known = new Set(PLUGIN_SETS.flatMap((x) => x.plugins));
		const ids = [...new Set(f.getAll('id').map((v) => String(v).slice(0, 40)))].filter((id) => known.has(id)).slice(0, 40);
		const on = new Set((await pluginList()).filter((p) => p.enabled).map((p) => p.id));
		const off: string[] = [], kept: string[] = [];
		for (const id of ids) {
			if (!on.has(id)) continue;
			const plugin = allPlugins().find((p) => p.id === id);
			const stops = plugin?.beforeUninstall ? await plugin.beforeUninstall({ db: pluginDb(), settings: await settingsFor(id) }).catch(() => null) : null;
			if (stops) kept.push(nameOf(id));
			else if (await setEnabled(id, false, locals.staff!.id)) off.push(id);
		}
		const msg = off.length ? `${off.length} plugin${off.length === 1 ? '' : 's'} turned off again. Their records are kept.` : 'Nothing to turn off: those plugins were already uninstalled.';
		return {
			which: 'set', saved: !kept.length,
			message: `${msg}${kept.length ? ` ${listWords(kept)} ${kept.length === 1 ? 'is' : 'are'} still on, as ${kept.length === 1 ? 'it has' : 'they have'} things in use: uninstall ${kept.length === 1 ? 'it' : 'them'} from ${kept.length === 1 ? 'its' : 'their'} card.` : ''}`
		};
	},
	/**
	 * Uninstalls a plugin and keeps its records. One that still has live things asks first.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	uninstall: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = text(f, 'id', 40);
		// One that still has live things (open invoices, endpoints) says what stops before it goes.
		const plugin = allPlugins().find((p) => p.id === id);
		if (plugin?.beforeUninstall && f.get('sure') !== 'yes' && (await pluginList()).some((p) => p.id === id && p.enabled)) {
			const stops = await plugin.beforeUninstall({ db: pluginDb(), settings: await settingsFor(id) }).catch(() => null);
			// In the site's own words ("customers", "rentals"), as the descriptions are.
			if (stops) return fail(409, { which: 'uninstall', of: id, message: siteWords(stops, (await readSettings()).terms) });
		}
		if (!(await setEnabled(id, false, locals.staff!.id))) return fail(400, { which: 'plugin', of: id, message: 'No plugin has that name.' });
		return { which: 'plugin', of: id, saved: true, message: `${nameOf(id)} is uninstalled. Its records are kept: install it again to bring them back.` };
	},
	/**
	 * Saves a plugin's settings.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	settings: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = text(f, 'id', 40);
		const r = await saveSettings(id, f, locals.staff!.id);
		return r.ok ? { which: 'settings', of: id, saved: true, message: `${nameOf(id)}: settings saved.` } : fail(400, { which: 'settings', of: id, message: r.message, field: r.field });
	},
	/**
	 * Adds a plugin from a file. Only where the server allows it (`PLUGIN_UPLOADS=on`).
	 * @returns fail(400 or 403) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	upload: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		if (!uploadsOn()) return fail(403, { which: 'upload', problems: ['Uploads are off on this server. The server’s owner turns them on with PLUGIN_UPLOADS=on.'] });
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || !file.size) return fail(400, { which: 'upload', problems: ['Choose a plugin file (.mjs).'] });
		if (file.size > UPLOAD_MAX_BYTES) return fail(400, { which: 'upload', problems: [`The file must be at most ${UPLOAD_MAX_BYTES / 1024} KB.`] });
		let r: Awaited<ReturnType<typeof saveUpload>>;
		try {
			r = await saveUpload(file.name, new Uint8Array(await file.arrayBuffer()));
		} catch (e) {
			return fail(400, { which: 'upload', problems: [`The file couldn’t be used (${(e as Error).name}: ${String((e as Error).message).slice(0, 200)}).`] });
		}
		if (!r.ok) return fail(400, { which: 'upload', problems: r.problems });
		await audit('plugin_uploaded', 'plugin', null, { plugin: r.id }, locals.staff!.id);
		return { which: 'upload', saved: true, of: r.id, message: r.updated ? `${r.name} is updated.` : `${r.name} is uploaded. Press Install on its card to use it.` };
	},
	/**
	 * Uninstalls an uploaded plugin and deletes its file.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator; redirect(303) to /admin/settings/plugins?deleted=1.
	 */
	removeFile: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const id = text(await request.formData(), 'id', 40);
		if (!isUploaded(id)) return fail(400, { which: 'plugin', of: id, message: 'Only an uploaded plugin’s file can be deleted.' });
		await setEnabled(id, false, locals.staff!.id);
		if (!(await removeUpload(id))) return fail(400, { which: 'plugin', of: id, message: 'That file is already gone.' });
		await audit('plugin_file_deleted', 'plugin', null, { plugin: id }, locals.staff!.id);
		// Its own page is gone with the file, so both pages land on the list, which says so.
		redirect(303, '/admin/settings/plugins?deleted=1');
	}
};
