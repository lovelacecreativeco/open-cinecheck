// One plugin's own page in Settings: what it does and adds, Install or Uninstall, Open, and its settings. Every
// plugin has one, installed or not; installed ones are listed in the Settings menu. The actions are the Plugins
// page's own (install, uninstall, settings, removeFile), so both pages change a plugin the same way.
import { error } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { readSettings } from '$lib/server/settings';
import { pluginViews } from '$lib/server/plugin-view';

/**
 * One plugin: what it does, its settings, and what it still needs. 404 when there is no such plugin.
 * @throws error(403) without `settings.see`; error(404) when there is no such thing.
 */
export const load = async ({ locals, params, url }) => {
	requirePerm(locals, 'settings.see');
	const p = (await pluginViews(locals.staff, (await readSettings()).terms)).find((x) => x.id === params.id);
	if (!p) error(404, 'No plugin has that name.');
	return { plugin: p, isAdmin: can(locals.staff, 'settings'), justInstalled: url.searchParams.get('installed') === '1' && p.enabled };
};

export { actions } from '../+page.server';
