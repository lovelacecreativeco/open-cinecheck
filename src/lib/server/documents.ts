// What every business document shares: the letterhead (Settings → Documents). The program's name, accent and logo
// come from Settings; the lines under the name (address, phone, tax id) are the admin's own.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { readLogo, readSettings, setSetting } from './settings.ts';
import type { Letterhead } from './document-pdf.ts';

/** The most lines under the name. */
export const LETTERHEAD_MAX_LINES = 5;
/** The most characters in a line. */
export const LETTERHEAD_LINE_MAX = 120;

/** The lines under the name, as typed (one per line), cleaned: at most 5, each at most 120 characters. */
export function cleanLetterheadLines(raw: string): string[] {
	return String(raw ?? '')
		.split(/\r?\n/)
		.map((l) => l.replace(/\s+/g, ' ').trim().slice(0, LETTERHEAD_LINE_MAX))
		.filter(Boolean)
		.slice(0, LETTERHEAD_MAX_LINES);
}

/** The lines under the program's name on a document: its address, a tax number. */
export async function letterheadLines(s?: Store): Promise<string[]> {
	const r = (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'doc_letterhead'`, s))[0];
	return cleanLetterheadLines(r?.value ?? '');
}

/** Saves those lines, cut to what fits. */
export async function setLetterheadLines(raw: string, s?: Store) {
	await setSetting('doc_letterhead', cleanLetterheadLines(raw).join('\n'), s);
}

/** The whole letterhead, with the logo's file in it. */
export async function letterhead(s?: Store): Promise<Letterhead> {
	const p = await readSettings(s);
	const logo = await readLogo(s);
	return { name: p.name, accent: p.accent, lines: await letterheadLines(s), logo: logo ? { mime: logo.mime, bytes: new Uint8Array(logo.bytes) } : null };
}
