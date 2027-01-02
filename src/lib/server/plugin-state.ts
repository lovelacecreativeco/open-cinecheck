// Which plugins there are, which are on, their settings as saved, and their migrations. One of the parts of plugins.ts,
// which everything else imports from.
import { areaOfPlugin } from '../left-bar.ts';
import { readJson } from '../json.ts';
import { PLUGIN_AUDIENCES, PLUGIN_CATEGORIES, type PluginAudience } from '../plugin-api.ts';
import type { HookContext, Plugin, PluginDb } from '../plugin-api.ts';
import { audit, here, immediate, nowIso, type Store } from './db.ts';
import { readSettings } from './settings.ts';
import { unseal } from './secrets.ts';
import { coreFor } from './plugin-core.ts';
import { CUSTOM, customFields } from './custom-fields.ts';
import { formName } from '../record-fields.ts';

let source: () => Plugin[] = () => [];
let uploaded: Plugin[] = [];
/** A plugin's "best for" tags, only known ones, in the list's order; none means Everyone. An uploaded plugin's are
 *  checked like the rest. */
export function audiencesOf(raw: unknown): PluginAudience[] {
	const keys = Object.keys(PLUGIN_AUDIENCES) as PluginAudience[];
	const got = Array.isArray(raw) ? raw.filter((x): x is PluginAudience => keys.includes(x as PluginAudience)) : [];
	return got.length ? keys.filter((k) => got.includes(k)) : ['everyone'];
}

/**
 * Says where the built-in plugins come from. The host never imports them itself, so a test can run it with its own.
 */
export function setPluginSource(fn: () => Plugin[]) {
	source = fn;
}
/** Plugins an admin uploaded (plugin-uploads.ts keeps this list). A built-in id always wins. */
export function setUploadedPlugins(list: Plugin[]) {
	uploaded = list;
}
/** The plugins that come with the program. */
export const builtInPlugins = () => source();
/** Did an administrator upload this one? */
export const isUploaded = (id: string) => uploaded.some((p) => p.id === id) && !source().some((p) => p.id === id);
/** Every plugin there is, on or off. A built-in one wins over an uploaded one of the same name. */
export const allPlugins = () => {
	const own = source();
	return [...own, ...uploaded.filter((u) => !own.some((p) => p.id === u.id))];
};

interface StateRow { id: string; enabled: number; settings: string; migrated: string; problem: string | null }

/** Each plugin’s saved row, by its id. */
export async function states(s?: Store): Promise<Map<string, StateRow>> {
	const rows = await (await here(s)).query<StateRow>('SELECT id, enabled, settings, migrated, problem FROM plugin_state');
	return new Map(rows.map((r) => [r.id, r]));
}

/** What a plugin gets: `?` placeholders, answers awaited. Inside a custody transaction it runs inside it. */
export function pluginDb(s?: Store): PluginDb {
	return {
		all: async <T>(q: string, ...p: unknown[]) => (await here(s)).query<T>(q, p),
		get: async <T>(q: string, ...p: unknown[]) => (await (await here(s)).query<T>(q, p))[0],
		run: async (q: string, ...p: unknown[]) => (await here(s)).exec(q, p),
		dialect: async () => (await here(s)).dialect
	};
}

/** A plugin's settings, with the default for each one that isn't saved. A secret is still sealed in here. */
export function settingsOf(p: Plugin, row: StateRow | undefined): Record<string, unknown> {
	const saved = readJson<Record<string, unknown>>(row?.settings, {});
	const out: Record<string, unknown> = {};
	for (const f of p.settings ?? []) out[f.key] = f.key in saved ? saved[f.key] : f.default;
	return out;
}

/** Settings as the plugin reads them on the server: secret fields decrypted ('' when unset or unreadable). */
export function openSettings(p: Plugin, raw: Record<string, unknown>): Record<string, unknown> {
	const out = { ...raw };
	for (const f of p.settings ?? []) if (f.type === 'secret') out[f.key] = unseal(raw[f.key]) ?? '';
	return out;
}

/** The plugins that are on, with their settings opened. Every hook starts from this list. */
export async function enabledPlugins(s?: Store): Promise<Array<{ plugin: Plugin; settings: Record<string, unknown> }>> {
	const st = await states(s);
	return allPlugins()
		.filter((p) => st.get(p.id)?.enabled === 1)
		.map((p) => ({ plugin: p, settings: openSettings(p, settingsOf(p, st.get(p.id))) }));
}

