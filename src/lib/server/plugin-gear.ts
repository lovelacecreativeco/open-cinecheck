// What plugins say about gear: sets, prices, worth, limits, more stock, labels, pictures. Each asks every plugin that is on
// the same question. One of the parts of plugins.ts.
import { at } from '../addresses.ts';
import { can, pluginRole } from '../permissions.ts';
import { type Waiting } from '../plugin-api.ts';
import type { StockSupply, AvailabilityEvent } from '../plugin-api.ts';
import type { FoundPicture, LabelFormatsAnswer, LabelPiece, PictureAnswer } from '../plugin-api.ts';
import { checkStock, type LabelStock } from '../label-grid.ts';
import type { BookingCost, BookingPrice, ExtraCharge, GearSet, GearSetPart, GroupField, PriceAsk } from '../plugin-api.ts';
import { all, type Store } from './db.ts';
import { sql } from 'kysely';
import { enabledPlugins, ctxFor } from './plugin-state.ts';

/**
 * Gear offered under one name on New booking, from the first switched-on plugin that offers any (Packages): each with a
 * name and at least one kind of gear. A failing plugin is logged and offers none.
 * @returns Empty when no plugin offers any.
 */
export async function gearSets(s?: Store): Promise<GearSet[]> {
	const id = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.gearSets) continue;
		try {
			const r = await plugin.hooks.gearSets(await ctxFor(s, settings, null));
			const sets = (Array.isArray(r) ? r : []).flatMap((x) => {
				const parts = (Array.isArray(x?.parts) ? x.parts : []).map((p) =>
					({ modelId: id(p?.modelId), optionId: id(p?.optionId), kitModelId: id(p?.kitModelId), name: String(p?.name ?? '').slice(0, 200), qty: id(p?.qty) ?? 0 }));
				const whole = parts.length > 0 && parts.every((p) => (p.modelId === null) !== (p.kitModelId === null) && p.qty > 0 && p.qty <= 500);
				return id(x?.id) && String(x?.name ?? '').trim() && whole ? [{ id: x.id, name: String(x.name).trim().slice(0, 120), line: String(x.line ?? '').slice(0, 300), parts }] : [];
			});
			if (sets.length) return sets;
		} catch (err) {
			console.error(`plugin ${plugin.id} gearSets failed:`, (err as Error).name);
		}
	}
	return [];
}
/**
 * Inside a booking's transaction: tell the plugin whose sets these are. A failure is thrown, so nothing is booked.
 * @throws An Error when no plugin offers sets, or what the plugin threw.
 */
export async function gearSetsBooked(e: { bookingId: number; sets: Array<{ id: number; qty: number; parts: GearSetPart[] }> }, staffId: number | null, s?: Store) {
	const p = (await enabledPlugins(s)).find((x) => x.plugin.hooks?.gearSets && x.plugin.hooks.gearSetsBooked);
	if (!p) throw new Error('No plugin offers gear sets');
	await p.plugin.hooks!.gearSetsBooked!(await ctxFor(s, p.settings, staffId), e);
}
/**
 * What a booking being made costs, from the first switched-on plugin that answers (Pricing); null with none. Words
 * only, capped; a failing plugin is logged and skipped.
 * @param e Who, when, and the gear on the page.
 * @returns A rate for each kind of gear, a total and a line about it.
 */
export async function bookingPrice(e: PriceAsk, s?: Store): Promise<BookingPrice | null> {
	const words = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.bookingPrice) continue;
		try {
			const r = await plugin.hooks.bookingPrice(await ctxFor(s, settings, null), e);
			if (!r) continue;
			const rates = Object.fromEntries(e.gear.flatMap((g) => (r.rates?.[g.key] ? [[g.key, words(r.rates[g.key], 80)]] : [])));
			return { rates, total: r.total ? words(r.total, 40) : null, text: words(r.text, 300), note: words(r.note, 300) };
		} catch (err) {
			console.error(`plugin ${plugin.id} bookingPrice failed:`, (err as Error).name);
		}
	}
	return null;
}
/**
 * Pictures of gear on the web, from the first switched-on plugin that can look (its `pictureSearch`); null with none.
 * With
 * no words it only says where it would look. Titles as plain words, addresses http or https only; a failing plugin is
 * logged and skipped.
 * @param words What to look for.
 * @returns Who answered, with the pictures or the problem.
 */
