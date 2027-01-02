// Maintenance flags: flag an item as needing service. While flagged it can't go out (beforeCheckout); a booking
// holding a flagged item says so (bookingNotices). Flagging again updates the note and the time (Pricing reads the
// time to suggest damage charges). Flags and clears are audited with the item's id only, never the note.
import type { Block, CoreApi, FieldBlock, PartOf, Plugin, PluginDb, RecordPart, StaffContext } from '../../lib/plugin-api.ts';
import type { Posted } from '../../lib/types/plugin-context.ts';
import { shownCode } from '../../lib/item-code.ts';
import { moreOf } from '../../lib/more.ts';
import { intOf, mig, when, inSiteWords } from '../kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { figures, reports } from './figures.ts';
import { LOG, EVERY, KIT_LOG, KIT_EVERY, type Due, dueItems, nextServices, serviceOf } from './due.ts';
export { serviceDue, dueItems, type Due } from './due.ts';

const FLAGS = 'p_maintenance_flags';

/** The item a scan means, by its label, another of its codes or a tag on it. */
async function itemByCode(db: PluginDb, core: CoreApi, code: string): Promise<{ id: number; code: string } | undefined> {
	const f = await core.findByCode!(code);
	return f?.kind === 'item' ? await db.get<{ id: number; code: string }>('SELECT id, code FROM items WHERE id = ?', f.id) : undefined;
}

/** Set (or with null, clear) a model's or a kit model's service interval: two of its record fields, so its page and the models
 *  spreadsheet show the same numbers. */
