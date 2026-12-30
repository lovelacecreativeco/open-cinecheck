// What the scan boxes do with a code from the command card (src/lib/scan-commands.ts), and with somebody's ID card.
import { redirect } from '@sveltejs/kit';
import { at } from '../addresses.ts';
import { can } from '../permissions.ts';
import { COMMAND_SHAPE, COMMANDS, UNDO, type ScanCommand } from '../scan-commands.ts';
import { findByCode, notBack } from './custody.ts';
import type { Store } from './db.ts';
import { enabledPlugins } from './plugins.ts';
import { recentScans } from './scan.ts';
import { findByStudentId, noteStudentIdMiss, studentIdTriesLeft } from './student-ids.ts';

type Staff = NonNullable<App.Locals['staff']>;
/** How long after a check-in its undo may still be scanned. */
export const UNDO_MINUTES = 10;

/** The command card: the program's own and what switched-on plugins add. The first to name a code has it. */
export async function scanCommands(s?: Store): Promise<ScanCommand[]> {
	const out: ScanCommand[] = [...COMMANDS];
	for (const { plugin } of await enabledPlugins(s))
		for (const c of plugin.scanCommands ?? []) if (COMMAND_SHAPE.test(c.code) && !out.some((x) => x.code === c.code)) out.push({ ...c, href: at(c.href) });
	return out;
}

/**
 * Does what a command says, when that is what was scanned. Gear that has the same code as one of its own goes first.
 * @param raw What the scanner typed.
 * @param staff Who scanned it.
 * @returns Null when it is no command, or why the undo couldn't be done.
 * @throws redirect(303) to where the command goes.
 */
export async function runCommand(raw: string, staff: Staff, now = new Date(), s?: Store): Promise<{ ok: false; verdict: string; message: string } | null> {
	const code = raw.trim().toUpperCase();
	if (!COMMAND_SHAPE.test(code)) return null;
	const c = (await scanCommands(s)).find((x) => x.code === code);
	if (!c || (await findByCode(code, s))) return null;
	if (c.code !== UNDO) redirect(303, c.href);
	const no = (message: string) => ({ ok: false as const, verdict: 'Nothing undone', message });
	if (!can(staff, 'checkin')) return no('You may not check gear in, so there is nothing of yours to undo.');
	const last = (await recentScans(staff.id, now, s))[0];
	if (!last || now.getTime() - new Date(last.at).getTime() > UNDO_MINUTES * 60_000) return no(`You checked nothing in over the last ${UNDO_MINUTES} minutes.`);
	const r = await notBack(last.id, staff.id, now, s);
	if (!r.ok) return no(r.message);
	redirect(303, `/admin/scan?undone=${last.id}`);
}

/**
 * Whose ID card was scanned, for staff who may open people. Scans that match nobody are counted like the tries on People,
 * so a scan box is no better for guessing; apart from them, so a pile of unknown labels never locks that box.
 * @param raw What the scanner typed.
 * @param staff Who scanned it.
 * @returns The person, or null: nobody's, or this account may not know.
 */
export async function whoseCard(raw: string, staff: Staff, s?: Store): Promise<{ id: number; name: string } | null> {
	const said = raw.trim();
	if (!said || !can(staff, 'borrowers') || !studentIdTriesLeft(-staff.id)) return null;
	const who = await findByStudentId(said, s);
	if (!who) noteStudentIdMiss(-staff.id);
	return who ? { id: who.id, name: who.name } : null;
}