export async function findPictures(words: string, s?: Store): Promise<PictureAnswer | null> {
	const plain = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
	const web = (v: unknown) => (typeof v === 'string' && /^https?:\/\/\S+$/i.test(v) && v.length <= 2000 && URL.canParse(v) ? v : '');
	const side = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 100_000 ? (v as number) : undefined);
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.pictureSearch) continue;
		try {
			const r = await plugin.hooks.pictureSearch(await ctxFor(s, settings, null), { words });
			if (!r) continue;
			const results = (Array.isArray(r.results) ? r.results : []).flatMap((p): FoundPicture[] => {
				const page = web(p?.page), image = web(p?.image);
				return page && image ? [{ title: plain(p.title, 200) || 'No title', page, image, thumb: web(p.thumb), w: side(p.w), h: side(p.h) }] : [];
			});
			return { from: plain(r.from, 60) || plugin.name, ...(r.problem ? { problem: plain(r.problem, 400) } : { results }) };
		} catch (err) {
			console.error(`plugin ${plugin.id} pictureSearch failed:`, (err as Error).name);
			if (words) return { from: plugin.name, problem: 'The picture search failed. Try again, or search the web in a new tab and paste the picture.' };
		}
	}
	return null;
}
/** The group box on a person's form, when a switched-on plugin keeps the groups (the CRM's companies). */
export async function groupField(s?: Store): Promise<GroupField | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			const r = await plugin.hooks?.groupField?.(await ctxFor(s, settings, null));
			if (r) return { label: String(r.label).slice(0, 60), hint: String(r.hint).slice(0, 300), names: (Array.isArray(r.names) ? r.names : []).map(String).slice(0, 2000) };
		} catch (err) {
			console.error(`plugin ${plugin.id} groupField failed:`, (err as Error).name);
		}
	}
	return null;
}
/** Tell plugins staff set the group of these people. After commit; a failure is logged and undoes nothing. */
export async function afterGroup(e: { borrowerIds: number[]; group: string }, staffId: number | null, s?: Store) {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.afterGroup) continue;
		try {
			await plugin.hooks.afterGroup(await ctxFor(s, settings, staffId), e);
		} catch (err) {
			console.error(`plugin ${plugin.id} afterGroup failed:`, (err as Error).name);
		}
	}
}

/**
 * What items are worth: each one's own Value, else its model's (core fields, opencinecheck.com/docs/developers/core-and-plugins), then what
 * plugins that answer `itemValues` say for the rest. The first answer for an item wins. Always known: the core keeps
 * values.
 * @param itemIds The items asked for.
 * @returns Cents by item. One nobody knows the value of isn't there.
 */