/**
 * Every plugin with its state, for the settings page.
 * @returns No secret setting's value, only whether it is set.
 */
export async function pluginList(s?: Store) {
	const st = await states(s);
	// What a setting of the type `fields` is ticked from: the program's own fields that say what a thing is.
	const own = (await customFields(undefined, s)).filter((f) => f.type === 'text' || f.type === 'select' || f.type === 'yesno').map((f) => ({ on: f.entity, value: formName(CUSTOM, f.key), label: f.label }));
	const ok = allPlugins().filter((p) => {
		// One plugin with a field the host can't read never takes the Plugins page down with it.
		try {
			settingsOf(p, st.get(p.id));
			(p.adds ?? []).slice(0, 6).map((a) => String(a));
			return true;
		} catch (e) {
			console.error(`[plugins] ${p.id} skipped on the Plugins page:`, (e as Error).message);
			return false;
		}
	});
	return ok.map((p) => ({
		id: p.id,
		name: p.name,
		description: p.description,
		enabled: st.get(p.id)?.enabled === 1,
		// Its settings form: the fields it declares and their values now (defaults until saved). Pages it serves.
		fields: (p.settings ?? []).map((f) => (f.type === 'fields' ? { ...f, options: own.filter((o) => !f.on || f.on.includes(o.on)).filter((o, i, every) => every.findIndex((x) => x.value === o.value) === i).map(({ value, label }) => ({ value, label })) } : f)),
		// A secret only says whether it is set; its value never reaches a page.
		values: Object.fromEntries(Object.entries(settingsOf(p, st.get(p.id))).map(([k, v]) => [k, (p.settings ?? []).find((f) => f.key === k)?.type === 'secret' ? unseal(v) !== null : v])),
		// What it still needs before it does anything (a payment provider's key): the labels of empty required settings.
		needs: (p.settings ?? []).filter((f) => f.required && (!f.showWhen || String(settingsOf(p, st.get(p.id))[f.showWhen.field]) === f.showWhen.value)).filter((f) => {
			const v = settingsOf(p, st.get(p.id))[f.key];
			return f.type === 'secret' ? unseal(v) === null : !String(v ?? '').trim();
		}).map((f) => f.label),
		page: p.pages?.[''] ? `/admin/p/${p.id}` : null,
		category: (PLUGIN_CATEGORIES as readonly string[]).includes(p.category ?? '') ? p.category! : 'Other',
		bestFor: audiencesOf(p.bestFor),
		icon: p.icon ?? 'plug',
		area: areaOfPlugin(p),
		adds: (p.adds ?? []).slice(0, 6).map((a) => String(a).slice(0, 140)),
		// Partners it does more with: only ones that are here (an uploaded plugin may name one that isn't).
		worksWith: (Array.isArray(p.worksWith) ? p.worksWith : []).filter((w) =>
			w && typeof w.id === 'string' && w.id !== p.id && allPlugins().some((x) => x.id === w.id)).slice(0, 8).map((w) => ({ id: w.id, line: String(w.line ?? '').slice(0, 160) })),
		uploaded: isUploaded(p.id),
		// Installed once, its tables are there even while it is off.
		installedBefore: JSON.parse(st.get(p.id)?.migrated ?? '[]').length > 0,
		// Why it was switched off by itself (an update's migration failed), until it is installed again.
		problem: st.get(p.id)?.problem ?? null
	}));
}

/**
 * Switch a plugin on (running its new migrations first) or off. Its tables stay when it is off.
 * @param id The plugin.
 * @param on Install, or uninstall.
 * @returns False when there is no such plugin.
 */
export async function setEnabled(id: string, on: boolean, staffId: number | null, s?: Store): Promise<boolean> {
	const p = allPlugins().find((x) => x.id === id);
	if (!p) return false;
	await immediate(async () => {
		const row = (await states(s)).get(id);
		const done = new Set<string>(JSON.parse(row?.migrated ?? '[]'));
		const st = await here(s);
		if (on)
			for (const m of p.migrations)
				if (!done.has(m.name)) {
					await st.script(migrationFor(m, st.dialect));
					done.add(m.name);
				}
		// Uninstalling an installed plugin lets it turn off what mustn't revive on a later install.
		if (!on && row?.enabled === 1 && p.onUninstall) await p.onUninstall({ db: pluginDb(s), now: new Date() });
		// Without the API no app can ask anything: installing it again doesn't sign them back in.
		if (!on && row?.enabled === 1 && p.api) await (await import('./app-sign-in.ts')).endAllApps(s);
		// Scans it asked to wait (a signature) are let go: a plugin that is off never holds checkout. Staff scan again.
		if (!on) await st.exec(`DELETE FROM held_scans WHERE plugin = ?`, [id]);
		await st.exec(
			`INSERT INTO plugin_state (id, enabled, migrated, updated_at, problem) VALUES (?, ?, ?, ?, NULL)
			 ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, migrated = excluded.migrated, updated_at = excluded.updated_at, problem = NULL`,
			[id, on ? 1 : 0, JSON.stringify([...done]), nowIso()]
		);
		await audit(on ? 'plugin_on' : 'plugin_off', 'plugin', null, { plugin: id }, staffId, s);
	}, s);
	return true;
}

