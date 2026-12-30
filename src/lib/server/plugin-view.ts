// A plugin as Settings shows it: its description and what it adds in the site's own words (Student, Checkout;
// Customer, Rental), its settings with their values (a secret only says whether it is set), and its Open link only
// for someone its main page lets in, the same check the page itself makes.
import { can, pluginPagePermission } from '$lib/permissions';
import { allPlugins, pluginList } from '$lib/server/plugins';
import { siteWords, type Terms } from '$lib/terms';
import { readSettings } from '$lib/server/settings';
import { audienceOf } from '$lib/templates';
import type { PluginAudience } from '$lib/plugin-api';

const SCHOOL: PluginAudience[] = ['education', 'high-school', 'higher-ed'];
/** Is a partner plugin for this kind of program? A school isn't offered a rental-house plugin, nor a rental house a
 *  school one; a partner for everyone, or for both, always shows. */
export function fitsProgram(bestFor: PluginAudience[], audience: 'school' | 'rental' | 'other'): boolean {
	if (audience === 'other' || bestFor.includes('everyone')) return true;
	return audience === 'school' ? bestFor.some((a) => SCHOOL.includes(a)) : bestFor.includes('rental');
}

/**
 * Every plugin, as Settings → Plugins shows it to this person.
 * @param staff Who is looking. What they may not open has no link.
 * @param terms The program's words, put in place of the plugins' own.
 * @returns In the order of the list.
 */
export async function pluginViews(staff: App.Locals['staff'], terms: Terms) {
	const list = await pluginList();
	const audience = audienceOf((await readSettings()).template);
	return list.map((p) => {
		const main = allPlugins().find((x) => x.id === p.id)?.pages?.[''];
		return {
			...p,
			description: siteWords(p.description, terms),
			adds: p.adds.map((a) => siteWords(a, terms)),
			// "Works with Class rosters: …", with whether that partner is on, for its Install button.
			// A partner meant for another kind of program isn't offered, unless it is already on.
			worksWith: p.worksWith.flatMap((w) => {
				const o = list.find((x) => x.id === w.id)!;
				return o.enabled || fitsProgram(o.bestFor, audience) ? [{ id: w.id, name: o.name, on: o.enabled, line: siteWords(w.line, terms) }] : [];
			}),
			fields: p.fields.map((f) => ({ ...f, label: siteWords(f.label, terms), ...(f.hint ? { hint: siteWords(f.hint, terms) } : {}) })),
			page: p.page && main && can(staff, pluginPagePermission(p.id, main)) ? p.page : null
		};
	});
}
