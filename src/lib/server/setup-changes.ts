// Changing how the program is set up from a list: install a plugin, change one of its settings, one of the program's
// words, its name, its time zone or how it lists gear. A list is checked first (what each change is now and would be, in words) and applied
// only for someone who may change Settings. For a guide that asks how a place works and suggests settings
// (opencinecheck.com/docs/developers/api). Never here: removing a plugin, a password or key, people, roles.
import { cleanTerms, DEFAULT_TERMS, lower, TERM_LABELS, type Terms } from '../terms.ts';
import { validZone } from '../format.ts';
import { can } from '../permissions.ts';
import type { SettingField, SetupChange, SetupCheck, SetupNow } from '../plugin-api.ts';
import { groupBy, groupChoices, groupsInvoices } from './gear-groups.ts';
import { listValues } from './gear-lists.ts';
import { audit, immediate, type Store } from './db.ts';
import { readSettings, setSetting } from './settings.ts';
import { changeSettings, pluginList, setEnabled, settingsProblem } from './plugins.ts';
import { holderOfStaff } from './roles.ts';

/** The most changes one suggestion may hold. */
export const MAX_CHANGES = 60;

/** A setting's value in words: Yes, the choice's label, the number. */
function shown(f: SettingField, v: unknown): string {
	if (f.type === 'boolean') return v === true || v === 'yes' ? 'Yes' : 'No';
	const o = f.options?.find((x) => x.value === String(v ?? ''));
	return o ? o.label : String(v ?? '') || 'Empty';
}

/**
 * How the program is set up now. Secrets are left out whole.
 * @param plugin Just that one, with its settings; without it, settings come only for the plugins installed.
 * @returns The settings, the rules and the plugins, as a proposal to change them names them.
 */
export async function setupNow(plugin?: string, s?: Store): Promise<SetupNow> {
	const p = await readSettings(s);
	const list = (await pluginList(s)).filter((x) => !plugin || x.id === plugin);
	return {
		program: {
			name: p.name, time_zone: p.timeZone, template: p.template, gear_group: (await groupBy(s)).value,
			gear_group_invoices: (await groupsInvoices(s)) ? 'yes' : 'no', list_values: (await listValues(s)) ? 'yes' : 'no'
		},
		words: { ...p.terms },
		plugins: list.map((x) => ({
			id: x.id, name: x.name, description: x.description, category: x.category, best_for: x.bestFor, installed: x.enabled, needs: x.needs,
			settings: x.enabled || plugin
				? x.fields.filter((f) => f.type !== 'secret').map((f) =>
					({ key: f.key, label: f.label, hint: f.hint, type: f.type, options: f.options, min: f.min, max: f.max, value: x.values[f.key] as string | number | boolean }))
				: undefined
		}))
	};
}

/** The plugins and settings as they are, read once for checking a whole list. */
export const setupState = async (s?: Store) => ({ plugins: await pluginList(s), settings: await readSettings(s) });

/**
 * What one change is now and would be, or why it can't be made. Writes nothing.
 * @param c The change.
 * @param read How things stand now, when it was read already.
 * @returns What it is about, its value now and after, and `same` when nothing would change; or the reason.
 */
