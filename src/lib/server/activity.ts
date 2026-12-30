// The Activity page's rows: the audit log said in words, a page at a time, for the kind, person or booking asked for.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { actionWords, detail, entitiesOf, KINDS, namedEntities, recordHref, scanActions, subject } from '../activity.ts';
import { allPlugins, pluginEvents } from './plugins.ts';

/** How many lines of the activity list are shown at a time. */
export const PAGE = 50;
/** What the activity list is narrowed to. */
export interface ActivityAsk {
	kind?: string; staff?: number | null; booking?: number | null; record?: { entity: string; id: number }; before?: number | null;
	people?: boolean;
	/** What whoever asks may see. An event a plugin keeps to a permission is left out without it. */
	may?: (permission: string) => boolean
}

/** The audit actions this person isn't shown: those of a plugin's event with a permission they don't have. */
export const closedActions = async (may?: (permission: string) => boolean, s?: Store): Promise<string[]> =>
	(await pluginEvents(s)).filter((e) => e.permission && !may?.(e.permission)).flatMap((e) => e.actions);

/** The names, as they are now, of the records on one page. A record since deleted has none. */
async function namesOf(want: [entity: string, id: number | null | undefined][], people: boolean, s?: Store): Promise<(entity: string, id: number | null | undefined) => string | null> {
	const found = new Map<string, string>();
	const look = async (entity: string, q: (ids: ReturnType<typeof sql.join>) => ReturnType<typeof sql<{ id: number; name: string }>>) => {
		const ids = [...new Set(want.filter(([e, id]) => e === entity && id).map(([, id]) => id!))];
		if (ids.length) for (const r of await all<{ id: number; name: string }>(q(sql.join(ids)), s)) found.set(`${entity} ${r.id}`, r.name);
	};
	await look('item', (ids) => sql`SELECT i.id, m.name || ' ' || i.code AS name FROM items i JOIN models m ON m.id = i.model_id WHERE i.id IN (${ids})`);
	await look('kit', (ids) => sql`SELECT id, name FROM kits WHERE id IN (${ids})`);
	await look('model', (ids) => sql`SELECT id, name FROM models WHERE id IN (${ids})`);
	await look('kit_model', (ids) => sql`SELECT id, name FROM kit_models WHERE id IN (${ids})`);
	if (people) {
		await look('borrower', (ids) => sql`SELECT id, name FROM borrowers WHERE id IN (${ids})`);
		await look('booking', (ids) => sql`SELECT b.id, p.name FROM bookings b JOIN borrowers p ON p.id = b.borrower_id WHERE b.id IN (${ids})`);
	}
	return (entity, id) => (id ? (found.get(`${entity} ${id}`) ?? null) : null);
}

/**
 * One page of the log, newest first. `more` is where the next page starts.
 * @param ask Which kind of thing, whose doing or which booking, where the page starts (`before`), and whether borrowers
 *   may be named.
 * @returns The rows in words.
 */
export async function activity(ask: ActivityAsk, s?: Store) {
	const kind = KINDS.find((k) => k.key === ask.kind)?.key ?? null;
	const scans = sql`a.action IN (${sql.join([...scanActions])})`;
	const where = [sql`1 = 1`], closed = await closedActions(ask.may, s);
	if (closed.length) where.push(sql`a.action NOT IN (${sql.join(closed)})`);
	if (kind === 'scans') where.push(scans);
	else if (kind === 'other') where.push(sql`NOT (${scans}) AND a.entity NOT IN (${sql.join([...namedEntities])})`);
	else if (kind === 'all') {
		// everything, sign-ins included
	} else if (kind) where.push(sql`NOT (${scans}) AND a.entity IN (${sql.join([...entitiesOf(kind)])})`);
	// A plain sign-in tells little and there are many: they stay out unless asked for, and the filter says so. A refused one stays in.
	else where.push(sql`a.action <> 'signin'`);
	if (ask.staff) where.push(sql`a.staff_id = ${ask.staff}`);
	if (ask.booking) where.push(sql`a.entity = 'booking' AND a.entity_id = ${ask.booking}`);
	if (ask.record) where.push(sql`a.entity = ${ask.record.entity} AND a.entity_id = ${ask.record.id}`);
	if (ask.before) where.push(sql`a.id < ${ask.before}`);
	const rows = await all<{ id: number; at: string; staff: string | null; about: string | null; action: string; entity: string; entity_id: number | null; data: string }>(
		sql`SELECT a.id, a.at, st.name AS staff, ab.name AS about, a.action, a.entity, a.entity_id, a.data FROM audit_log a LEFT JOIN staff st ON st.id = a.staff_id LEFT JOIN staff ab ON a.entity = 'staff' AND ab.id = a.entity_id
		    WHERE ${sql.join(where, sql` AND `)} ORDER BY a.id DESC LIMIT ${PAGE + 1}`,
		s
	);
	const page = rows.slice(0, PAGE).map((r) => ({ ...r, on: subject(r.data) }));
	const name = await namesOf(page.flatMap((r) => [[r.entity, r.entity_id], ['item', r.on.item], ['kit', r.on.kit], ['model', r.on.model]] as [string, number | null | undefined][]), !!ask.people, s);
	const plugins = new Map(allPlugins().map((p) => [p.id, p.name]));
	return {
		kind,
		rows: page.map((r) =>
			({
				id: r.id, at: r.at, who: r.staff, what: actionWords(r.action), detail: detail(r.data),
				gear: name('item', r.on.item) ?? name('kit', r.on.kit) ?? name('model', r.on.model) ?? (r.on.plugin ? (plugins.get(r.on.plugin) ?? null) : null),
				name: name(r.entity, r.entity_id), about: r.about && r.about !== r.staff ? r.about : null, entity: r.entity,
				entityId: r.entity === 'staff' ? null : r.entity_id, href: recordHref(r.entity, r.entity_id)
			})),
		more: rows.length > PAGE ? page[page.length - 1].id : null
	};
}
