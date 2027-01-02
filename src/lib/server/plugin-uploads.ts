// Plugins an administrator uploads (src/lib/plugin-api.md, "Write your own"). Off unless the server's owner sets
// PLUGIN_UPLOADS=on: an uploaded plugin is JavaScript that runs inside the app with all of its rights, so turning
// it on is the owner's decision, not a button in the app. Files live in one folder (PLUGIN_DIR, or `plugins` next to
// the SQLite file, or data/plugins), one `<id>.mjs` each, and nothing outside it is ever loaded as a plugin.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_CATEGORIES, type MenuEntry, type Plugin } from '../plugin-api.ts';
import { builtInPlugins, isInstalled, runPending, setUploadedPlugins } from './plugins.ts';

/** The largest plugin file. */
export const UPLOAD_MAX_BYTES = 256 * 1024;
/**
 * May administrators upload plugins here? Off unless the server's owner turned it on: a plugin can do anything the
 * program can.
 */
export const uploadsOn = () => process.env.PLUGIN_UPLOADS === 'on';

/** Where uploaded plugins are kept: beside the database, so one backup has both. */
export function pluginDir(): string {
	if (process.env.PLUGIN_DIR) return resolve(process.env.PLUGIN_DIR);
	if (!process.env.DATABASE_URL && process.env.DATABASE_PATH) return resolve(dirname(process.env.DATABASE_PATH), 'plugins');
	return resolve('data/plugins');
}

const ID = /^[a-z][a-z0-9-]{1,39}$/;
/** The table prefix a plugin's tables must use: p_<id with dashes as underscores>_. */
export const tablePrefix = (id: string) => `p_${id.replace(/-/g, '_')}_`;

/**
 * What's wrong with an uploaded plugin object, in words, or [] when it can be installed. It checks shape and
 * the rules plugins follow (prefixed tables); it is not a sandbox and says so on the page.
 * @param p What the file exports.
 * @param builtIn The ids of the plugins that come with the app.
 * @returns Twelve at most.
 */
