// Settings opens on a page of cards, in groups: what this person may open, each with a few words on where it stands
// (Email: Off), then every installed plugin. Each card leads to one page, and each page leads back here. A group
// shows only when it has a card the person can open; each page still checks its own permission (routePermission).
import { can } from '$lib/permissions';
import { requirePerm } from '$lib/server/roles';
import { pluginList } from '$lib/server/plugins';
import { emailConfig } from '$lib/server/email';
import { readSettings } from '$lib/server/settings';
import { systemStatus } from '$lib/server/status';
import { siteWords } from '$lib/terms';
import { findSetting } from '$lib/server/find-setting';

/**
 * Every settings page this person may open, with a line on how each stands. With `?find`, what those words find among
 * the settings and the installed plugins' pages.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	const me = locals.staff;
	const see = can(me, 'settings.see');
	const admin = can(me, 'settings');
	const plugins = see ? await pluginList() : [];
	const terms = see ? (await readSettings()).terms : null;
	const installed = plugins
		.filter((p) => p.enabled)
		// A plugin's name is its name everywhere ("Room bookings", as on the Plugins page); its description is in the site's words.
		.map((p) => ({ id: p.id, name: p.name, description: terms ? siteWords(p.description, terms) : p.description, needs: p.needs.length > 0, settings: p.fields.length, icon: p.icon, area: p.area }))
		.sort((a, b) => a.name.localeCompare(b.name));
	const typed = (url.searchParams.get('find') ?? '').trim().slice(0, 100);
	return {
		find: { typed, ...(typed ? await findSetting(typed, me, (await readSettings()).terms) : { found: [], all: 0 }) },
		settingsMenu: {
			see,
			admin,
			staff: can(me, 'staff'),
			trouble: admin ? (await systemStatus()).filter((c) => c.state === 'error' || c.state === 'warn').length : 0,
			email: admin ? ((await emailConfig()).via === 'off' ? 'Off' : 'On') : null,
			plugins: installed,
			pluginCount: { on: installed.length, all: plugins.length }
		}
	};
};
