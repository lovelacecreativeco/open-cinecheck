// Locations (opencinecheck.com/docs/developers/core-and-plugins): one flat list of where gear lives. An item has one or none, and so has a model that
// is counted instead of labeled. Made by name where
// an item is edited (its page, Change several at once, the Items sheet), and renamed or removed on Settings → Locations.
import { sql } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';

/** The most characters in a location's name. */
export const MAX_LOCATION = 80;
/** A location, how many items are kept there, and how many counted models. */
export interface Location { id: number; name: string; items: number; counted: number }

/** Every location with how many items are there, in the order to walk them in; by name until somebody sets one. */
export async function locations(s?: Store): Promise<Location[]> {
	const rows = await all<Location>(
		sql`SELECT l.id, l.name, (SELECT count(*) FROM items i WHERE i.location_id = l.id) AS items,
		           (SELECT count(*) FROM models m WHERE m.location_id = l.id AND m.tracking = 'bulk') AS counted FROM locations l ORDER BY l.sort, lower(l.name)`,
		s
	);
	return rows.map((r) => ({ id: Number(r.id), name: r.name, items: Number(r.items), counted: Number(r.counted) }));
}

/**
 * Where kits are kept: a kit is where its pieces are.
 * @param kitIds The kits.
 * @returns The places of each kit's pieces, in the order to walk: one, unless they are apart; none when nobody set any.
 */
export async function kitPlaces(kitIds: number[], s?: Store): Promise<Record<number, string[]>> {
	const out: Record<number, string[]> = {};
	if (!kitIds.length) return out;
	const rows = await all<{ kit_id: number; name: string }>(
		sql`SELECT DISTINCT i.kit_id, l.name, l.sort FROM items i JOIN locations l ON l.id = i.location_id
		    WHERE i.kit_id IN (${sql.join(kitIds)}) AND i.status NOT IN ('retired', 'lost') ORDER BY l.sort, l.name`,
		s
	);
	for (const r of rows) (out[Number(r.kit_id)] ??= []).push(r.name);
	return out;
}

/** Where one kit's pieces are filed and how many at each place, most first: the first is where the kit is kept. */
export const kitShelves = async (kitId: number, s?: Store): Promise<Array<{ name: string; pieces: number }>> =>
	(await all<{ name: string; n: number }>(
		sql`SELECT l.name, count(*) AS n FROM items i JOIN locations l ON l.id = i.location_id
		    WHERE i.kit_id = ${kitId} AND i.status NOT IN ('retired', 'lost') GROUP BY l.id, l.name, l.sort ORDER BY count(*) DESC, l.sort, l.name`,
		s
	)).map((r) => ({ name: r.name, pieces: Number(r.n) }));

/** A location's name in words, or why it can't be one. */
export function locationProblem(name: string): string | null {
	const n = name.trim();
	if (!n) return 'Write the location’s name.';
	if (n.length > MAX_LOCATION) return `A location’s name is at most ${MAX_LOCATION} characters.`;
	return null;
}

/** The location of this name, made when it isn't here yet. Null for an empty name (no location). */
export async function locationId(name: string, staffId: number | null, s?: Store): Promise<number | null> {
	const n = name.trim();
	if (!n) return null;
	const had = await get<{ id: number }>(sql`SELECT id FROM locations WHERE lower(name) = lower(${n})`, s);
	if (had) return Number(had.id);
	// Once there is an order, a new one goes at its end.
	const top = Number((await get<{ n: number | null }>(sql`SELECT max(sort) AS n FROM locations`, s))?.n ?? 0);
	const id = Number((await run(sql`INSERT INTO locations (name, sort) VALUES (${n.slice(0, MAX_LOCATION)}, ${top ? top + 1 : 0})`, s)).lastInsertRowid);
	await audit('location_added', 'location', id, { name: n }, staffId, s);
	return id;
}

/** Adds a location, unless there is one of that name. */
export async function addLocation(name: string, staffId: number | null, s?: Store): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
	const why = locationProblem(name);
	if (why) return { ok: false, message: why };
	return immediate(async () => {
		if (await get(sql`SELECT 1 AS x FROM locations WHERE lower(name) = lower(${name.trim()})`, s)) return { ok: false as const, message: `There is a location called ${name.trim()} already.` };
		return { ok: true as const, id: (await locationId(name, staffId, s))! };
	}, s);
}

/** Renames a location. Its items keep it: they point at the location, not at its name. */
export async function renameLocation(id: number, name: string, staffId: number | null, s?: Store): Promise<{ ok: true } | { ok: false; message: string }> {
	const why = locationProblem(name);
	if (why) return { ok: false, message: why };
	return immediate(async () => {
		const had = await get<{ name: string }>(sql`SELECT name FROM locations WHERE id = ${id}`, s);
		if (!had) return { ok: false as const, message: 'That location was removed.' };
		if (await get(
			sql`SELECT 1 AS x FROM locations WHERE lower(name) = lower(${name.trim()}) AND id <> ${id}`, s
		)) return { ok: false as const, message: `There is a location called ${name.trim()} already.` };
		await run(sql`UPDATE locations SET name = ${name.trim()} WHERE id = ${id}`, s);
		await audit('location_renamed', 'location', id, { from: had.name, to: name.trim() }, staffId, s);
		return { ok: true as const };
	}, s);
}

/** Moves a location one place up or down the order to walk them in: pull lists grouped by location go by it.
 * @returns false when it is gone, or at that end already. */
export async function moveLocation(id: number, up: boolean, staffId: number | null, s?: Store): Promise<boolean> {
	return immediate(async () => {
		const at = (await locations(s)).findIndex((l) => l.id === id);
		return at >= 0 && placeLocation(id, at + (up ? 0 : 2), staffId, s);
	}, s);
}

/** Puts a location at a place in that order: 1 is the first one walked to.
 * @returns false when the location is gone, there is no such place, or it is there already. */
export async function placeLocation(id: number, place: number, staffId: number | null, s?: Store): Promise<boolean> {
	return immediate(async () => {
		const order = (await locations(s)).map((l) => l.id);
		const at = order.indexOf(id), to = place - 1;
		if (at < 0 || !Number.isInteger(to) || to < 0 || to >= order.length || to === at) return false;
		order.splice(to, 0, ...order.splice(at, 1));
		for (const [n, l] of order.entries()) await run(sql`UPDATE locations SET sort = ${n + 1} WHERE id = ${l}`, s);
		await audit('location_moved', 'location', id, { place: to + 1 }, staffId, s);
		return true;
	}, s);
}

/** Remove a location: its items and counted stock are left with none. How many of those it held, or null when it was gone. */
export async function removeLocation(id: number, staffId: number | null, s?: Store): Promise<number | null> {
	return immediate(async () => {
		const had = await get<{ name: string }>(sql`SELECT name FROM locations WHERE id = ${id}`, s);
		if (!had) return null;
		const n = (await run(sql`UPDATE items SET location_id = NULL WHERE location_id = ${id}`, s)).changes
			+ (await run(sql`UPDATE models SET location_id = NULL WHERE location_id = ${id}`, s)).changes;
		await run(sql`DELETE FROM locations WHERE id = ${id}`, s);
		await audit('location_removed', 'location', id, { name: had.name, items: n }, staffId, s);
		return n;
	}, s);
}