export function uploadProblems(p: unknown, builtIn: string[]): string[] {
	const out: string[] = [];
	if (!p || typeof p !== 'object') return ['The file doesn’t export a plugin (export default { id, name, … }).'];
	const x = p as Partial<Plugin> & Record<string, unknown>;
	if (typeof x.id !== 'string' || !ID.test(x.id)) out.push('Its id must be 2 to 40 lowercase letters, digits or dashes, starting with a letter.');
	else if (x.id === 'core') out.push('“core” is kept for the fields every install has (brand, value and purchase). Choose another id.');
	else if (x.id === 'custom') out.push('“custom” is kept for the fields administrators add (Settings → Custom fields). Choose another id.');
	else if (builtIn.includes(x.id)) out.push(`“${x.id}” is the id of a plugin that comes with Open CineCheck. Choose another id.`);
	if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 60) out.push('It needs a name of up to 60 characters.');
	if (typeof x.description !== 'string' || x.description.length > 400) out.push('It needs a description of up to 400 characters.');
	if (!Array.isArray(x.migrations)) out.push('It needs a migrations list (it can be empty: migrations: []).');
	else if (typeof x.id === 'string') {
		const prefix = tablePrefix(x.id);
		for (const m of x.migrations) {
			if (!m || typeof m.name !== 'string' || typeof m.sql !== 'string') {
				out.push('Each migration needs a name and sql text.');
				continue;
			}
			if (m.postgres !== undefined && typeof m.postgres !== 'string') {
				out.push(`Migration ${m.name}: postgres must be sql text.`);
				continue;
			}
			// Comments are taken out first, so a comment can't hide a table name from the check.
			for (const raw of [m.sql, m.postgres ?? '']) {
				const text = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
				const re = /\b(?:CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW)(?:\s+IF\s+EXISTS)?|INSERT\s+INTO|(?<!\b(?:DO|ON)\s+)UPDATE|DELETE\s+FROM)\s+"?([A-Za-z_][\w]*)/gi;
				for (const hit of text.matchAll(re))
					if (!hit[1].toLowerCase().startsWith(prefix)) out.push(`Migration ${m.name} touches ${hit[1]}: a plugin's own tables start with ${prefix}.`);
			}
		}
	}
	// Shapes the host reads on every page load: a wrong one must be refused here, not break the Plugins page later.
	const isObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
	if (x.settings !== undefined) {
		if (!Array.isArray(x.settings)) out.push('settings must be a list of fields.');
		else
			for (const f of x.settings as unknown[]) {
				const g = f as Record<string, unknown>;
				if (!isObj(f)
					|| typeof g.key !== 'string'
					|| !/^[a-zA-Z][\w]{0,39}$/.test(g.key)
					|| typeof g.label !== 'string'
					|| !['text', 'number', 'boolean', 'monthday', 'date', 'secret', 'fields'].includes(String(g.type))
					|| !['string', 'number', 'boolean'].includes(typeof g.default))
					out.push('Each setting needs a key, a label, a type (text, number, boolean, monthday, date or secret) and a default.');
			}
	}
	if (x.adds !== undefined && (!Array.isArray(x.adds) || x.adds.some((a) => typeof a !== 'string'))) out.push('adds must be a list of short lines of text.');
	if (x.menu !== undefined && !Array.isArray(x.menu)) out.push('menu must be a list of links.');
	if (x.menu !== undefined && Array.isArray(x.menu) && x.menu.some((m) => !isObj(m) || typeof (m as { label?: unknown }).label !== 'string')) out.push('Each menu link needs a label.');
	for (const k of ['pages', 'files', 'hooks'] as const) if (x[k] !== undefined && !isObj(x[k])) out.push(`${k} must be an object.`);
	if (x.files !== undefined && isObj(x.files))
		for (const [k, f] of Object.entries(x.files as object)) if (!isObj(f) || typeof (f as { make?: unknown }).make !== 'function') out.push(`File “${k}” needs a make function.`);
	if (x.hooks !== undefined && isObj(x.hooks))
		for (const [k, f] of Object.entries(x.hooks as object)) if (typeof f !== 'function') out.push(`Hook “${k}” must be a function.`);
	if (x.category !== undefined && !(PLUGIN_CATEGORIES as readonly unknown[]).includes(x.category)) out.push(`category must be one of: ${PLUGIN_CATEGORIES.join(', ')}.`);
	if (x.icon !== undefined && typeof x.icon !== 'string') out.push('icon must be text.');
	if (x.version !== undefined && typeof x.version !== 'number') out.push('version must be a number (version: 1).');
	if (out.length) return [...new Set(out)].slice(0, 12);
	for (const [k, page] of Object.entries(x.pages ?? {})) {
		if (!/^[a-z0-9-]{0,40}$/.test(k)) out.push(`Page “${k}”: page names are lowercase letters, digits and dashes.`);
		if (page && typeof page !== 'object') out.push(`Page “${k}” isn’t a page.`);
	}
	for (const m of (x.menu ?? []) as MenuEntry[]) if (typeof m?.href !== 'string' || !m.href.startsWith(`/p/${x.id}`)) out.push('A menu link must point at one of its own pages (/p/<its id>…).');
	return [...new Set(out)].slice(0, 12);
}

async function importFile(file: string): Promise<unknown> {
	// A query string makes Node load the file afresh after it is replaced.
	const url = `${pathToFileURL(file).href}?v=${createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16)}`;
	const mod = (await import(/* @vite-ignore */ url)) as { default?: unknown };
	return mod.default;
}

/** An uploaded file. `sha` tells whether two servers have the same one. */
export interface UploadedInfo { id: string; file: string; sha: string; bytes: number }
let info: UploadedInfo[] = [];
/** The uploaded plugins that are loaded. */
export const uploadedInfo = () => info;