export async function itemValues(itemIds: number[], s?: Store): Promise<{ values: Record<number, number>; known: boolean }> {
	const ids = [...new Set(itemIds.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 2000);
	const values: Record<number, number> = {};
	const known = true;
	if (ids.length) {
		const rows = await all<{ id: number; own: string | null; model: string | null }>(
			sql`SELECT i.id,
			      (SELECT v.value FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'item' AND v.entity_id = i.id AND v.made = i.created_at) AS own,
			      (SELECT v.value FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'model' AND v.entity_id = m.id AND v.made = m.created_at) AS model
			    FROM items i JOIN models m ON m.id = i.model_id WHERE i.id IN (${sql.join(ids)})`,
			s
		);
		for (const r of rows) {
			const v = r.own ?? r.model;
			if (v !== null && /^\d+$/.test(v)) values[Number(r.id)] = Number(v);
		}
	}
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.itemValues) continue;
		if (!ids.length || ids.every((id) => id in values)) continue;
		try {
			const r = await plugin.hooks.itemValues(await ctxFor(s, settings, null), { itemIds: ids });
			for (const id of ids) {
				const v = r?.[id];
				if (!(id in values) && Number.isInteger(v) && v >= 0) values[id] = v;
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} itemValues failed:`, (err as Error).name);
		}
	}
	return { values, known };
}

/**
 * What one piece of each model is worth (counted stock): its Value (a core field), then what plugins that answer
 * `modelValues` say for the rest.
 * @param itemIds The models asked for: their ids, whatever the name says.
 * @returns Cents by model.
 */
export async function modelValues(itemIds: number[], s?: Store): Promise<{ values: Record<number, number>; known: boolean }> {
	const ids = [...new Set(itemIds.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 2000);
	const values: Record<number, number> = {};
	const known = true;
	if (ids.length) {
		const rows = await all<{ id: number; v: string | null }>(
			sql`SELECT m.id, (SELECT v.value FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'model' AND v.entity_id = m.id AND v.made = m.created_at) AS v FROM models m WHERE m.id IN (${sql.join(ids)})`,
			s
		);
		for (const r of rows) if (r.v !== null && /^\d+$/.test(r.v)) values[Number(r.id)] = Number(r.v);
	}
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.modelValues) continue;
		if (!ids.length || ids.every((id) => id in values)) continue;
		try {
			const r = await plugin.hooks.modelValues(await ctxFor(s, settings, null), { modelIds: ids });
			for (const id of ids) {
				const v = r?.[id];
				if (!(id in values) && Number.isInteger(v) && v >= 0) values[id] = v;
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} modelValues failed:`, (err as Error).name);
		}
	}
	return { values, known };
}

/** The lowest limit any plugin sets, or null. Combined with Math.min over what the core says is free. */
export async function availabilityLimit(s: Store | undefined, e: AvailabilityEvent): Promise<number | null> {
	let limit: number | null = null;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		let n: number | null | undefined;
		try {
			n = await plugin.hooks?.availabilityRules?.(await ctxFor(s, settings, null), e);
		} catch (err) {
			console.error(`plugin ${plugin.id} availabilityRules failed: ${(err as Error).message}`);
			continue;
		}
		if (typeof n === 'number' && n >= 0) limit = limit === null ? n : Math.min(limit, n);
	}
	return limit;
}

/**
 * Stock lent for a time to a labeled model (`stockSupply`), from every plugin that answers it. Entries that make no
 * sense (no dates, a key used twice, a quantity out of range) are left out; a failing plugin is skipped.
 * @param modelId The model.
 * @returns Each lot with its dates and how many.
 */
export async function stockSupply(s: Store | undefined, modelId: number): Promise<StockSupply[]> {
	const out: StockSupply[] = [];
	const keys = new Set<number>();
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.stockSupply) continue;
		let r: StockSupply[] | undefined;
		try {
			r = await plugin.hooks.stockSupply(await ctxFor(s, settings, null), { modelId });
		} catch (err) {
			console.error(`plugin ${plugin.id} stockSupply failed: ${(err as Error).message}`);
			continue;
		}
		for (const e of Array.isArray(r) ? r : []) {
			const key = Number(e?.key), qty = Number(e?.qty);
			const start = new Date(String(e?.start)), end = new Date(String(e?.end));
			if (!Number.isInteger(key) || key <= 0 || keys.has(key) || !Number.isInteger(qty) || qty < 1 || qty > 999) continue;
			if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !(end > start)) continue;
			const opt = e.optionId === null || e.optionId === undefined ? null : Number(e.optionId);
			if (opt !== null && !(Number.isInteger(opt) && opt > 0)) continue;
			keys.add(key);
			const itemIds = [...new Set((Array.isArray(e.itemIds) ? e.itemIds : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
			out.push({ key, qty, optionId: opt, start: start.toISOString(), end: end.toISOString(), itemIds });
		}
	}
	return out;
}

