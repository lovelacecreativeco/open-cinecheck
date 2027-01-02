// What "Find a setting" on Settings, and Find anywhere (Ctrl K), look through: the core's pages and what is on them, every
// automatic email, every installed plugin's settings and pages, and the plugins that could be installed. All in the site's
// own words, each only for somebody who may open it.
import { CORE_SETTINGS, findSettings, type Findable } from '../find-setting.ts';
import { can, pluginPagePermission } from '../permissions.ts';
import { siteWords, fillTerms, type Terms } from '../terms.ts';
import { at } from '../addresses.ts';
import { allPlugins, enabledPlugins } from './plugins.ts';
import { autoEmails } from './auto-emails.ts';
import type { Store } from './db.ts';

/** Who is asking, as `can` takes it. */
type Who = Parameters<typeof can>[0];

/** How many matches one search shows. */
export const MOST_FOUND = 20;

/**
 * Finds settings and pages by what somebody types.
 * @param typed The words typed.
 * @param who Who asks: they are shown only what they may open.
 * @param terms The site's words for a person, a booking and the rest.
 * @returns The best matches, and how many there were in all.
 */
export async function findSetting(typed: string, who: Who, terms: Terms, s?: Store): Promise<{ found: Pick<Findable, 'label' | 'where' | 'href'>[]; all: number }> {
	const rows: Findable[] = CORE_SETTINGS.map((r) => ({ ...r, label: siteWords(r.label, terms) }));
	for (const e of await autoEmails(s)) rows.push({ label: e.label, where: 'Automatic emails', href: `/admin/settings/email/automatic#${e.id.replace('.', '-')}`, words: 'email notice', perm: 'settings' });
	const on = await enabledPlugins(s);
	for (const { plugin: p, settings } of on) {
		const page = `/admin/settings/plugins/${p.id}`;
		rows.push({ label: p.name, where: 'Plugins', href: page, words: p.description, perm: 'settings.see' });
		// Its settings are an administrator's to see (the page says so to anyone else).
		for (const f of p.settings ?? []) rows.push({ label: siteWords(f.label, terms), where: p.name, href: `${page}#ps-${p.id}-${f.key}`, words: f.hint, perm: 'settings' });
		for (const m of p.menu ?? []) {
			if (m.whileSetting && settings[m.whileSetting] !== true) continue;
			const key = m.href.split('?')[0].split('/').slice(3).join('/'), to = p.pages && Object.hasOwn(p.pages, key) ? p.pages[key] : undefined;
			rows.push({
				label: fillTerms(m.label, terms), where: `${p.name}, in the menu`, href: at(m.href),
				perm: pluginPagePermission(p.id, { admin: !!(m.admin || to?.admin), permission: to?.permission })
			});
		}
	}
	// Last, so that what is there comes first when both fit as well.
	for (const p of allPlugins()) if (!on.some((x) => x.plugin.id === p.id)) rows.push({ label: p.name, where: 'Plugins, not installed', href: `/admin/settings/plugins#plugin-${p.id}`, words: p.description, perm: 'settings' });
	const hits = findSettings(rows.filter((r) => can(who, r.perm)), typed.slice(0, 100));
	return { found: hits.slice(0, MOST_FOUND).map(({ label, where, href }) => ({ label, where, href })), all: hits.length };
}
