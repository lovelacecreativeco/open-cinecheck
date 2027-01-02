// What is due for looking after now.
import { dayYearText } from '../../lib/format.ts';
import type { PluginDb } from '../../lib/plugin-api.ts';

export const LOG = 'p_maintenance_log';
export const EVERY = 'p_maintenance_intervals';
export const KIT_LOG = 'p_maintenance_kit_log';
export const KIT_EVERY = 'p_maintenance_kit_intervals';

/** Due for service: the checkouts since the last service reached the model's number, or the days did. Pure. */
export function serviceDue(since: { checkouts: number; days: number }, every: { checkouts: number | null; days: number | null }): string | null {
	if (every.checkouts && since.checkouts >= every.checkouts) return `${since.checkouts} checkouts since its last service (every ${every.checkouts})`;
	if (every.days && since.days >= every.days) return `${since.days} days since its last service (every ${every.days})`;
	return null;
}

/** Something due: an item, or a whole kit by its kit model's interval. */
export interface Due { kind: 'item' | 'kit'; id: number; code: string; model: string; why: string }
const SINCE = 86400_000;

/**
 * Everything that is due now, with why: each item of a model with an interval, and each kit of a kit model with one.
 * Its last service is its latest log entry, else when it was added. Two questions of the database, however much gear.
 * @param of Only these items and this kit (a scan): an empty list means none of that kind.
 */
export async function dueItems(db: PluginDb, now: Date, of?: { itemIds: number[]; kitId: number | null }): Promise<Due[]> {
	const out: Due[] = [];
	const add = (kind: Due['kind'], rows: Array<{ id: number; code: string; model: string; checkouts: number | null; days: number | null; since: string; n: number }>) => {
		for (const r of rows) {
			const why = serviceDue({ checkouts: Number(r.n), days: Math.floor((now.getTime() - new Date(r.since).getTime()) / SINCE) }, r);
			if (why) out.push({ kind, id: r.id, code: r.code, model: r.model, why });
		}
	};
	const marks = (ids: number[]) => ids.map(() => '?').join(', ');
	if (!of || of.itemIds.length)
		add('item', await db.all(
			`SELECT d.*, (SELECT count(*) FROM assignments a WHERE a.item_id = d.id AND a.out_at > d.since) AS n FROM (
			   SELECT i.id, i.code, m.name AS model, e.checkouts, e.days, coalesce((SELECT max(l.at) FROM ${LOG} l WHERE l.item_id = i.id), i.created_at) AS since
			   FROM items i JOIN models m ON m.id = i.model_id JOIN ${EVERY} e ON e.model_id = m.id
			   WHERE i.status NOT IN ('retired', 'lost')${of ? ` AND i.id IN (${marks(of.itemIds)})` : ''}) d ORDER BY lower(d.model), d.code`, ...(of?.itemIds ?? [])
		));
	if (!of || of.kitId)
		add('kit', await db.all(
			`SELECT d.*, (SELECT count(DISTINCT a.out_at) FROM assignments a WHERE a.kit_id = d.id AND a.out_at > d.since) AS n FROM (
			   SELECT k.id, k.code, k.name AS model, e.checkouts, e.days, coalesce((SELECT max(l.at) FROM ${KIT_LOG} l WHERE l.kit_id = k.id), k.created_at) AS since
			   FROM kits k JOIN ${KIT_EVERY} e ON e.kit_model_id = k.kit_model_id
			   WHERE k.status NOT IN ('retired', 'lost')${of ? ' AND k.id = ?' : ''}) d ORDER BY lower(d.model), d.code`, ...(of ? [of.kitId] : [])
		));
	return out;
}

/**
 * The day each of these is serviced next, for its label: the last service, or the day it was added, and the days its model
 * is given. One that goes by checkouts alone has no day to print.
 * @param gear The ids asked about. Counted models have no service of their own.
 * @returns The days in words, by id.
 */
export async function nextServices(db: PluginDb, gear: { items: number[]; kits: number[] }): Promise<{ items: Record<number, string>; kits: Record<number, string> }> {
	const read = async (ids: number[], sql: string) => {
		const out: Record<number, string> = {};
		for (let i = 0; i < ids.length; i += 500) {
			const part = ids.slice(i, i + 500);
			for (const r of await db.all<{ id: number; days: number; since: string }>(`${sql} (${part.map(() => '?').join(', ')})`, ...part))
				out[r.id] = `Next service ${dayYearText(new Date(new Date(r.since).getTime() + Number(r.days) * SINCE).toISOString())}`;
		}
		return out;
	};
	return {
		items: await read(gear.items, `SELECT i.id, e.days, coalesce((SELECT max(l.at) FROM ${LOG} l WHERE l.item_id = i.id), i.created_at) AS since FROM items i JOIN ${EVERY} e ON e.model_id = i.model_id WHERE e.days IS NOT NULL AND i.id IN`),
		kits: await read(gear.kits, `SELECT k.id, e.days, coalesce((SELECT max(l.at) FROM ${KIT_LOG} l WHERE l.kit_id = k.id), k.created_at) AS since FROM kits k JOIN ${KIT_EVERY} e ON e.kit_model_id = k.kit_model_id WHERE e.days IS NOT NULL AND k.id IN`)
	};
}

/** One item's or kit's service: what was done last, and when the next is, in words. */
export interface ServiceOf { last: { kind: string; note: string; at: string } | null; next: string; due: boolean }
/**
 * The service of one item or one whole kit, for its own page.
 * @returns `next` is '' when its model has no interval, or it is retired or lost; null when the record isn't there.
 */
export async function serviceOf(db: PluginDb, now: Date, kind: Due['kind'], id: number): Promise<ServiceOf | null> {
	const [table, log, every, by, count] = kind === 'item' ? ['items', LOG, EVERY, 'model_id', 'a.id'] : ['kits', KIT_LOG, KIT_EVERY, 'kit_model_id', 'DISTINCT a.out_at'];
	const r = await db.get<{ status: string; created_at: string; checkouts: number | null; days: number | null }>(
		`SELECT t.status, t.created_at, e.checkouts, e.days FROM ${table} t LEFT JOIN ${every} e ON e.${by} = t.${by} WHERE t.id = ?`, id
	);
	if (!r) return null;
	const last = (await db.get<{ kind: string; note: string; at: string }>(`SELECT kind, note, at FROM ${log} WHERE ${kind}_id = ? ORDER BY at DESC, id DESC LIMIT 1`, id)) ?? null;
	if ((!r.checkouts && !r.days) || r.status === 'retired' || r.status === 'lost') return { last, next: '', due: false };
	const since = last?.at ?? r.created_at, from = new Date(since).getTime();
	const n = Number((await db.get<{ n: number }>(`SELECT count(${count}) AS n FROM assignments a WHERE a.${kind}_id = ? AND a.out_at > ?`, id, since))?.n ?? 0);
	const why = serviceDue({ checkouts: n, days: Math.floor((now.getTime() - from) / SINCE) }, r);
	if (why) return { last, next: `Due now: ${why}`, due: true };
	const left = r.checkouts ? r.checkouts - n : 0;
	return {
		last, due: false,
		next: [left ? `after ${left} more ${left === 1 ? 'checkout' : 'checkouts'}` : '', r.days ? dayYearText(new Date(from + r.days * SINCE).toISOString()) : ''].filter(Boolean).join(' or ').replace(/^a/, 'A')
	};
}
