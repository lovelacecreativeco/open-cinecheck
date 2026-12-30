// A borrower says something is wrong while they still have the gear (Customer portal → Your rentals). It opens the same
// incident staff would: the gear is with them, so nothing changes for anybody else until it is checked in, and then it
// goes out of service. Told twice about one piece, the second is a note on the first. Off until switched on.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { bodyLimitBytes, bytesWords, sniffImage } from '../../lib/images.ts';
import { mig, when } from '../kit.ts';
import { INCIDENT_KINDS, isKind, PHOTO_LIMITS, readPhotos, type IncidentKind } from './rules.ts';
import type { ReportInput } from './record.ts';

/** An incident a borrower opened, and a note they wrote, are marked: staff see who said it. */
export const toldMigration = mig('004_told', `ALTER TABLE p_incidents_incidents ADD COLUMN from_account INTEGER NOT NULL DEFAULT 0;`);

const OUT = `a.in_at IS NULL AND b.status = 'out'`;

/** What a borrower may tell about, per booking of theirs that is out: each kit and piece, and what they told already.
 *  Null while it is switched off. */
export async function mayTell(ctx: Pick<HookContext, 'db' | 'settings' | 'zone'>, borrowerId: number) {
	if (ctx.settings.borrower_reports !== true) return null;
	const rows = await ctx.db.all<{ booking_id: number; item_id: number; code: string; model: string; kit_id: number | null; kit: string | null; kit_code: string | null }>(
		`SELECT a.booking_id, i.id AS item_id, i.code, m.name AS model, a.kit_id, k.name AS kit, k.code AS kit_code FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
		 LEFT JOIN kits k ON k.id = a.kit_id WHERE b.borrower_id = ? AND ${OUT} ORDER BY k.name, k.code, m.name, i.code LIMIT 500`, borrowerId
	);
	const told = await ctx.db.all<{ booking_id: number; kind: IncidentKind; status: string; reported_at: string; code: string | null; kit_code: string | null }>(
		`SELECT t.booking_id, t.kind, t.status, t.reported_at, i.code, k.code AS kit_code FROM p_incidents_incidents t JOIN bookings b ON b.id = t.booking_id LEFT JOIN items i ON i.id = t.item_id LEFT JOIN kits k ON k.id = t.kit_id
		 WHERE t.from_account = 1 AND b.borrower_id = ? AND b.status = 'out' ORDER BY t.id`, borrowerId
	);
	const out: Record<number, { pieces: Array<{ value: string; label: string }>; told: string[] }> = {};
	for (const r of rows) {
		const b = (out[Number(r.booking_id)] ??= { pieces: [], told: [] }), kit = `k${r.kit_id}`;
		if (r.kit_id && !b.pieces.some((p) => p.value === kit)) b.pieces.push({ value: kit, label: `${r.kit} (${r.kit_code}), the whole kit` });
		b.pieces.push({ value: `i${r.item_id}`, label: `${r.kit_id ? `${r.kit}: ` : ''}${r.model} (${r.code})` });
	}
	for (const t of told) out[Number(t.booking_id)]?.told.push(`${t.code ?? t.kit_code ?? 'Your gear'}: ${INCIDENT_KINDS[t.kind].toLowerCase()}, told ${when(t.reported_at, ctx.zone)}`);
	return out;
}

const noteOf = (db: PluginDb, id: number, at: string, name: string, text: string) =>
	db.run(`INSERT INTO p_incidents_notes (incident_id, at, staff_id, staff_name, text) VALUES (?, ?, NULL, ?, ?)`, id, at, `${name}, from their account`.slice(0, 120), text);

/** What the form sent. `photo` is the picture's bytes. */
export interface Told { borrowerId?: unknown; bookingId?: unknown; piece?: unknown; kind?: unknown; words?: unknown; photo?: unknown }
type Open = (ctx: HookContext, i: ReportInput) => Promise<{ ok: true; id: number } | { ok: false; message: string }>;
type Keep = (ctx: HookContext, id: number, photos: Array<{ bytes: Uint8Array }>) => Promise<{ ok: boolean; message: string }>;

/**
 * Opens the incident, or adds a note to the one that piece has. Every id is checked against what this person has out.
 * @param ctx The plugin's own context.
 * @param a What the form sent.
 * @param open Opens an incident as staff would.
 * @param keep Keeps the picture on it.
 */
export async function tell(ctx: HookContext, a: Told, open: Open, keep: Keep): Promise<{ ok: boolean; message: string; field?: 'piece' | 'kind' | 'words' | 'photo' }> {
	const mine = await mayTell(ctx, Number(a.borrowerId) || 0);
	if (!mine) return { ok: false, message: 'Please tell us yourself: it can’t be done here right now.' };
	const bookingId = Number(a.bookingId) || 0, piece = String(a.piece ?? ''), words = String(a.words ?? '').replace(/\s+/g, ' ').trim();
	if (!mine[bookingId]) return { ok: false, message: 'That gear isn’t out with you any more.' };
	if (!mine[bookingId].pieces.some((p) => p.value === piece)) return { ok: false, field: 'piece', message: 'Choose which piece it is.' };
	if (!isKind(a.kind)) return { ok: false, field: 'kind', message: 'Choose what is wrong.' };
	if (words.length < 3) return { ok: false, field: 'words', message: 'Say in a few words what happened.' };
	if (words.length > 300) return { ok: false, field: 'words', message: 'Keep it under 300 characters.' };
	const photo = a.photo instanceof Uint8Array && a.photo.length ? [{ bytes: a.photo }] : [];
	if (photo.length) {
		const p = readPhotos(photo, 0, sniffImage);
		if (!p.ok) return { ok: false, field: 'photo', message: p.error };
	}
	const id = Number(piece.slice(1)), target = piece[0] === 'k' ? { kitId: id } : { itemId: id }, col = piece[0] === 'k' ? 'kit_id' : 'item_id';
	const name = (await ctx.db.get<{ name: string }>('SELECT name FROM borrowers WHERE id = ?', Number(a.borrowerId)))?.name ?? 'The borrower';
	const before = await ctx.db.get<{ id: number }>(`SELECT id FROM p_incidents_incidents WHERE ${col} = ? AND status IN ('open', 'investigating', 'waiting_repair') ORDER BY id LIMIT 1`, id);
	let incident = before?.id;
	if (incident) await noteOf(ctx.db, incident, ctx.now.toISOString(), name, `${INCIDENT_KINDS[a.kind]}: ${words}`);
	else {
		const r = await open(ctx, { target, kind: a.kind, summary: words, bookingId, source: 'staff', force: true });
		if (!r.ok) return { ok: false, message: 'That couldn’t be saved. Please tell us yourself.' };
		incident = r.id;
		await ctx.db.run(`UPDATE p_incidents_incidents SET from_account = 1 WHERE id = ?`, incident);
	}
	const kept = photo.length ? await keep(ctx, incident, photo) : { ok: true };
	return {
		ok: true,
		message: `Thank you, we have it.${kept.ok ? '' : ' The picture couldn’t be kept.'} ${a.kind === 'loss' ? 'We will be in touch.' : 'If it isn’t safe, stop using it. Bring it back as planned unless we tell you otherwise.'}`
	};
}

/** Whether a photo fits in one post: said beside the box. */
export const photoWords = () => `A picture helps. JPEG, PNG or WebP, up to ${bytesWords(Math.min(PHOTO_LIMITS.maxBytes, bodyLimitBytes() ?? PHOTO_LIMITS.maxBytes))}.`;