/** Load every uploaded plugin (on start, and after each upload or removal). A broken file is skipped and logged. */
export async function loadUploaded(): Promise<void> {
	const dir = pluginDir();
	const list: Plugin[] = [];
	const found: UploadedInfo[] = [];
	if (uploadsOn() && existsSync(dir)) {
		const builtIn = builtInPlugins().map((p) => p.id);
		for (const f of readdirSync(dir).filter((f) => /^[a-z][a-z0-9-]{1,39}\.mjs$/.test(f)).sort()) {
			const file = join(dir, f);
			try {
				const p = await importFile(file);
				const problems = uploadProblems(p, builtIn);
				if (problems.length || (p as Plugin).id + '.mjs' !== f) {
					console.error(`plugin file ${f} skipped: ${problems[0] ?? 'its id doesn’t match its file name'}`);
					continue;
				}
				list.push(p as Plugin);
				const bytes = readFileSync(file);
				found.push({ id: (p as Plugin).id, file: f, sha: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
			} catch (e) {
				console.error(`plugin file ${f} failed to load: ${(e as Error).name}: ${String((e as Error).message).slice(0, 300)}`);
			}
		}
	}
	info = found;
	setUploadedPlugins(list);
}

/**
 * Take an uploaded file: checked, loaded, then kept as <id>.mjs (an upload with the same id replaces it).
 * @param name The file's name. Only its ending counts.
 * @param bytes The file.
 * @returns The plugin's id and name, with `updated` when it replaced one; or every problem, and nothing has changed.
 */
export async function saveUpload(name: string, bytes: Uint8Array): Promise<{ ok: true; id: string; name: string; updated?: boolean } | { ok: false; problems: string[] }> {
	if (!uploadsOn()) return { ok: false, problems: ['Uploads are off on this server.'] };
	if (!/\.mjs$/i.test(name)) return { ok: false, problems: ['Choose a .mjs file (a JavaScript module).'] };
	if (bytes.length === 0 || bytes.length > UPLOAD_MAX_BYTES) return { ok: false, problems: [`The file must be between 1 byte and ${UPLOAD_MAX_BYTES / 1024} KB.`] };
	const dir = pluginDir();
	mkdirSync(dir, { recursive: true });
	const tmp = join(dir, `.incoming-${randomBytes(6).toString('hex')}.mjs`);
	writeFileSync(tmp, bytes);
	try {
		let p: unknown;
		try {
			p = await importFile(tmp);
		} catch (e) {
			return { ok: false, problems: [`The file couldn’t be loaded as a JavaScript module (${(e as Error).name}: ${String((e as Error).message).slice(0, 160)}).`] };
		}
		let problems: string[];
		try {
			problems = uploadProblems(p, builtInPlugins().map((x) => x.id));
		} catch (e) {
			problems = [`The plugin couldn’t be read (${(e as Error).name}: ${String((e as Error).message).slice(0, 160)}).`];
		}
		if (problems.length) return { ok: false, problems };
		const plugin = p as Plugin;
		// An installed plugin's new version: its new migrations run first. If one fails, nothing changes: the old
		// file stays and the plugin stays on.
		const installed = await isInstalled(plugin.id);
		if (installed) {
			try {
				await runPending(plugin);
			} catch (e) {
				return { ok: false, problems: [`This version’s new migration failed, so nothing was changed: the version you had is still installed. (${String((e as Error).message).slice(0, 200)}.)`] };
			}
		}
		renameSync(tmp, join(dir, `${plugin.id}.mjs`));
		await loadUploaded();
		return { ok: true, id: plugin.id, name: plugin.name, updated: installed };
	} finally {
		if (existsSync(tmp)) rmSync(tmp, { force: true });
	}
}

/** Take an uploaded plugin's file away. Its tables and records stay, as for any plugin switched off. */
export async function removeUpload(id: string): Promise<boolean> {
	if (!ID.test(id)) return false;
	const file = join(pluginDir(), `${id}.mjs`);
	if (!existsSync(file)) return false;
	rmSync(file, { force: true });
	await loadUploaded();
	return true;
}