/**
 * Run the migrations an installed plugin hasn't run yet, in one transaction (all or none). Throws if one fails.
 * Returns how many ran. Used after an update, and before an uploaded file replaces the old one.
 * @param p The plugin.
 * @returns How many ran.
 */
export async function runPending(p: Plugin, s?: Store): Promise<number> {
	const row = (await states(s)).get(p.id);
	if (row?.enabled !== 1) return 0;
	const done = new Set<string>(JSON.parse(row.migrated ?? '[]'));
	const todo = p.migrations.filter((m) => !done.has(m.name));
	if (!todo.length) return 0;
	await immediate(async () => {
		const st = await here(s);
		for (const m of todo) {
			await st.script(migrationFor(m, st.dialect));
			done.add(m.name);
		}
		await st.exec(`UPDATE plugin_state SET migrated = ?, updated_at = ? WHERE id = ?`, [JSON.stringify([...done]), nowIso(), p.id]);
		await audit('plugin_updated', 'plugin', null, { plugin: p.id }, null, s);
	}, s);
	return todo.length;
}

/** Is this plugin installed (switched on) now? */
export const isInstalled = async (id: string, s?: Store) => (await states(s)).get(id)?.enabled === 1;

/** Was it ever installed here? One that was has a row, on or off. */
export const wasInstalled = async (id: string, s?: Store) => (await states(s)).has(id);

/**
 * After an update (a new version of the app, or an uploaded file replaced): run the migrations an installed plugin
 * hasn't run yet, each plugin in its own transaction. One that fails is switched off with the reason kept, which
 * its card on the Plugins page shows; the others carry on. Returns the ids switched off.
 * @returns The ids switched off.
 */
export async function catchUpMigrations(s?: Store): Promise<string[]> {
	const off: string[] = [];
	const st0 = await states(s);
	for (const p of allPlugins()) {
		const row = st0.get(p.id);
		if (row?.enabled !== 1) continue;
		const done = new Set<string>(JSON.parse(row.migrated ?? '[]'));
		if (p.migrations.every((m) => done.has(m.name))) continue;
		try {
			await runPending(p, s);
		} catch (e) {
			const why = `Its update couldn’t be applied, so it was switched off: ${String((e as Error).message).slice(0, 240).replace(/[.\s]*$/, '')}.`;
			await (await here(s)).exec(`UPDATE plugin_state SET enabled = 0, problem = ?, updated_at = ? WHERE id = ?`, [why, nowIso(), p.id]);
			await audit('plugin_off', 'plugin', null, { plugin: p.id, auto: true }, null, s);
			console.error(`[plugins] ${p.id} switched off: ${why}`);
			off.push(p.id);
		}
	}
	return off;
}

/** What a hook is given: the database, the core, the plugin's settings, the time and the program's words. */
export const hookContext = async (s: Store | undefined, settings: Record<string, unknown>, staffId: number | null): Promise<HookContext> => ctxFor(s, settings, staffId);
/** As `hookContext`, for the parts of plugins.ts. */
export const ctxFor = async (s: Store | undefined, settings: Record<string, unknown>, staffId: number | null): Promise<HookContext> => {
	const p = await readSettings(s);
	return { db: pluginDb(s), core: coreFor(staffId, s), settings, now: new Date(), staffId, zone: p.timeZone, terms: { ...p.terms }, program: p.name };
};

/** A plugin migration in the store's dialect: `postgres` text when the plugin gives one, else the shared `sql`. */
export function migrationFor(m: Plugin['migrations'][number], d: 'sqlite' | 'postgres'): string {
	return d === 'postgres' ? (m.postgres ?? m.sql) : m.sql;
}