export async function checkSetup(c: SetupChange, s?: Store, read?: Awaited<ReturnType<typeof setupState>>): Promise<SetupCheck> {
	const { plugins, settings } = read ?? (await setupState(s));
	const no = (message: string): SetupCheck => ({ ok: false, message });
	const yes = (label: string, from: string, to: string): SetupCheck => ({ ok: true, label, from, to, same: from === to });
	if (c.kind === 'install') {
		const p = plugins.find((x) => x.id === c.plugin);
		if (!p) return no(`No plugin is called “${String(c.plugin).slice(0, 40)}”.`);
		return yes(p.name, p.enabled ? 'Installed' : 'Not installed', 'Installed');
	}
	if (c.kind === 'setting') {
		const p = plugins.find((x) => x.id === c.plugin);
		if (!p) return no(`No plugin is called “${String(c.plugin).slice(0, 40)}”.`);
		const f = p.fields.find((x) => x.key === c.key);
		if (!f) return no(`${p.name} has no setting “${String(c.key).slice(0, 40)}”.`);
		if (f.type === 'secret') return no(`${f.label} is a password or key: only a person types it, on ${p.name}’s settings.`);
		const why = await settingsProblem(p.id, { [f.key]: c.value }, s);
		return why ? no(why) : yes(`${p.name}: ${f.label}`, shown(f, p.values[f.key]), shown(f, f.type === 'number' ? Number(c.value) : c.value));
	}
	if (c.kind === 'word') {
		if (!Object.hasOwn(DEFAULT_TERMS, c.word)) return no(`There is no word “${String(c.word).slice(0, 40)}” to change.`);
		const v = String(c.value ?? '').trim();
		if (!v || v.length > 40) return no('A word is 1 to 40 characters.');
		return yes(`Word for ${lower(TERM_LABELS[c.word as keyof Terms])}`, settings.terms[c.word as keyof Terms], v);
	}
	if (c.kind === 'program') {
		const now = settings;
		const v = String(c.value ?? '').trim();
		if (c.key === 'name') return v && v.length <= 80 ? yes('The program’s name', now.name, v) : no('The program’s name is 1 to 80 characters.');
		if (c.key === 'gear_group') {
			const o = (await groupChoices(s)).find((x) => x.value === v);
			return o
				? yes('Group gear by', (await groupBy(s)).label, o.label)
				: no(`Gear can’t be grouped by “${v.slice(0, 60)}”. Use none, category, location or field: and the key of one of your own fields.`);
		}
		if (c.key === 'gear_group_invoices' || c.key === 'list_values') {
			const word = (y: boolean) => (y ? 'Yes' : 'No');
			if (!/^(yes|no)$/i.test(v)) return no('Say yes or no.');
			return c.key === 'list_values'
				? yes('Show values on lists', word(await listValues(s)), word(/yes/i.test(v)))
				: yes('Group invoices, quotes and contracts too', word(await groupsInvoices(s)), word(/yes/i.test(v)));
		}
		if (c.key === 'time_zone') return validZone(v) ? yes('Time zone', now.timeZone, validZone(v)!) : no(`“${v.slice(0, 60)}” isn’t a time zone. Use a name like America/New_York.`);
	}
	return no('That isn’t something that can be changed this way.');
}

/**
 * Apply a list, for someone who may change Settings. Each change is checked again; one that can't be made is said and
 * the rest go on. Plugins are installed first, so their settings have somewhere to go.
 * @param changes The changes.
 * @returns What was done and what was refused, a sentence each.
 */
export async function applySetup(changes: SetupChange[], staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string; done: string[]; refused: string[] }> {
	if (!staffId || !can(await holderOfStaff(staffId, s), 'settings')) return { ok: false, message: 'Only someone who may change Settings can apply this.', done: [], refused: [] };
	const done: string[] = [], refused: string[] = [];
	for (const c of [...changes].slice(0, MAX_CHANGES).sort((a, b) => Number(b.kind === 'install') - Number(a.kind === 'install'))) {
		let label = '';
		try {
			const now = await setupState(s);
			const k = await checkSetup(c, s, now);
			if (!k.ok) {
				refused.push(k.message);
				continue;
			}
			if (k.same) continue;
			label = `${k.label}: `;
			// Its install was unticked, or failed: a setting saved for it would do nothing.
			if (c.kind === 'setting' && !now.plugins.find((p) => p.id === c.plugin)?.enabled) throw new Error('that plugin isn’t installed.');
			if (c.kind === 'install') await setEnabled(c.plugin, true, staffId, s);
			else if (c.kind === 'setting') {
				const r = await changeSettings(c.plugin, { [c.key]: c.value }, staffId, s);
				if (!r.ok) throw new Error(r.message);
			} else
				await immediate(async () => {
					if (c.kind === 'word') {
						await setSetting('terms', JSON.stringify(cleanTerms({ ...(await readSettings(s)).terms, [c.word]: String(c.value).trim() })), s);
						await audit('terms_saved', 'settings', null, {}, staffId, s);
					} else {
						await setSetting(c.key, c.key === 'gear_group' ? String(c.value).trim() : c.key === 'name' || c.key === 'time_zone' ? k.to : k.to.toLowerCase(), s);
						await audit('settings_saved', 'settings', null, { logo: false }, staffId, s);
					}
				}, s);
			done.push(`${k.label}: ${k.to}`);
		} catch (e) {
			refused.push(`${label}${String((e as Error).message).slice(0, 200)}`);
		}
	}
	return { ok: true, message: `${done.length} ${done.length === 1 ? 'change' : 'changes'} made.${refused.length ? ` ${refused.length} couldn’t be: ${refused.join(' ')}` : ''}`, done, refused };
}