/**
 * Label stocks from every plugin that answers `labelFormats`, each checked by `checkStock` (one that fails is left
 * out and logged), with an id of `<plugin id>:<key>`. `manage` links are the plugins' own pages.
 * @returns The stocks to choose from, and links to where they are set up.
 */
export async function labelFormats(s: Store | undefined): Promise<{ stocks: Array<{ id: string; stock: LabelStock }>; manage: Array<{ label: string; href: string }> }> {
	const stocks: Array<{ id: string; stock: LabelStock }> = [];
	const manage: Array<{ label: string; href: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.labelFormats) continue;
		let r: LabelFormatsAnswer | undefined;
		try {
			r = await plugin.hooks.labelFormats(await ctxFor(s, settings, null));
		} catch (err) {
			console.error(`plugin ${plugin.id} labelFormats failed: ${(err as Error).message}`);
			continue;
		}
		const seen = new Set<string>();
		for (const raw of Array.isArray(r?.stocks) ? r.stocks.slice(0, 100) : []) {
			const c = checkStock(raw);
			if (!c.ok) {
				console.error(`plugin ${plugin.id} label stock left out: ${Object.keys(c.errors).join(', ')}`);
				continue;
			}
			if (seen.has(c.stock.key)) continue;
			seen.add(c.stock.key);
			stocks.push({ id: `${plugin.id}:${c.stock.key}`, stock: c.stock });
		}
		const m = r?.manage;
		if (m && typeof m.label === 'string' && typeof m.href === 'string' && m.href.startsWith(`/p/${plugin.id}`)) manage.push({ label: m.label.slice(0, 80), href: at(m.href) });
	}
	return { stocks, manage };
}

/** What one plugin offers to print on labels, with its key and words made safe. */
export interface PluginLabelPiece extends LabelPiece { from: string }
/**
 * What plugins offer to print on labels (`labelPieces`): at most 20 from each, keyed `<plugin id>.<key>`.
 * @param gear The gear to answer for; null for the names only.
 * @returns A plugin that fails is left out and logged: the label prints without it.
 */
export async function labelPieces(gear: { items: number[]; kits: number[]; models: number[] } | null, s?: Store): Promise<PluginLabelPiece[]> {
	const out: PluginLabelPiece[] = [];
	const words = (v: Record<number, string> | undefined) => (v ? Object.fromEntries(Object.entries(v).map(([id, x]) => [id, String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)])) : undefined);
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.labelPieces) continue;
		try {
			const r = await plugin.hooks.labelPieces(await ctxFor(s, settings, null), gear);
			for (const p of Array.isArray(r) ? r.slice(0, 20) : []) if (/^[a-z][a-z0-9_]{0,39}$/.test(p?.key) && typeof p.label === 'string')
				out.push({ key: `${plugin.id}.${p.key}`, label: p.label.slice(0, 80), from: plugin.name, items: words(p.items), kits: words(p.kits), models: words(p.models) });
		} catch (err) {
			console.error(`plugin ${plugin.id} labelPieces failed: ${(err as Error).message}`);
		}
	}
	return out;
}

/**
 * Billable lines plugins add to a booking (services), checked: a label, a whole qty 1–9999, whole cents 0–100,000,000.
 * @param bookingId The booking.
 * @returns Each line with the plugin it is from. One that doesn't pass is left out.
 */
