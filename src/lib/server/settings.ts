// The program's settings: its name, words, time zone, colors and logo, read together and saved one by one.
import { readJson } from '../json.ts';
import { sql } from 'kysely';
import { all, run, type Store } from './db.ts';
import { cleanTerms, type Terms } from '../terms.ts';
import { validZone } from '../format.ts';

/** The program's own settings, read once for a page. */
export interface ProgramSettings {
	name: string;
	accent: string; // #rrggbb
	/** The main color with its second and third colors (Settings → Colors). */
	palette: Palette;
	hasLogo: boolean;
	/** The logo may have see-through parts, so it gets white behind it in the dark theme, as on paper. */
	logoClear: boolean;
	logoAlt: string;
	/** Changes whenever the accent or the logo does, so their addresses change and a save repaints at once. */
	look: string;
	terms: Terms;
	template: string;
	setupDone: boolean;
	/** The program's time zone (IANA name). */
	timeZone: string;
}

import { DEFAULT_ACCENT, isHex, isHarmony, makePalette, type Palette } from '../palette.ts';
export { DEFAULT_ACCENT, isHex };

/** Whether a picture can have see-through parts, from the start of its data URL. A JPEG never has; a PNG or WebP says so in
 *  its first bytes, or may have when it only says it has a list of colors. */
export function seeThrough(dataUrl: string): boolean {
	const m = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]+)/.exec(dataUrl);
	if (!m) return false;
	const b = Buffer.from(m[2], 'base64');
	if (m[1] === 'png') return b[25] === 3 || b[25] === 4 || b[25] === 6;
	const kind = b.toString('latin1', 12, 16);
	return kind === 'VP8L' || (kind === 'VP8X' && (b[20] & 0x10) !== 0);
}

/**
 * Reads the program's settings, with a default for each. Pictures are left out: only whether there is a logo.
 * @returns Every setting. One never saved has its default.
 */
export async function readSettings(s?: Store): Promise<ProgramSettings> {
	const rows = await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key NOT IN ('logo', 'home_photo', 'home_draft_photo')`, s);
	const m = new Map(rows.map((r) => [r.key, r.value]));
	const logo = (await all<{ head: string }>(sql`SELECT substr(value, 1, 80) AS head FROM settings WHERE key = 'logo'`, s))[0];
	const terms = readJson<unknown>(m.get('terms'), null);
	const accent = m.get('accent') ?? '';
	const harmony = m.get('palette_harmony');
	const palette = makePalette({
		base: isHex(accent) ? accent : DEFAULT_ACCENT,
		harmony: isHarmony(harmony) ? harmony : 'calm',
		secondary: m.get('palette_secondary') || null,
		tertiary: m.get('palette_tertiary') || null,
		buttons: m.get('palette_buttons') === 'brand' ? 'brand' : 'dark',
		tint: m.get('palette_tint') === '1'
	});
	// The theme's address changes with any color choice, so a save repaints every page at once.
	const colors = [palette.base, palette.harmony, palette.secondary, palette.tertiary, palette.buttons, palette.tint ? 't' : ''].join('|');
	let hash = 0;
	for (const ch of colors) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
	return {
		palette,
		name: m.get('name') || 'CineCheck',
		accent: isHex(accent) ? accent : DEFAULT_ACCENT,
		hasLogo: !!logo,
		logoClear: !!logo && seeThrough(logo.head),
		logoAlt: m.get('logo_alt') ?? '',
		look: `${hash.toString(36)}-${(m.get('logo_v') ?? '0').replace(/[^a-z0-9]/gi, '')}`,
		terms: cleanTerms(terms),
		template: m.get('template') ?? '',
		setupDone: m.get('setup_done') === '1',
		timeZone: validZone(m.get('time_zone')) ?? validZone(process.env.TZ) ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
	};
}

/** Saves one setting. */
export async function setSetting(key: string, value: string, s?: Store) {
	await run(sql`INSERT INTO settings (key, value) VALUES (${key}, ${value}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, s);
}

/** Removes one setting, so its default counts again. */
export async function deleteSetting(key: string, s?: Store) {
	await run(sql`DELETE FROM settings WHERE key = ${key}`, s);
}

/** The logo is kept as a data URL in settings (small, one file, backed up with the database). */
export async function readLogo(s?: Store): Promise<{ mime: string; bytes: Buffer } | null> {
	const r = (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'logo'`, s))[0];
	if (!r) return null;
	const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(r.value);
	return m ? { mime: m[1], bytes: Buffer.from(m[2], 'base64') } : null;
}

/** Contrast helpers live with the palette (shared with the Settings preview). */
export { onColor as onAccent, readableOn } from '../palette.ts';
