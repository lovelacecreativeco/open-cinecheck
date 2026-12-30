import { can, pluginRole } from '$lib/permissions';
import { error } from '@sveltejs/kit';
import { enabledPlugins, pluginDb } from '$lib/server/plugins';
import { coreFor } from '$lib/server/plugin-core';
import { readSettings } from '$lib/server/settings';
import { fileResponse } from '$lib/server/file-response';
import { missingFile } from '$lib/server/missing';
import { at } from '$lib/addresses';
import type { RequestHandler } from './$types';

// A plugin's download (a CSV of hours, say): staff only (the hook guards every page but sign-in), `admin` files
// only for administrators. Sent as an attachment with a safe file name, never shown in the page.
/**
 * A file a plugin makes for staff: a list as CSV, an invoice as PDF.
 * @throws error(401) when nobody is signed in; error(403) when this person may not; error(404) when there is no
 * such thing.
 */
export const GET: RequestHandler = async (event) => {
	const staff = event.locals.staff;
	if (!staff) error(401, 'Sign in first.');
	const on = (await enabledPlugins()).find((p) => p.plugin.id === event.params.plugin);
	const files = on?.plugin.files;
	const file = files && Object.hasOwn(files, event.params.name) ? files[event.params.name] : undefined;
	if (!on || !file) error(404, 'No such file.');
	if (file.admin && !can(staff, `${on.plugin.id}.admin`)) error(403, 'Only administrators can download this.');
	if (!can(staff, `${on.plugin.id}.use`)) error(403, 'Your role doesn’t allow this. Ask an administrator if you need it.');
	const program = await readSettings();
	const out = await file.make({
		db: pluginDb(), url: event.url, settings: on.settings, staffId: staff.id, staffRole: pluginRole(staff, on.plugin.id),
		can: (perm: string) => can(staff, perm), terms: { ...program.terms }, zone: program.timeZone, program: program.name, now: new Date(),
		core: coreFor(staff.id)
	});
	if (typeof out.missing === 'string') {
		const main = on.plugin.menu?.[0];
		return missingFile(
			event, String(out.missing).slice(0, 200) || 'No such file.',
			main ? { label: main.label.replace(/\{(\w+)\}/g, (all, k) => (program.terms as unknown as Record<string, string>)[k] ?? all), href: at(main.href) } : undefined
		);
	}
	const name = String(out.filename).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || 'download.txt';
	return fileResponse(out, name, event.url.searchParams.get('view') === '1');
};
