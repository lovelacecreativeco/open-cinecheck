// A plugin’s settings: read from a form or the API, checked, saved. One of the parts of plugins.ts.
import { readJson } from '../json.ts';
import { changedWords } from '../activity.ts';
import type { SettingField, Plugin } from '../plugin-api.ts';
import { audit, here, immediate, nowIso, type Store } from './db.ts';
import { isDay } from '../wall.ts';
import { seal, secretsProblem } from './secrets.ts';
import { allPlugins, states, settingsOf } from './plugin-state.ts';

/** Save a plugin's settings from a form: only its declared fields, each cleaned to its type. */
/** Read a settings form: every value checked, nothing written. */
function readSettingsForm(p: Plugin, form: FormData, before: Record<string, unknown>): { ok: true; values: Record<string, unknown> } | { ok: false; field: string; message: string } {
	const out: Record<string, unknown> = {};
	for (const f of p.settings ?? []) {
		const v = form.get(f.key);
		if (f.type === 'secret') {
			const typed = String(v ?? '').trim();
			if (form.get(`${f.key}__clear`) === 'yes') out[f.key] = '';
			else if (!typed) out[f.key] = before[f.key] ?? '';
			else {
				const why = secretsProblem();
				if (why) return { ok: false, field: f.key, message: `${f.label} can’t be saved yet. ${why}` };
				out[f.key] = seal(typed.slice(0, 2000));
			}
		} else if (f.type === 'boolean') out[f.key] = v === 'yes';
		else if (f.type === 'fields') {
			const names = [...new Set(form.getAll(f.key).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean))];
			if (names.length > 20 || names.some((n) => !/^f_[a-z0-9_-]{1,100}$/i.test(n))) return { ok: false, field: f.key, message: `${f.label}: choose from the list.` };
			out[f.key] = names.join(',');
		}
		else if (f.type === 'number') {
			const n = Number(v);
			if (!Number.isFinite(n) || String(v ?? '').trim() === '') return { ok: false, field: f.key, message: `${f.label}: enter a number.` };
			if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max))
				return { ok: false, field: f.key, message: `${f.label}: enter a number from ${f.min ?? '…'} to ${f.max ?? '…'}.` };
			// Whole numbers unless the field takes parts (a tax of 8.25).
			if (!f.decimals && !Number.isInteger(n)) return { ok: false, field: f.key, message: `${f.label}: enter a whole number.` };
			// More places than the field keeps is refused in words, never rounded away (a tax of 8.875 kept as 8.88).
			if (f.decimals && (String(v ?? '').trim().split(/[.,]/)[1] ?? '').replace(/0+$/, '').length > f.decimals)
				return { ok: false, field: f.key, message: `${f.label}: at most ${f.decimals} decimal${f.decimals === 1 ? '' : 's'}. Type it with fewer places after the point.` };
			out[f.key] = f.decimals ? Math.round(n * 10 ** f.decimals) / 10 ** f.decimals : n;
		} else if (f.type === 'monthday') {
			const t = String(v ?? '').trim();
			if (t && !validMonthDay(t)) return { ok: false, field: f.key, message: `${f.label}: choose a month and day, like 08-01.` };
			out[f.key] = t;
		} else if (f.type === 'date') {
			const t = String(v ?? '').trim();
			if (t && !isDay(t)) return { ok: false, field: f.key, message: `${f.label}: choose a day, like 2027-01-01.` };
			out[f.key] = t;
		} else if (f.type === 'textarea') {
			const t = String(v ?? '').replace(/\r\n?/g, '\n').trim();
			const max = f.maxLength ?? 4000;
			if (t.length > max) return { ok: false, field: f.key, message: `${f.label}: keep it under ${max} characters (it has ${t.length}).` };
			out[f.key] = t;
		} else if (f.options?.length) {
			// A choice the form didn't send at all (an older form, a script) keeps its default.
			if (v === null || v === undefined) {
				out[f.key] = String(f.default);
				continue;
			}
			const t = String(v).trim();
			const o = f.options.find((x) => x.value.toLowerCase() === t.toLowerCase());
			if (!o) return { ok: false, field: f.key, message: `${f.label}: choose one of the list.` };
			out[f.key] = o.value;
		} else {
			const t = String(v ?? '').trim();
			if (t.length > (f.maxLength ?? 500)) return { ok: false, field: f.key, message: `${f.label}: keep it under ${f.maxLength ?? 500} characters.` };
			// A value that can never work is refused here, not saved to fail quietly later.
			if (t && f.shape && !new RegExp(f.shape.pattern, 'i').test(t)) return { ok: false, field: f.key, message: `${f.label}: ${f.shape.message}` };
			out[f.key] = t;
		}
	}
	return { ok: true, values: out };
}

/** What changed in a plugin's settings, for Settings → Activity: "Points: 1 → 2. Reminders: on". A password, and anything of several lines, only that it changed. */
export function settingsChanged(fields: readonly SettingField[], was: Record<string, unknown>, now: Record<string, unknown>): string {
	const say = (f: SettingField, v: unknown) => {
		const t = f.type === 'boolean' ? (v === true ? 'on' : 'off') : (f.options?.find((o) => o.value === v)?.label ?? String(v ?? '')).trim();
		return t.length > 60 ? `${t.slice(0, 59)}…` : t || 'empty';
	};
	return changedWords(fields.filter((f) => String(was[f.key] ?? '') !== String(now[f.key] ?? '')).map((f) =>
		f.type === 'secret' || f.type === 'textarea'
			? `${f.label}: ${String(now[f.key] ?? '') ? 'changed' : 'removed'}`
			: f.type === 'boolean' ? `${f.label}: ${say(f, now[f.key])}` : `${f.label}: ${say(f, was[f.key])} → ${say(f, now[f.key])}`
	));
}