export async function setInterval(db: PluginDb, modelId: number, checkouts: number | null, days: number | null, on: 'model' | 'kit_model' = 'model') {
	const made = (await db.get<{ c: string }>(`SELECT created_at AS c FROM ${on === 'model' ? 'models' : 'kit_models'} WHERE id = ?`, modelId))?.c;
	if (!made) return;
	await db.run(`DELETE FROM record_fields WHERE plugin = 'maintenance' AND entity = ? AND field IN ('service_checkouts', 'service_days') AND entity_id = ?`, on, modelId);
	for (const [field, v] of [['service_checkouts', checkouts], ['service_days', days]] as const)
		if (v) await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('maintenance', ?, ?, ?, ?, ?)`, field, on, modelId, made, String(v));
}

/** Flags an item, named by its id (on its own page) or by what was scanned. */
async function flag({ db, form, staffId, core }: Posted) {
	const id = intOf(form, 'item'), code = String(form.get('code') ?? '').trim().slice(0, 200), note = String(form.get('note') ?? '').trim().slice(0, 200);
	const item = id ? await db.get<{ id: number; code: string }>('SELECT id, code FROM items WHERE id = ?', id) : await itemByCode(db, core, code);
	if (!item) return { ok: false, message: id ? 'That item isn’t here any more.' : `No item has the code ${shownCode(code) || '(nothing scanned)'}.` };
	await db.run(
		`INSERT INTO ${FLAGS} (item_id, note, flagged_at, flagged_by) VALUES (?, ?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET note = excluded.note, flagged_at = excluded.flagged_at, flagged_by = excluded.flagged_by`,
		item.id, note, new Date().toISOString(), staffId
	);
	await core.audit('item_flagged', 'item', item.id, {});
	return { ok: true, message: `Flagged ${item.code}. It can’t go out until the flag is cleared.` };
}
async function clear({ db, form, core }: Posted) {
	const id = Number(form.get('item'));
	const r = await db.run(`DELETE FROM ${FLAGS} WHERE item_id = ?`, Number.isInteger(id) ? id : 0);
	if (r.changes) await core.audit('item_flag_cleared', 'item', id, {});
	return { ok: r.changes > 0, message: r.changes ? 'Flag cleared.' : 'That flag was already cleared.' };
}

/** What was done and a note: the same two boxes wherever a service is logged. */
const DONE: FieldBlock[] = [
	{ name: 'kind', label: 'What was done', type: 'select', required: true, options: [{ value: 'service', label: 'Routine service' }, { value: 'repair', label: 'Repair' }] },
	{ name: 'note', label: 'Note', type: 'text', max: 300 }
];
/** On an item's and a kit's own page: why it can't go out, its last service and its next, and the forms for both. Only an item can be flagged. */
async function servicePart(ctx: StaffContext, e: PartOf): Promise<RecordPart | null> {
	if (e.kind !== 'item' && e.kind !== 'kit') return null;
	const s = await serviceOf(ctx.db, ctx.now, e.kind, e.id), me: FieldBlock = { name: e.kind, label: '', type: 'hidden', value: e.id };
	if (!s) return null;
	const flagged = e.kind === 'item' ? await ctx.db.get<{ note: string; flagged_at: string }>(`SELECT note, flagged_at FROM ${FLAGS} WHERE item_id = ?`, e.id) : undefined;
	const last = s.last ? `${when(s.last.at, ctx.zone)}${s.last.kind === 'repair' ? ', a repair' : ''}${s.last.note ? `: ${s.last.note}` : ''}` : 'None logged';
	return {
		title: 'Service', page: 'service', link: { label: 'Service due', href: '/p/maintenance/service' },
		blocks: [
			...(flagged ? [
				{ type: 'notice' as const, tone: 'warn' as const, title: `Flagged since ${when(flagged.flagged_at, ctx.zone)}: it can’t go out`, text: flagged.note || undefined },
				{ type: 'form' as const, action: 'clear', submit: 'Clear the flag', fields: [me] }
			] : []),
			{ type: 'facts', items: [{ label: 'Last service', value: last }, ...(s.next ? [{ label: 'Next service', value: s.next, flagged: s.due }] : [])] },
			{ type: 'fold', title: 'Log a service or repair', open: s.due, blocks: [{ type: 'form', action: 'log', submit: 'Log it', fields: [me, ...DONE] }] },
			...(e.kind === 'item' && !flagged
				? [{ type: 'fold' as const, title: 'Flag it', note: 'It can’t go out until the flag is cleared.', blocks: [{ type: 'form' as const, action: 'flag', submit: 'Flag it', fields: [me, { name: 'note', label: 'What’s wrong', type: 'text' as const, max: 200 }] }] }]
				: [])
		]
	};
}

export const maintenance: Plugin = withPageApi({
	id: 'maintenance',
	name: 'Maintenance flags',
	description: 'Flag an item that needs service. A flagged item can’t go out until someone clears the flag.',
	version: 1,
	category: 'Gear care',
	bestFor: ['everyone'],
	worksWith: [{ id: 'incidents', line: 'a finished repair is written in the service log' }],
	icon: 'alert',
	adds: [
		'Flag an item on its own page or by scanning it, and say what’s wrong', 'A flagged item can’t go out until its flag is cleared',
		'How often a model or kit model is serviced (every N checkouts or days), and a list of what’s due', 'The last service and the next on each item’s and kit’s page',
		'What’s due on Home, and a note when it is scanned out or in'
	],
	events: [
		{ type: 'interval_set', label: 'How often gear is serviced is set (Maintenance flags plugin)', actions: ['service_interval_set'] },
		{ type: 'flagged', label: 'An item is flagged for a look (Maintenance flags plugin)', actions: ['item_flagged'], about: 'item' },
		{ type: 'flag_cleared', label: 'An item’s flag is cleared (Maintenance flags plugin)', actions: ['item_flag_cleared'], about: 'item' },
		{ type: 'serviced', label: 'An item or kit is serviced (Maintenance flags plugin)', actions: ['item_serviced', 'kit_serviced'] }
	],
	migrations: [
		{
			name: '001_flags',
			sql: `CREATE TABLE ${FLAGS} (
				item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
				note TEXT NOT NULL DEFAULT '',
				flagged_at TEXT NOT NULL,
				flagged_by INTEGER
			);`
		},
		{
			name: '002_service',
			sql: `CREATE TABLE ${LOG} (
				id INTEGER PRIMARY KEY,
				item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
				kind TEXT NOT NULL CHECK (kind IN ('service', 'repair')),
				note TEXT NOT NULL DEFAULT '',
				at TEXT NOT NULL,
				by_staff INTEGER
			);
			CREATE INDEX ${LOG}_item ON ${LOG}(item_id, at);
			CREATE TABLE ${EVERY} (
				model_id INTEGER PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
				checkouts INTEGER CHECK (checkouts IS NULL OR checkouts > 0),
				days INTEGER CHECK (days IS NULL OR days > 0)
			);`,
			postgres: `CREATE TABLE ${LOG} (
				id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
				item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
				kind TEXT NOT NULL CHECK (kind IN ('service', 'repair')),
				note TEXT NOT NULL DEFAULT '',
				at TEXT NOT NULL,
				by_staff INTEGER
			);
			CREATE INDEX ${LOG}_item ON ${LOG}(item_id, at);
			CREATE TABLE ${EVERY} (
				model_id INTEGER PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
				checkouts INTEGER CHECK (checkouts IS NULL OR checkouts > 0),
				days INTEGER CHECK (days IS NULL OR days > 0)
			);`
		},
		// Service intervals live on the models now (the core's record fields): on each model's page, in the models list's
		// bulk edit and as two columns of the models spreadsheet. The old table becomes a view of them.
		mig(
			'003_intervals_on_models',
			`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
			   SELECT 'maintenance', 'service_checkouts', 'model', e.model_id, m.created_at, CAST(e.checkouts AS TEXT) FROM ${EVERY} e JOIN models m ON m.id = e.model_id WHERE e.checkouts IS NOT NULL;
			 INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
			   SELECT 'maintenance', 'service_days', 'model', e.model_id, m.created_at, CAST(e.days AS TEXT) FROM ${EVERY} e JOIN models m ON m.id = e.model_id WHERE e.days IS NOT NULL;
			 DROP TABLE ${EVERY};
			 CREATE VIEW ${EVERY} AS
			   SELECT f.entity_id AS model_id,
			     max(CASE WHEN f.field = 'service_checkouts' THEN CAST(f.value AS INTEGER) END) AS checkouts,
			     max(CASE WHEN f.field = 'service_days' THEN CAST(f.value AS INTEGER) END) AS days
			   FROM record_fields f JOIN models m ON m.id = f.entity_id AND m.created_at = f.made
			   WHERE f.plugin = 'maintenance' AND f.entity = 'model' AND f.field IN ('service_checkouts', 'service_days') GROUP BY f.entity_id;`
		),
		// A kit is serviced as one thing too: its kit model's interval, and its own log.
		mig(
			'004_kits',
			`CREATE TABLE ${KIT_LOG} (
				id INTEGER PRIMARY KEY,
				kit_id INTEGER NOT NULL REFERENCES kits(id) ON DELETE CASCADE,
				kind TEXT NOT NULL CHECK (kind IN ('service', 'repair')),
				note TEXT NOT NULL DEFAULT '',
				at TEXT NOT NULL,
				by_staff INTEGER
			);
			CREATE INDEX ${KIT_LOG}_kit ON ${KIT_LOG}(kit_id, at);
			CREATE VIEW ${KIT_EVERY} AS
			   SELECT f.entity_id AS kit_model_id,
			     max(CASE WHEN f.field = 'service_checkouts' THEN CAST(f.value AS INTEGER) END) AS checkouts,
			     max(CASE WHEN f.field = 'service_days' THEN CAST(f.value AS INTEGER) END) AS days
			   FROM record_fields f JOIN kit_models k ON k.id = f.entity_id AND k.created_at = f.made
			   WHERE f.plugin = 'maintenance' AND f.entity = 'kit_model' AND f.field IN ('service_checkouts', 'service_days') GROUP BY f.entity_id;`
		)
	],
	fields: [
		{
			key: 'service_checkouts', on: ['model', 'kit_model'], label: 'Service every (checkouts)', type: 'number', min: 1, max: 1000,
			hint: 'Each one comes due after this many checkouts since its last service. Leave empty for none.'
		},
		{
			key: 'service_days', on: ['model', 'kit_model'], label: 'Service every (days)', type: 'number', min: 1, max: 3650,
			hint: 'Or after this many days since its last service, whichever comes first.'
		}
	],
	// For Incidents and repairs: a repair ticket closed on an item logs a repair here, so its service count starts again.
	provides: {
		/** Semesters' list at the end of a term: the gear is in, so it is a good time. */
		async endOfTerm(ctx) {
			return [{ count: (await dueItems(ctx.db, ctx.now)).length, label: 'Gear due for service', href: '/p/maintenance/service' }];
		},
		async logRepair(ctx, args) {
			const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
			const item = Number.isInteger(a.itemId) && (a.itemId as number) > 0 ? (a.itemId as number) : 0;
			if (!(await ctx.db.get(`SELECT 1 AS x FROM items WHERE id = ?`, item))) return { ok: false };
			await ctx.db.run(
				`INSERT INTO ${LOG} (item_id, kind, note, at, by_staff) VALUES (?, 'repair', ?, ?, ?)`, item,
				String(a.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), ctx.now.toISOString(), ctx.staffId
			);
			await ctx.core.audit('item_serviced', 'item', item, { kind: 'repair' });
			return { ok: true };
		}
	},
	menu: [{ label: 'Maintenance', href: '/p/maintenance', group: 'care', icon: 'safety', sub: [{ label: 'Service due', href: '/p/maintenance/service' }] }],
	homeWidgets,
	figures, reports,
	hooks: {
		recordParts: servicePart,
		// Labels can say when a piece is serviced next, printed again after each service.
		async labelPieces(ctx, gear) {
			return [{ key: 'next_service', label: 'Next service', ...(gear ? await nextServices(ctx.db, gear) : {}) }];
		},
		async beforeCheckout(ctx, e) {
			const f = await ctx.db.get<{ note: string }>(`SELECT note FROM ${FLAGS} WHERE item_id = ?`, e.itemId);
			if (!f) return { ok: true };
			return { ok: false, reason: `${e.itemCode} is flagged for maintenance${f.note ? ` (${f.note})` : ''}. Clear the flag on its page before it goes out.`, action: { label: 'Open its page', href: `/items/${e.itemId}` } };
		},
		// Due for service: counted on Home and in the menu, and said to whoever has it in hand.
		async waiting(ctx) {
			const n = (await dueItems(ctx.db, ctx.now)).length;
			return n ? { count: n, label: 'Due for service', href: '/p/maintenance/service' } : null;
		},
		async scanNotes(ctx, e) {
			const due = await dueItems(ctx.db, ctx.now, e);
			const one = (d: Due) => `${d.kind === 'kit' ? `The kit ${d.model}` : d.model} (${d.code}): service due, ${d.why}.`;
			return due.length > 3 ? [`${due.length} pieces are due for service: ${due.slice(0, 3).map((d) => d.code).join(', ')} and ${due.length - 3} more.`] : due.map(one);
		},
		async bookingNotices(ctx, e) {
			// Flagged items out on this booking, or of a model it books with every free one flagged.
			const out = await ctx.db.all<{ code: string; model: string }>(
				`SELECT i.code, m.name AS model FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id JOIN ${FLAGS} f ON f.item_id = i.id WHERE a.booking_id = ? AND a.in_at IS NULL ORDER BY i.code`,
				e.bookingId
			);
			if (!out.length) return [];
			return [{
				tone: 'warn',
				title: out.length === 1 ? 'Something out on this booking is flagged for maintenance' : `${out.length} things out on this booking are flagged for maintenance`,
				text: out.map((o) => `${o.model} (${o.code})`).join(', '), action: { label: 'Open Maintenance', href: '/p/maintenance' }
			}];
		}
	},
	pages: inSiteWords({
		'': {
			async load({ db, url, rowsAtATime }) {
				const more = moreOf(url, Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${FLAGS}`))!.n), 'more', undefined, rowsAtATime);
				return {
					more,
					flags: await db.all<{ item_id: number; code: string; model: string; note: string; flagged_at: string }>(
						`SELECT f.item_id, i.code, m.name AS model, f.note, f.flagged_at FROM ${FLAGS} f JOIN items i ON i.id = f.item_id JOIN models m ON m.id = i.model_id ORDER BY f.flagged_at DESC, f.item_id LIMIT ?`, more.shown
					)
				};
			},
			actions: { flag, clear }
		},
		service: {
			async load(ctx) {
				const due = await dueItems(ctx.db, ctx.now);
				const every = await ctx.db.all<{ model_id: number; name: string; checkouts: number | null; days: number | null }>(
					`SELECT e.model_id, m.name, e.checkouts, e.days FROM ${EVERY} e JOIN models m ON m.id = e.model_id ORDER BY lower(m.name)`
				);
				const kitEvery = await ctx.db.all<{ kit_model_id: number; name: string; checkouts: number | null; days: number | null }>(
					`SELECT e.kit_model_id, k.name, e.checkouts, e.days FROM ${KIT_EVERY} e JOIN kit_models k ON k.id = e.kit_model_id ORDER BY lower(k.name)`
				);
				const log = await ctx.db.all<{ code: string; model: string; kind: string; note: string; at: string }>(
					`SELECT i.code, m.name AS model, l.kind, l.note, l.at FROM ${LOG} l JOIN items i ON i.id = l.item_id JOIN models m ON m.id = i.model_id UNION ALL SELECT k.code, k.name AS model, l.kind, l.note, l.at FROM ${KIT_LOG} l JOIN kits k ON k.id = l.kit_id ORDER BY at DESC LIMIT 50`
				);
				const blocks: Block[] = [
					{
						type: 'table', caption: 'Due for service', columns: ['Item', 'Why'],
						empty: every.length || kitEvery.length ? 'Nothing is due.' : 'No model has a service interval yet. Set one on a model’s or kit model’s page.',
						rows: due.map((d) =>
							({ cells: [{ text: `${d.model} (${d.code})`, href: `/${d.kind}s/${d.id}` }, d.why], actions: [{ label: 'Serviced', action: 'log', values: { [d.kind]: d.id, kind: 'service' } }] }))
					},
					{ type: 'form', id: 'log-form', title: 'Log a service or repair', action: 'log', submit: 'Log it', fields: [
						{ name: 'code', label: 'Scan or type its code', type: 'scan', required: true },
						...DONE
					] },
					{
						type: 'table', caption: 'Service intervals', columns: ['Model', 'Every'], empty: 'None set.',
						rows: [
							...every.map((e) => ({ ...e, href: `/models/${e.model_id}`, key: { model: e.model_id } as Record<string, number> })),
							...kitEvery.map((e) => ({ ...e, name: `${e.name} (kit)`, href: `/kits/models/${e.kit_model_id}`, key: { kit: e.kit_model_id } as Record<string, number> }))
						].map((e) =>
							({
								cells: [{ text: e.name, href: e.href }, [e.checkouts ? `${e.checkouts} checkouts` : '', e.days ? `${e.days} days` : ''].filter(Boolean).join(' or ')],
								actions: [{ label: 'Remove', action: 'unset', values: e.key }]
							}))
					},
					{
						type: 'table', caption: 'Recent service log', columns: ['Item', 'What', 'When'], empty: 'Nothing logged yet.',
						rows: log.map((l) => ({ cells: [`${l.model} (${l.code})`, `${l.kind === 'repair' ? 'Repair' : 'Service'}${l.note ? `: ${l.note}` : ''}`, when(l.at, ctx.zone)] }))
					}
				];
				return { title: 'Service due', intro: 'Items and whole kits come due by bookings or days since their last service. Logging a service starts the count again.', blocks };
			},
			actions: {
				// An item's own page presses these here too, beside its service.
				flag, clear,
				async log(ctx) {
					const byId = intOf(ctx.form, 'item'), kitId = intOf(ctx.form, 'kit');
					const found = kitId ? { kind: 'kit' as const, id: kitId } : byId ? { kind: 'item' as const, id: byId } : await ctx.core.findByCode!(String(ctx.form.get('code') ?? '').trim().slice(0, 200));
					const code = String(ctx.form.get('code') ?? '').trim().slice(0, 200);
					const what = found?.kind === 'kit' ? 'kit' : 'item';
					const item = found && found.kind !== 'model' ? await ctx.db.get<{ id: number; code: string }>(`SELECT id, code FROM ${what}s WHERE id = ?`, found.id) : undefined;
					if (!item) return { ok: false, message: `No item or kit has the code ${shownCode(code) || '(nothing scanned)'}.`, errors: { code: 'Scan again.' } };
					const kind = ctx.form.get('kind') === 'repair' ? 'repair' : 'service';
					await ctx.db.run(
						`INSERT INTO ${what === 'kit' ? KIT_LOG : LOG} (${what}_id, kind, note, at, by_staff) VALUES (?, ?, ?, ?, ?)`, item.id, kind,
						String(ctx.form.get('note') ?? '').trim().slice(0, 300), ctx.now.toISOString(), ctx.staffId
					);
					await ctx.core.audit(`${what}_serviced`, what, item.id, { kind });
					return { ok: true, message: `Logged ${kind === 'repair' ? 'a repair' : 'a service'} on ${item.code}. Its count starts again.` };
				},
				async every(ctx) {
					const pick = /^(k?)(\d{1,9})$/.exec(String(ctx.form.get('model') ?? '')), model = pick ? Number(pick[2]) : 0, on = pick?.[1] ? 'kit_model' : 'model';
					const n = intOf(ctx.form, 'checkouts'), d = intOf(ctx.form, 'days');
					if (!model) return { ok: false, message: 'Choose a model.', errors: { model: 'Choose a model.' } };
					if (!n && !d) return { ok: false, message: 'Give a number of checkouts, days, or both.', errors: { checkouts: 'Give one of these.' } };
					if ((n !== null && (n < 1 || n > 1000)) || (d !== null && (d < 1 || d > 3650))) return { ok: false, message: 'Checkouts from 1 to 1,000; days from 1 to 3,650.' };
					await setInterval(ctx.db, model, n || null, d || null, on);
					await ctx.core.audit('service_interval_set', on, model, {});
					return { ok: true, message: 'Saved.' };
				},
				async unset(ctx) {
					const kit = intOf(ctx.form, 'kit');
					const r = await ctx.db.run(
						`DELETE FROM record_fields WHERE plugin = 'maintenance' AND entity = ? AND field IN ('service_checkouts', 'service_days') AND entity_id = ?`,
						kit ? 'kit_model' : 'model', kit ?? intOf(ctx.form, 'model') ?? 0
					);
					return { ok: r.changes > 0, message: r.changes ? 'Removed.' : 'It was already removed.' };
				}
			}
		}
	})
}, pageApi);
