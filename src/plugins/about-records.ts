// Something a plugin keeps about any record (a task, a keyword): what that record is called, and staying with the right
// one. The database can't hold a link that points at whatever kind it says, and it gives a deleted record's number out
// again, so what is kept says when its record was made: another record with the same number is another record.
import type { HookContext, PluginDb } from '../lib/plugin-api.ts';

/** Which record it is about. */
export interface About { about_kind: string; about_id: number | null }
/** The program's own kinds, and the tables they are in. */
const TABLES: Record<string, string> = { borrower: 'borrowers', model: 'models', kit_model: 'kit_models', kit: 'kits', item: 'items', booking: 'bookings' };
const KIT_MODEL = { kind: 'kit_model', name: 'A kit model', href: '/kits/models/' };
/** Every kind of record with a page, kit models too: the program's own list leaves those out. */
export const pagesOf = async (ctx: Pick<HookContext, 'core'>) => { const all = (await ctx.core.recordPages?.()) ?? []; return all.some((p) => p.kind === KIT_MODEL.kind) ? all : [...all, KIT_MODEL]; };

/** When the record was made; '' for a plugin's own kind or one that isn't there. */
export async function madeOf(db: PluginDb, kind: string, id: number): Promise<string> {
	if (!Object.hasOwn(TABLES, kind)) return '';
	return (await db.get<{ created_at: string }>(`SELECT created_at FROM ${TABLES[kind]} WHERE id = ?`, id))?.created_at ?? '';
}
/** Is there such a record? A plugin's own kind is taken at its word when the plugin can't say. */
export async function recordThere(ctx: Pick<HookContext, 'db' | 'core'>, kind: string, id: number): Promise<boolean> {
	if (Object.hasOwn(TABLES, kind)) return !!(await ctx.db.get(`SELECT 1 AS x FROM ${TABLES[kind]} WHERE id = ?`, id));
	if (!((await ctx.core.recordPages?.()) ?? []).some((p) => p.kind === kind)) return false;
	const named = await ctx.core.recordNames?.(kind, [id]);
	return !named || named.has(id);
}

/**
 * Follows records that were combined into another, and lets go of ones that are gone. Asked from a plugin's `tick`.
 * @param table The plugin's table, with `about_kind`, `about_id` and `made`.
 * @param gone What happens to a row whose record is gone: `delete` it, or `loose`: it stays and is about nothing.
 * @param alone The table has one row for each record: a column that says of what, so two never become the same.
 * @returns How many rows changed.
 */
export async function followRecords(ctx: Pick<HookContext, 'db' | 'core'>, table: string, gone: 'delete' | 'loose', alone?: string): Promise<number> {
	let n = 0;
	for (const [kind, of] of Object.entries(TABLES)) {
		const lost = await ctx.db.all<{ id: number; about_id: number; made: string }>(
			`SELECT t.id, t.about_id, t.made FROM ${table} t WHERE t.about_kind = ? AND t.about_id IS NOT NULL
			 AND NOT EXISTS (SELECT 1 FROM ${of} r WHERE r.id = t.about_id AND r.created_at = t.made) LIMIT 500`, kind
		);
		for (const row of lost) {
			const to = kind === 'borrower' || kind === 'model' || kind === 'kit_model' ? await ctx.core.combinedInto?.(kind, row.about_id, row.made) : null;
			const twice = to
				&& alone
				&& (await ctx.db.get(`SELECT 1 AS x FROM ${table} a JOIN ${table} b ON b.${alone} = a.${alone} WHERE a.id = ? AND b.about_kind = ? AND b.about_id = ?`, row.id, kind, to.id));
			if (to && !twice) await ctx.db.run(`UPDATE ${table} SET about_id = ?, made = ? WHERE id = ?`, to.id, await madeOf(ctx.db, kind, to.id), row.id);
			else if (gone === 'delete' || twice) await ctx.db.run(`DELETE FROM ${table} WHERE id = ?`, row.id);
			else await ctx.db.run(`UPDATE ${table} SET about_kind = '', about_id = NULL, made = '' WHERE id = ?`, row.id);
			n++;
		}
	}
	return n;
}

/** What each record is called: its own name or number, else "Quote #4". Null for one with no page here, or that is gone. */
export async function namesOf(ctx: Pick<HookContext, 'db' | 'core' | 'terms'>, list: About[]): Promise<(t: About) => { text: string; href: string } | null> {
	const pages = new Map((await pagesOf(ctx)).map((p) => [p.kind, p])), names = new Map<string, Map<number, string> | null>();
	for (const kind of new Set(list.filter((t) => t.about_id).map((t) => t.about_kind)))
		names.set(kind, (await ctx.core.recordNames?.(kind, list.filter((t) => t.about_kind === kind && t.about_id).map((t) => t.about_id!))) ?? null);
	return (t) => {
		const p = pages.get(t.about_kind), called = names.get(t.about_kind);
		if (!p || !t.about_id || (called && !called.has(t.about_id))) return null;
		const word = t.about_kind === 'booking' ? (ctx.terms?.booking || 'Booking') : p.name.replace(/^An? /, '');
		return { text: called?.get(t.about_id) || `${word[0].toUpperCase()}${word.slice(1)} #${t.about_id}`, href: `${p.href}${t.about_id}` };
	};
}