/**
 * Saves a plugin's settings form. All of it is checked first, so nothing is half saved.
 * @param id The plugin.
 * @param form Its boxes, each under its setting's key.
 * @returns What to say on the page; `field` is the setting that was refused.
 */
export async function saveSettings(id: string, form: FormData, staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string; field?: string }> {
	const p = allPlugins().find((x) => x.id === id);
	if (!p || !p.settings?.length) return { ok: false, message: 'That plugin has no settings.' };
	const was = settingsOf(p, (await states(s)).get(id)), read = readSettingsForm(p, form, was);
	if (!read.ok) return read;
	const changed = settingsChanged(p.settings, was, read.values);
	await immediate(async () => {
		await (await here(s)).exec(
			`INSERT INTO plugin_state (id, enabled, settings, migrated, updated_at) VALUES (?, 0, ?, '[]', ?) ON CONFLICT(id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at`,
			[id, JSON.stringify(read.values), nowIso()]
		);
		await audit('plugin_settings', 'plugin', null, { plugin: id, ...(changed ? { changed } : {}) }, staffId, s);
	}, s);
	return { ok: true, message: 'Saved.' };
}

/** The settings form as it stands, with some values changed. A secret is left empty, which keeps it. */
function formWith(p: Plugin, now: Record<string, unknown>, values: Record<string, unknown>): FormData {
	const form = new FormData();
	for (const f of p.settings ?? []) {
		if (f.type === 'secret') continue;
		const v = Object.hasOwn(values, f.key) ? values[f.key] : now[f.key];
		if (f.type === 'boolean') {
			if (v === true || v === 'yes') form.set(f.key, 'yes');
		} else form.set(f.key, String(v ?? ''));
	}
	return form;
}

/** Why these values can't be saved, or null when they can. Writes nothing. */
export async function settingsProblem(id: string, values: Record<string, unknown>, s?: Store): Promise<string | null> {
	const p = allPlugins().find((x) => x.id === id);
	if (!p?.settings?.length) return 'That plugin has no settings.';
	const now = settingsOf(p, (await states(s)).get(id));
	// A yes-or-no setting reads anything else as no: say so instead.
	for (const f of p.settings) if (f.type === 'boolean' && Object.hasOwn(values, f.key) && ![true, false, 'yes', 'no'].includes(values[f.key] as boolean)) return `${f.label}: true or false.`;
	const r = readSettingsForm(p, formWith(p, now, values), now);
	return r.ok ? null : r.message;
}

/** Change some of a plugin's settings and keep the rest, by the same checks as its form. */
export async function changeSettings(id: string, values: Record<string, unknown>, staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string }> {
	return await immediate(async () => {
		const p = allPlugins().find((x) => x.id === id);
		if (!p?.settings?.length) return { ok: false, message: 'That plugin has no settings.' };
		return await saveSettings(id, formWith(p, settingsOf(p, (await states(s)).get(id)), values), staffId, s);
	}, s);
}

/**
 * A starter set's chosen values for one plugin, applied only to settings still at their default and never saved
 * before, so a choice someone made is kept. Goes through saveSettings, so the same checks and audit apply.
 * Returns what it set, as "Who approves is now “The class’s instructor (with Class rosters)”".
 * @param id The plugin.
 * @param values The values, by the setting's key.
 * @returns A sentence for each one that was set.
 */
export async function presetSettings(id: string, values: Record<string, string>, staffId: number | null, s?: Store): Promise<string[]> {
	const p = allPlugins().find((x) => x.id === id);
	if (!p?.settings?.length) return [];
	const row = (await states(s)).get(id);
	const saved = readJson<Record<string, unknown>>(row?.settings, {});
	const now = settingsOf(p, row);
	const changed = p.settings.filter((f) => f.key in values && !(f.key in saved) && String(now[f.key]) !== values[f.key]);
	if (!changed.length) return [];
	const form = formWith(p, now, Object.fromEntries(changed.map((f) => [f.key, values[f.key]])));
	const r = await saveSettings(id, form, staffId, s);
	return r.ok ? changed.map((f) => `${f.label} is now “${f.options?.find((o) => o.value === values[f.key])?.label ?? values[f.key]}”`) : [];
}

/** Is this a day of the year, as `MM-DD`? February 29 counts. */
export function validMonthDay(t: string): boolean {
	const m = /^(\d{2})-(\d{2})$/.exec(t);
	if (!m) return false;
	const mo = Number(m[1]), d = Number(m[2]);
	return mo >= 1 && mo <= 12 && d >= 1 && d <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

/** A plugin's settings by its id, or nothing for one that isn't there. */
export async function settingsFor(id: string, s?: Store) {
	const p = allPlugins().find((x) => x.id === id);
	return p ? settingsOf(p, (await states(s)).get(id)) : {};
}