export async function extraCharges(bookingId: number, s?: Store): Promise<Array<ExtraCharge & { plugin: string }>> {
	const out: Array<ExtraCharge & { plugin: string }> = [];
	if (!Number.isInteger(bookingId) || bookingId <= 0) return out;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.extraCharges) continue;
		try {
			const r = await plugin.hooks.extraCharges(await ctxFor(s, settings, null), { bookingId });
			for (const c of Array.isArray(r) ? r : []) {
				const label = String(c?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
				const qty = Number(c?.qty), unit = Number(c?.unitCents);
				if (!label || !Number.isInteger(qty) || qty < 1 || qty > 9999 || !Number.isInteger(unit) || unit < 0 || unit > 100_000_000) continue;
				if (out.length < 50) out.push({ label, qty, unitCents: unit, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} extraCharges failed:`, (err as Error).name);
		}
	}
	return out;
}

/**
 * Costs plugins know of on these bookings (a subrental), checked: one of the bookings asked about, whole cents. Only what
 * everybody on staff may see and what is known: `bookingResults` (booking-results.ts) has the rest, and says what is missing.
 * @param bookingIds The bookings.
 * @returns Each cost with the plugin it is from. One that doesn't pass is left out.
 */
export async function bookingCosts(bookingIds: number[], s?: Store): Promise<Array<BookingCost & { plugin: string }>> {
	const ids = [...new Set(bookingIds.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 500);
	const out: Array<BookingCost & { plugin: string }> = [];
	if (!ids.length) return out;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.bookingCosts) continue;
		try {
			const r = await plugin.hooks.bookingCosts(await ctxFor(s, settings, null), { bookingIds: ids });
			for (const c of Array.isArray(r) ? r : []) {
				const cents = Number(c?.cents), b = Number(c?.bookingId);
				const label = String(c?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
				if (c?.missing || c?.permission) continue;
				if (!ids.includes(b) || !label || !Number.isInteger(cents) || cents < 0 || cents > 1_000_000_000) continue;
				if (out.length < 2000) out.push({ bookingId: b, label, cents, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} bookingCosts failed:`, (err as Error).name);
		}
	}
	return out;
}

/**
 * The earliest "latest return" any plugin sets for a booking, with its reason, or null.
 * @param bookingId The booking.
 * @returns Null when no plugin sets one.
 */
export async function latestReturn(s: Store | undefined, bookingId: number): Promise<{ at: Date; reason: string } | null> {
	let best: { at: Date; reason: string } | null = null;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		let r: { at: string; reason: string } | null | undefined;
		try {
			r = await plugin.hooks?.latestReturn?.(await ctxFor(s, settings, null), { bookingId });
		} catch (err) {
			console.error(`plugin ${plugin.id} latestReturn failed: ${(err as Error).message}`);
			continue;
		}
		if (!r) continue;
		const at = new Date(r.at);
		if (!Number.isNaN(at.getTime()) && (!best || at < best.at)) best = { at, reason: String(r.reason).slice(0, 300) };
	}
	return best;
}

/**
 * Everything installed plugins say is waiting for this person, largest first. A plugin that fails is left out.
 * @param staff Who is looking. A plugin they may not use says nothing.
 * @returns A count, words and a link for each.
 */
export async function waitingFor(
	staff: { id: number; role: 'admin' | 'staff'; all?: boolean; perms?: readonly string[] }, s?: Store
): Promise<Array<Omit<Waiting, 'href'> & { href: string; plugin: string }>> {
	const out: Array<Omit<Waiting, 'href'> & { href: string; plugin: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.waiting) continue;
		// What a plugin sees as the role is its own (opencinecheck.com/docs/settings/roles): administrator of it, or not; nothing for a plugin
		// this person can't open.
		const held = staff.perms ? { all: !!staff.all, perms: staff.perms } : null;
		if (held && !can(held, `${plugin.id}.use`)) continue;
		try {
			const w = await plugin.hooks.waiting({ ...(await ctxFor(s, settings, staff.id)), staffRole: held ? pluginRole(held, plugin.id) : staff.role });
			if (w && Number.isFinite(w.count) && w.count > 0 && typeof w.href === 'string' && /^\/p\//.test(w.href)) out.push({
				count: Math.floor(w.count), label: String(w.label).slice(0, 80), href: at(w.href), plugin: plugin.id
			});
		} catch (err) {
			console.error(`plugin ${plugin.id} waiting failed: ${(err as Error).message}`);
		}
	}
	return out.sort((a, b) => b.count - a.count);
}
