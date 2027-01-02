// The plugin host (src/lib/plugin-api.md). The core's logic never imports a plugin: the app's entry (hooks.server.ts)
// hands the host the list of plugins the build includes, and the host decides which are switched on. The one other
// place that names plugins is $plugins/components, which the plugin page route imports so the browser bundle
// carries each plugin's page component (a build has to name its components somewhere).
import { job, jobFailed, jobOk, TIMER } from './jobs.ts';
import { at, sameApp } from '../addresses.ts';
import { pageAt, shortAddresses } from '../home.ts';
import { can, pluginRole } from '../permissions.ts';
import { PLUGIN_ICONS, type KioskOffer, type PluginIcon } from '../plugin-api.ts';
import type {
	EmailAttachment, EmailResult, BillToEvent, CheckinEvent, CheckoutEvent, TransferEvent, BookingEvent, BookingLook, NewBookingEvent, OutEvent,
	AboutRecord, BorrowerEvent, GearRecord, NotFree, ScanDone, ScannedEvent, ScanStop, HookContext, PaymentEvent, Plugin, PluginAction,
	PluginNotice
} from '../plugin-api.ts';
import type { AttentionList, Block, BookingCell, CoreApi, EventGives, ListAsk, PartOf, StaffContext } from '../plugin-api.ts';
import { tagOn } from './item-codes.ts';
import type { BookingStep, PersonKept, StaffHold, StaffLeaver, NotifyInput, Bell, BookingChangeEvent } from '../plugin-api.ts';
import { immediate, type Store } from './db.ts';
import { readSettings } from './settings.ts';
import { fillTerms } from '../terms.ts';
import { areaOfPlugin, type AreaKey } from '../left-bar.ts';
import { isTrying } from './try-scans.ts';
import { cleanPage } from './blocks-clean.ts';
import { tidySheets } from './sheets.ts';
import { shortNote } from './kit-contents.ts';
import { isUploaded, allPlugins, states, pluginDb, settingsOf, openSettings, enabledPlugins, ctxFor } from './plugin-state.ts';
export {
	audiencesOf, setPluginSource, setUploadedPlugins, builtInPlugins, isUploaded, allPlugins, pluginDb, settingsOf, openSettings,
	enabledPlugins, pluginList, setEnabled, runPending, isInstalled, wasInstalled, catchUpMigrations, hookContext, migrationFor
} from './plugin-state.ts';
export {
	settingsChanged, saveSettings, settingsProblem, changeSettings, presetSettings, validMonthDay, settingsFor
} from './plugin-settings.ts';
export { apiParts, runApiPart, apiRequest } from './plugin-api-parts.ts';
export {
	gearSets, gearSetsBooked, bookingPrice, findPictures, groupField, afterGroup, itemValues, modelValues, availabilityLimit, stockSupply,
	labelFormats, labelPieces, extraCharges, bookingCosts, latestReturn, waitingFor
} from './plugin-gear.ts';


/** A plugin's no, and what the person at the counter can do about it. `hold` keeps the scan until that is done. */
export interface Refused { reason: string; hold: boolean; action?: PluginAction; /** The plugin that asked to wait. */ plugin?: string }

/**
 * Inside the custody transaction: the first refusal wins. A refusal that doesn't ask to hold beats one that does,
 * so a scan is only kept waiting when everything that refused it is a wait (a signature), never a real "no".
 * @param e The booking and the piece.
 * @returns Null when no plugin minds.
 */
export async function beforeCheckout(s: Store | undefined, e: CheckoutEvent, staffId: number | null): Promise<Refused | null> {
	let wait: Refused | null = null;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		let r: Awaited<ReturnType<NonNullable<NonNullable<Plugin['hooks']>['beforeCheckout']>>> | undefined;
		try {
			r = await plugin.hooks?.beforeCheckout?.(await ctxFor(s, settings, staffId), e);
		} catch (err) {
			// A plugin that fails never takes the scan down with a 500: it refuses, in words.
			console.error(`plugin ${plugin.id} beforeCheckout failed: ${(err as Error).message}`);
			return { reason: `The ${plugin.name} plugin couldn’t check this. Ask an administrator to look at it.`, hold: false };
		}
		if (r && !r.ok) {
			if (!r.hold) return { reason: r.reason, hold: false, action: safeAction(r.action) };
			wait ??= { reason: r.reason, hold: true, action: safeAction(r.action), plugin: plugin.id };
		}
	}
	return wait;
}

/** Plugins' beforeTransfer hooks: the first refusal or hold, else null. A failing plugin refuses, in words. */
export async function beforeTransfer(s: Store | undefined, e: TransferEvent, staffId: number | null): Promise<Refused | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		let r: Awaited<ReturnType<NonNullable<NonNullable<Plugin['hooks']>['beforeTransfer']>>> | undefined;
		try {
			r = await plugin.hooks?.beforeTransfer?.(await ctxFor(s, settings, staffId), e);
		} catch (err) {
			console.error(`plugin ${plugin.id} beforeTransfer failed: ${(err as Error).message}`);
			return { reason: `The ${plugin.name} plugin couldn’t check this. Ask an administrator to look at it.`, hold: false };
		}
		if (r && !r.ok) return { reason: r.reason, hold: !!r.hold, action: safeAction(r.action), plugin: plugin.id };
	}
	return null;
}

/** A plugin's link stays inside the app: a path starting with one slash, nothing else (at() adds /admin). */
export function safeAction(a: PluginAction | undefined): PluginAction | undefined {
	if (!a || typeof a.href !== 'string' || typeof a.label !== 'string') return undefined;
	return sameApp(a.href) ? { label: a.label.slice(0, 60), href: at(a.href) } : undefined;
}

/** A notice, with the plugin it comes from: its id, icon and area (the color its icon wears). */
export type SaidByPlugin = PluginNotice & { plugin: string; icon: string; area: AreaKey };
/**
 * What each plugin wants said on a page. One that fails is noted in the log and left out: it never takes the page
 * with it.
 */
async function notices(
	may: (permission: string) => boolean, s: Store | undefined,
	pick: (p: Plugin, c: HookContext) => PluginNotice[] | undefined | Promise<PluginNotice[] | undefined>
): Promise<SaidByPlugin[]> {
	const out: SaidByPlugin[] = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const n of ((await pick(plugin, await ctxFor(s, settings, null))) ?? []).filter((x) => !x.permission || may(x.permission)))
				out.push({ plugin: plugin.id, icon: plugin.icon ?? 'plug', area: areaOfPlugin(plugin), tone: n.tone, title: String(n.title).slice(0, 200), text: n.text ? String(n.text).slice(0, 600) : undefined, action: safeAction(n.action), ...(n.fact ? {
						fact: { label: String(n.fact.label).slice(0, 40), value: String(n.fact.value).slice(0, 60), ...(n.fact.note ? { note: String(n.fact.note).slice(0, 120) } : {}) }
					} : {}), ...safePress(plugin, n) });
		} catch (err) {
			console.error(`plugin ${plugin.id} notices failed:`, (err as Error).name);
		}
	}
	return out;
}

/** A notice's button, when the page it presses is this plugin's own and has that action. */
function safePress(plugin: Plugin, n: PluginNotice): { press?: NonNullable<PluginNotice['press']> } {
	const p = n.press, page = p && plugin.pages && Object.hasOwn(plugin.pages, p.page) ? plugin.pages[p.page] : undefined;
	if (!p || !n.fact || !page?.actions || !Object.hasOwn(page.actions, p.action)) return {};
	return { press: { label: String(p.label).slice(0, 60), page: p.page, action: p.action, values: Object.fromEntries(Object.entries(p.values ?? {}).slice(0, 10).map(([k, v]) => [k, typeof v === 'number' ? v : String(v).slice(0, 200)])) } };
}
/** Without knowing who looks, nothing that asks for a right is said. */
const nobody = () => false;
/**
 * What switched-on plugins want staff to see on a booking. A failing plugin is logged and skipped.
 * @param may The rights of who looks: a notice that asks for one they lack is left out, and every such notice without this.
 */
export const bookingNotices = (e: BookingLook, s?: Store, may: (permission: string) => boolean = nobody) => notices(may, s, (p, c) => p.hooks?.bookingNotices?.(c, e));
/** Links switched-on plugins offer on a booking's page. Same-app paths only; a failing plugin is skipped. */
export async function bookingLinks(e: BookingEvent, s?: Store): Promise<Array<PluginAction & { plugin: string; beside?: 'checkout' | 'checkin'; print?: boolean }>> {
	const out: Array<PluginAction & { plugin: string; beside?: 'checkout' | 'checkin'; print?: boolean }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const l of (await plugin.hooks?.bookingLinks?.(await ctxFor(s, settings, null), e)) ?? []) {
				const a = safeAction(l);
				if (a) out.push({ ...a, plugin: plugin.id, ...(l.beside === 'checkout' || l.beside === 'checkin' ? { beside: l.beside } : {}), ...(l.print === true ? { print: true } : {}) });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} bookingLinks failed:`, (err as Error).name);
		}
	}
	return out;
}
/** Links switched-on plugins offer on an item's or a kit's page. Same-app paths only; a failing plugin is skipped. */
export async function recordLinks(e: GearRecord, s?: Store): Promise<Array<PluginAction & { plugin: string }>> {
	const out: Array<PluginAction & { plugin: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const l of (await plugin.hooks?.recordLinks?.(await ctxFor(s, settings, null), e)) ?? []) {
				const a = safeAction(l);
				if (a) out.push({ ...a, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} recordLinks failed:`, (err as Error).name);
		}
	}
	return out;
}
/**
 * Links switched-on plugins offer on any other record's page (a person, a model, an invoice).
 * @param e Which record.
 * @param may Whether this person may open that plugin: links to one they may not open are left out.
 * @returns The links, in the plugins' order; a failing plugin is skipped.
 */
export async function aboutLinks(e: AboutRecord, may: (plugin: string) => boolean, s?: Store): Promise<Array<PluginAction & { plugin: string }>> {
	const out: Array<PluginAction & { plugin: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.aboutLinks || !may(plugin.id)) continue;
		try {
			for (const l of (await plugin.hooks.aboutLinks(await ctxFor(s, settings, null), e)) ?? []) {
				const a = safeAction(l);
				if (a) out.push({ ...a, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} aboutLinks failed:`, (err as Error).name);
		}
	}
	return out;
}
/** A plugin's part of a record's page, ready to draw: whose it is, its icon and area, and which of its pages takes its forms. */
export interface PartShown { plugin: string; name: string; icon: string; area: AreaKey; title: string; page: string; link?: PluginAction; blocks: Block[] }
/**
 * What switched-on plugins know about one record, for its own page (the `recordParts` hook).
 * @param who Who looks: a plugin they may not open has no part.
 * @param e Which record.
 * @returns In the plugins' order; a failing plugin is skipped, and a block the core can't draw is left out.
 */
export async function recordParts(who: Parameters<typeof askedBy>[0], e: PartOf, s?: Store): Promise<PartShown[]> {
	const out: PartShown[] = [];
	for (const { plugin, said } of await askedBy(who, 'recordParts', (p) => p.hooks?.recordParts && ((c) => p.hooks!.recordParts!(c, e)), s)) {
		const clean = said && cleanPage(said, plugin.name, pluginRole(who.perms ? { all: !!who.all, perms: who.perms } : null, plugin.id) === 'admin');
		if (!clean?.blocks.length) continue;
		const page = typeof said!.page === 'string' && plugin.pages && Object.hasOwn(plugin.pages, said!.page) ? said!.page : '', link = safeAction(said!.link);
		out.push({
			plugin: plugin.id, name: plugin.name, icon: plugin.icon ?? 'plug', area: areaOfPlugin(plugin), title: clean.title, page, ...(link ? { link } : {}),
			blocks: clean.blocks.filter((b) => b.type !== 'later')
		});
	}
	return out;
}
/** Asks each installed plugin that has something to say, as one member of staff. One they may not open says nothing; one that fails is left out. */
async function askedBy<T>(
	who: { id: number; role: 'admin' | 'staff'; all?: boolean; perms?: readonly string[] }, name: string,
	ask: (p: Plugin) => ((c: StaffContext) => T | Promise<T>) | undefined, s?: Store
): Promise<Array<{ plugin: Plugin; said: T }>> {
	const held = who.perms ? { all: !!who.all, perms: who.perms } : null, out: Array<{ plugin: Plugin; said: T }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		const f = ask(plugin);
		if (!f || (held && !can(held, `${plugin.id}.use`))) continue;
		try {
			const c = await ctxFor(s, settings, who.id);
			out.push({ plugin, said: await f({ ...c, staffRole: held ? pluginRole(held, plugin.id) : who.role, can: (p) => (held ? can(held, p) : who.role === 'admin') }) });
		} catch (err) {
			console.error(`plugin ${plugin.id} ${name} failed:`, (err as Error).name);
		}
	}
	return out;
}
/** What installed plugins offer to do about a whole list on Home. */
export async function listLinks(who: Parameters<typeof askedBy>[0], e: AttentionList, s?: Store): Promise<Array<PluginAction & { note?: string }>> {
	const got = await askedBy(who, 'listLinks', (p) => p.hooks?.listLinks && ((c) => p.hooks!.listLinks!(c, e)), s);
	return got.flatMap(({ said }) => (said ?? []).flatMap((l) => { const a = safeAction(l); return a ? [{ ...a, ...(l.note ? { note: String(l.note).slice(0, 120) } : {}) }] : []; })).slice(0, 4);
}
/** Bookings asked about at a time. */
const COLUMNS_AT_ONCE = 100;
/** A plugin's column as a list has it: its key says whose it is (`pricing.owed`), and its cells are by booking. */
export interface AskedColumn { key: string; label: string; kind: 'text' | 'tags' | 'money'; shown: boolean; choices: string[]; from: string; cells: Record<number, Omit<BookingCell, 'bookingId'>> }
/**
 * What installed plugins put beside bookings in a list, asked as one member of staff.
 * @param who Whoever is looking: a plugin leaves out what they may not see.
 * @param e The list and its bookings, any number of them; `wanted` by the whole key (`pricing.owed`).
 * @returns Each plugin's columns. One that fails has none, and one that fails halfway says so in the rows it left out.
 */
export async function bookingColumns(who: Parameters<typeof askedBy>[0], e: ListAsk, s?: Store): Promise<AskedColumn[]> {
	const ids = [...new Set(e.bookingIds)], mine = (id: string) => e.wanted?.filter((k) => k.startsWith(`${id}.`)).map((k) => k.slice(id.length + 1)), out = new Map<string, AskedColumn>(), words = (v: unknown, most: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
	for (let n = 0; n === 0 || n < ids.length; n += COLUMNS_AT_ONCE) {
		const some = ids.slice(n, n + COLUMNS_AT_ONCE), known = new Set(some), answered = new Set<string>();
		for (const { plugin, said } of await askedBy(who, 'bookingColumns', (p) => p.hooks?.bookingColumns && (!some.length || !e.wanted || mine(p.id)!.length ? (c) => p.hooks!.bookingColumns!(c, { list: e.list, bookingIds: some, ...(e.wanted && some.length ? { wanted: mine(p.id)! } : {}) }) : undefined), s)) {
			for (const c of (Array.isArray(said) ? said : []).slice(0, 8)) {
				const key = `${plugin.id}.${c?.key}`, label = words(c?.label, 40);
				if (!/^[a-z0-9-]{1,40}$/.test(String(c?.key)) || !label) continue;
				answered.add(key);
				const col = out.get(key) ?? { key, label, kind: c.kind ?? 'text', shown: !!c.shown, choices: (c.choices ?? []).map((x) => words(x, 80)).filter(Boolean).slice(0, 500), from: plugin.name, cells: {} };
				out.set(key, col);
				for (const x of c.cells ?? []) {
					if (!known.has(Number(x?.bookingId))) continue;
					const tags = (x.tags ?? []).map((t) => words(t, 80)).filter(Boolean).slice(0, 12), text = words(x.text, 200);
					if (!tags.length && !text) continue;
					col.cells[Number(x.bookingId)] = {
						text, ...(tags.length ? { tags } : {}), ...(typeof x.sort === 'number' || typeof x.sort === 'string' ? { sort: x.sort } : {}), ...(x.note ? { note: words(x.note, 40) } : {}),
						...(sameApp(x.href) ? { href: at(x.href!) } : {}), ...(x.tone ? { tone: x.tone } : {})
					};
				}
			}
		}
		for (const [key, c] of out) if (!answered.has(key)) for (const id of some) c.cells[id] = { text: 'Couldn’t be read' };
	}
	return [...out.values()];
}
/**
 * What installed plugins have for the words typed in Find.
 * @param words As they were typed.
 * @returns A group for each plugin that found something, at most six rows of it.
 */
export async function foundIn(who: Parameters<typeof askedBy>[0], words: string, s?: Store): Promise<Array<{
	key: string; label: string; rows: Array<{ label: string; note: string; href: string; icon: string; area: AreaKey }>
}>> {
	const got = await askedBy(who, 'find', (p) => p.hooks?.find && ((c) => p.hooks!.find!(c, { words })), s);
	return got.flatMap(({ plugin, said }) => {
		const rows = (said?.rows ?? []).filter((r) => r && typeof r.href === 'string' && sameApp(r.href)).slice(0, 6);
		return rows.length
			? [{
				key: `p-${plugin.id}`, label: String(said!.label).slice(0, 60),
				rows: rows.map((r) => ({ label: String(r.label).slice(0, 120), note: String(r.note ?? '').slice(0, 160), href: at(r.href), icon: r.icon ?? 'plug', area: areaOfPlugin(plugin) }))
			}]
			: [];
	});
}
/** The pages installed plugins have in the menu, by name: where a button may stand that is about no one record. */
export async function pluginPages(s?: Store): Promise<Array<{ label: string; href: string }>> {
	const { terms } = await readSettings(s), seen = new Set<string>();
	return (await enabledPlugins(s)).flatMap(({ plugin }) => (plugin.menu ?? []).flatMap((m) => {
		const href = m.href.split(/[?#]/)[0];
		if (seen.has(href) || !href.startsWith(`/p/${plugin.id}`)) return [];
		seen.add(href);
		return [{ label: fillTerms(m.label, terms), href }];
	})).sort((a, b) => a.label.localeCompare(b.label));
}
/** What installed plugins offer under a plugin's page that shows no one record. */
export async function pageLinks(who: Parameters<typeof askedBy>[0], href: string, s?: Store): Promise<Array<PluginAction & { plugin: string }>> {
	const got = await askedBy(who, 'pageLinks', (p) => p.hooks?.pageLinks && ((c) => p.hooks!.pageLinks!(c, { href })), s);
	return got.flatMap(({ plugin, said }) => (said ?? []).flatMap((l) => { const a = safeAction(l); return a ? [{ ...a, plugin: plugin.id }] : []; })).slice(0, 12);
}
/** Every kind of record that has a page now: the core's, then installed plugins' in their order. */
export async function recordPages(s?: Store): Promise<Array<{ kind: string; name: string; href: string }>> {
	const own = [['booking', 'A booking', '/bookings/'], ['borrower', 'A person', '/borrowers/'], ['item', 'An item', '/items/'], ['kit', 'A kit', '/kits/'], ['model', 'A model', '/models/']];
	return [
		...own.map(([kind, name, href]) => ({ kind, name, href })),
		...(await enabledPlugins(s)).flatMap(({ plugin }) =>
			Object.entries(plugin.pages ?? {}).flatMap(([sub, p]) => (p.record ? [{ kind: p.record.kind, name: p.record.name, href: `/p/${plugin.id}${sub ? `/${sub}` : ''}?id=` }] : [])))
	];
}
/** The program's own kinds, and how each is called. */
const CALLED: Record<string, string> = {
	booking: "SELECT id, '' AS name FROM bookings", borrower: 'SELECT id, name FROM borrowers', model: 'SELECT id, name FROM models',
	kit_model: 'SELECT id, name FROM kit_models', kit: 'SELECT id, name FROM kits', item: "SELECT id, name FROM (SELECT i.id, m.name || ' ' || i.code AS name FROM items i JOIN models m ON m.id = i.model_id) x"
};
/**
 * What some records of one kind are called.
 * @param kind A kind of `recordPages`, or `kit_model`.
 * @param ids Their ids, at most 500 of them.
 * @returns The names by id, without the ones that aren't there (a booking has none: its number is its name, so ''); null when nobody can say for that kind.
 */
export async function recordNames(kind: string, ids: number[], s?: Store): Promise<Map<number, string> | null> {
	const some = [...new Set(ids.map(Number).filter((i) => Number.isSafeInteger(i) && i > 0))].slice(0, 500),
		names = (rows: Array<{ id: number; name: string | null }>) => new Map(rows.map((r) => [Number(r.id), String(r.name ?? '')]));
	if (Object.hasOwn(CALLED, kind)) return some.length ? names(await pluginDb(s).all(`${CALLED[kind]} WHERE id IN (${some.map(() => '?').join(', ')})`, ...some)) : new Map();
	for (const { plugin, settings } of await enabledPlugins(s))
		for (const p of Object.values(plugin.pages ?? {})) {
			if (p.record?.kind !== kind || !p.record.named) continue;
			if (!some.length) return new Map();
			try { return names(await p.record.named(await ctxFor(s, settings, null), some)); } catch (err) { console.error(`plugin ${plugin.id} named failed:`, (err as Error).name); return null; }
		}
	return null;
}
/**
 * Links switched-on plugins offer when a new booking is refused because gear isn't free. As `recordLinks`.
 * @param e Who it was for, when, and what is short.
 * @returns The links, in the plugins' order.
 */
export async function notFreeLinks(e: NotFree, s?: Store): Promise<Array<PluginAction & { plugin: string }>> {
	const out: Array<PluginAction & { plugin: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const l of (await plugin.hooks?.notFree?.(await ctxFor(s, settings, null), e)) ?? []) {
				const a = safeAction(l);
				if (a) out.push({ ...a, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} notFree failed:`, (err as Error).name);
		}
	}
	return out;
}
/**
 * Before a scan box (or a program's one scan) checks anything out or in: a plugin may stop a tag's number that only says
 * the gear is near. Null for a label, and for a tag nobody stops. A failing plugin is logged and skipped.
 * @param way Which box it was read into.
 * @param bookingId The booking's page, or null on the Scan page.
 * @param raw What was read.
 * @returns What to say, and the tag's number as it is stored.
 */
export async function scanStop(way: 'out' | 'in', bookingId: number | null, raw: string, s?: Store): Promise<(ScanStop & { code: string }) | null> {
	const on = (await enabledPlugins(s)).filter((p) => p.plugin.hooks?.beforeScan);
	const tag = on.length ? await tagOn(raw, s) : null;
	if (!tag) return null;
	for (const { plugin, settings } of on) {
		try {
			const a = await plugin.hooks!.beforeScan!(await ctxFor(s, settings, null), { way, bookingId, ...tag });
			if (!a) continue;
			const list = safeAction(a.list);
			return { verdict: String(a.verdict).slice(0, 200), message: String(a.message).slice(0, 600), code: tag.code, ...(list ? { list } : {}) };
		} catch (err) {
			console.error(`plugin ${plugin.id} beforeScan failed:`, (err as Error).name);
		}
	}
	return null;
}
/** The same, as a scan box shows it: an answer, not a refusal, with the numbers going along to the list. */
export async function stoppedScan(way: 'out' | 'in', bookingId: number | null, raw: string, s?: Store) {
	const a = await scanStop(way, bookingId, raw, s);
	return a && { ok: false as const, calm: true as const, verdict: a.verdict, message: a.message, ...(a.list ? { list: { ...a.list, code: a.code } } : {}) };
}
/** What is said with a scan that went through, at most five lines: a kit that goes out short, then what switched-on plugins
 *  say. */
export async function scanNotes(e: ScanDone, s?: Store): Promise<string[]> {
	const out: string[] = [];
	const short = e.way === 'out' && e.kitId ? await shortNote(e.kitId, s) : null;
	if (short) out.push(short);
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.scanNotes) continue;
		try {
			for (const t of (await plugin.hooks.scanNotes(await ctxFor(s, settings, null), e)) ?? []) if (typeof t === 'string' && t.trim()) out.push(t.trim().slice(0, 300));
		} catch (err) {
			console.error(`plugin ${plugin.id} scanNotes failed:`, (err as Error).name);
		}
	}
	return out.slice(0, 5);
}
/** What switched-on plugins offer to do next about something scanned that wasn't a check-in. As `recordLinks`. */
export async function scanLinks(e: ScannedEvent, s?: Store): Promise<Array<PluginAction & { plugin: string }>> {
	const out: Array<PluginAction & { plugin: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const l of (await plugin.hooks?.scanLinks?.(await ctxFor(s, settings, null), e)) ?? []) {
				const a = safeAction(l);
				if (a) out.push({ ...a, plugin: plugin.id });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} scanLinks failed:`, (err as Error).name);
		}
	}
	return out;
}
/** Where a plugin takes a report of damage to an item (the first that answers). Same-app paths only. */
export async function problemLink(e: { itemId: number; itemCode: string; bookingId: number | null }, staffId: number | null, s?: Store): Promise<PluginAction | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			const l = await plugin.hooks?.problemLink?.(await ctxFor(s, settings, staffId), e);
			const a = l && safeAction(l);
			if (a) return a;
		} catch (err) {
			console.error(`plugin ${plugin.id} problemLink failed:`, (err as Error).name);
		}
	}
	return null;
}
/** Minutes past its return time before gear counts as late: the longest any switched-on plugin allows, 0 with none. */
export async function lateGrace(s?: Store): Promise<number> {
	let most = 0;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			most = Math.max(most, Number(await plugin.hooks?.lateGrace?.(await ctxFor(s, settings, null))) || 0);
		} catch (err) {
			console.error(`plugin ${plugin.id} lateGrace failed:`, (err as Error).name);
		}
	}
	return most;
}
/** What switched-on plugins want staff to see on a borrower. */
export const borrowerNotices = (e: BorrowerEvent, s?: Store) => notices(nobody, s, (p, c) => p.hooks?.borrowerNotices?.(c, e));

/** What a person needs before they can book or pick up, from every switched-on plugin: what is missing first. A plugin
 *  that fails is left out, and the booking itself still asks it. */
export async function bookingSteps(e: BorrowerEvent, s?: Store): Promise<BookingStep[]> {
	const out: BookingStep[] = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.bookingSteps) continue;
		try {
			for (const x of await plugin.hooks.bookingSteps(await ctxFor(s, settings, null), e))
				out.push({ done: x.done === true, label: String(x.label).slice(0, 160), ...(x.text ? { text: String(x.text).slice(0, 300) } : {}), ...(x.for ? { for: String(x.for).slice(0, 80) } : {}) });
		} catch (err) {
			console.error(`plugin ${plugin.id} bookingSteps failed:`, (err as Error).name);
		}
	}
	return out.sort((a, b) => Number(a.done) - Number(b.done) || Number(!!a.for) - Number(!!b.for));
}

/** Sections switched-on plugins add to a document of `kind` (never the document's own plugin twice: it passes
 *  its own sections in the spec). Text only, capped; a failing plugin is logged and skipped. */
export async function pdfSections(e: { kind: string; ref: number | null; fill: Record<string, string>; fixedAt?: string | null }, s?: Store): Promise<Array<{ heading?: string; text: string }>> {
	const out: Array<{ heading?: string; text: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			for (const x of (await plugin.hooks?.pdfSections?.(await ctxFor(s, settings, null), e)) ?? []) {
				if (out.length >= 10) break;
				out.push({ heading: x.heading ? String(x.heading).slice(0, 120) : undefined, text: String(x.text ?? '').slice(0, 6000) });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} pdfSections failed:`, (err as Error).name);
		}
	}
	return out;
}

/**
 * Who a document is billed to (see `billTo` in plugin-api.ts): the first switched-on plugin that gives a party
 * wins; every plugin's link to change it is kept (same-app paths only). Text only, capped; a failing plugin is
 * logged and skipped, so the document is billed to the borrower as before.
 * @param e Which document, and its borrower.
 * @returns `party` is null when it goes to the borrower.
 */
export async function billTo(e: BillToEvent, s?: Store): Promise<{ party: { label: string; lines: string[] } | null; actions: PluginAction[] }> {
	let party: { label: string; lines: string[] } | null = null;
	const actions: PluginAction[] = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.billTo) continue;
		try {
			const r = await plugin.hooks.billTo(await ctxFor(s, settings, null), e);
			if (!r) continue;
			const lines = Array.isArray(r.party?.lines) ? r.party.lines.map((l) => String(l ?? '').trim().slice(0, 200)).filter(Boolean).slice(0, 8) : [];
			if (!party && lines.length) party = { label: String(r.party?.label || 'Bill to').slice(0, 60), lines };
			const a = safeAction(r.action);
			if (a) actions.push(a);
		} catch (err) {
			console.error(`plugin ${plugin.id} billTo failed:`, (err as Error).name);
		}
	}
	return { party, actions };
}

/**
 * Each plugin's minute job (webhook deliveries, reminders), one after another, outside any transaction. A
 * failure is logged and never stops the others. Returns how many ran.
 * @returns How many ran.
 */
export async function runTicks(s?: Store, now = new Date()): Promise<number> {
	let ran = 0;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.tick) continue;
		try {
			await plugin.hooks.tick({ ...(await ctxFor(s, settings, null)), now });
			ran++;
			await jobOk(`plugin:${plugin.id}`, now, s);
		} catch (err) {
			console.error(`plugin ${plugin.id} tick failed:`, (err as Error).message);
			await jobFailed(`plugin:${plugin.id}`, err, now, s).catch(() => {});
		}
	}
	return ran;
}

let ticking: ReturnType<typeof setInterval> | null = null;
let busyTick = false;

/** Everything a program does by itself each minute. Each part writes down how it went (jobs.ts); the timer's own row says the
 *  minute came round at all. */
export async function minuteJobs(): Promise<void> {
	try {
		await job(
			TIMER,
			() => Promise.all([
				runTicks().then(() =>
					job(
						'booking-emails',
						() => Promise.all([import('./booking-emails.ts'), import('./ready-email.ts')]).then(async ([b, r]) => { await b.tellChanges(); await r.tellReady(); })
					)).then(() => job('email', () => import('./email-queue.ts').then((q) => q.sendWaiting()))),
				job('uploads', () => tidySheets()), job('empty', () => import('./custody.ts').then((c) => c.closeEmptyDue())),
				job('trouble', () => import('./trouble-email.ts').then((t) => t.tellTrouble()))
			])
		);
		// Nothing to do on most minutes, so nothing is written down then: a job of its own only when old records are due.
		await import('./old-records.ts').then((o) => o.oldRecords());
		await import('./shortages.ts').then((x) => x.lookForShortages());
		// The same for pictures by their links: nothing is written down on a minute with none to fetch.
		await import('./picture-links.ts').then(async (p) => { if (await p.linksDue()) await job('pictures', () => p.fetchLinks()); });
		// Writes down how it went itself, and only when a copy was due. After the rest, so a big one holds up no email.
		await import('./backups.ts').then((b) => b.nightly());
	} catch (e) {
		console.error('[jobs] backup:', (e as Error).message);
	}
}

/** Start the minute timer (hooks.server.ts), unless JOBS=off. One run at a time. */
export function startTicks() {
	if (ticking || process.env.JOBS === 'off') return;
	ticking = setInterval(() => {
		if (busyTick) return;
		busyTick = true;
		void minuteJobs().finally(() => (busyTick = false));
	}, 60_000);
	ticking.unref?.();
}

/** May this invoice be paid now: every plugin is asked, the first no is the answer, and the earliest time is. A plugin that
 *  fails is logged and left out: it can't stop somebody paying what they owe. */
export async function mayPay(s: Store | undefined, invoiceId: number): Promise<{ ok: true; until: Date | null } | { ok: false; error: string }> {
	let until: Date | null = null;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.mayPay) continue;
		try {
			const r = await immediate(async () => plugin.hooks!.mayPay!(await ctxFor(s, settings, null), { invoiceId }), s);
			if (r && 'refuse' in r) return { ok: false, error: String(r.refuse) };
			if (r && 'until' in r && (!until || r.until < until)) until = r.until;
		} catch (e) {
			console.error(`plugin ${plugin.id} mayPay failed:`, (e as Error).name);
		}
	}
	return { ok: true, until };
}

/** A payment a provider confirmed: each plugin's paymentReceived, in one transaction per plugin. */
export async function paymentReceived(s: Store | undefined, e: PaymentEvent): Promise<boolean> {
	let heard = false;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.paymentReceived) continue;
		heard = true;
		await immediate(async () => plugin.hooks!.paymentReceived!(await ctxFor(s, settings, null), e), s);
	}
	return heard;
}

/** Inside the booking's transaction: every plugin's refusal (empty: none refuses), each with the plugin's name so
 *  staff can tell which rule said no. A failing plugin refuses, in words. */
export async function beforeBooking(s: Store | undefined, e: NewBookingEvent, staffId: number | null): Promise<Array<{ source: string; reason: string; field?: 'pickup' | 'return'; failed?: true }>> {
	const out: Array<{ source: string; reason: string; field?: 'pickup' | 'return'; failed?: true }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			const r = await plugin.hooks?.beforeBooking?.(await ctxFor(s, settings, staffId), e);
			if (r && !r.ok) out.push({ source: plugin.name, reason: String(r.reason).slice(0, 400), field: r.field === 'pickup' || r.field === 'return' ? r.field : undefined });
		} catch (err) {
			console.error(`plugin ${plugin.id} beforeBooking failed: ${(err as Error).message}`);
			out.push({ source: plugin.name, reason: `The ${plugin.name} plugin couldn’t check this booking. Ask an administrator to look at it.`, failed: true });
		}
	}
	return out;
}

/** Every plugin's after-hook of one kind, each in its own try: a failure is logged, the rest still run. */
async function after<K extends 'afterBooking' | 'afterCheckout' | 'afterCancel' | 'afterReopen'>(
	s: Store | undefined, k: K, e: Parameters<NonNullable<NonNullable<Plugin['hooks']>[K]>>[1], staffId: number | null
) {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		const f = plugin.hooks?.[k] as ((c: HookContext, e: unknown) => unknown) | undefined;
		if (!f) continue;
		try {
			await f(await ctxFor(s, settings, staffId), e);
		} catch (err) {
			console.error(`plugin ${plugin.id} ${k} failed:`, (err as Error).name);
		}
	}
}
/** Tells the plugins a booking was made or changed. They run in the same transaction. */
export const afterBooking = (s: Store | undefined, e: BookingEvent, staffId: number | null) => after(s, 'afterBooking', e, staffId);
/** Tells the plugins gear went out. */
export const afterCheckout = (s: Store | undefined, e: OutEvent, staffId: number | null) => after(s, 'afterCheckout', e, staffId);
/** Tells the plugins a booking was cancelled. */
export const afterCancel = (s: Store | undefined, e: BookingEvent, staffId: number | null) => after(s, 'afterCancel', e, staffId);
/** Tells the plugins a cancelled booking was put back. */
export const afterReopen = (s: Store | undefined, e: BookingEvent, staffId: number | null) => after(s, 'afterReopen', e, staffId);

/**
 * Events installed plugins declare, each type prefixed with its plugin's id (so none can pass as the core's).
 * @returns Each with the actions of the activity record that mean it, and the kind of record it is `about` when it says.
 */
export async function pluginEvents(s?: Store): Promise<Awaited<ReturnType<CoreApi['pluginEvents']>>> {
	const out: Awaited<ReturnType<CoreApi['pluginEvents']>> = [];
	for (const { plugin } of await enabledPlugins(s)) {
		// Each automatic email's moment is an event too, on or off, unless the plugin already has one that means it: one it
		// names (`event`), or one of the same name. One name never stands for two lines of the log about the same thing.
		const has = new Set((plugin.events ?? []).map((ev) => String(ev.type).replace(new RegExp(`^${plugin.id}\\.`), '')));
		const own = (plugin.autoEmails ?? []).filter((a) => !a.event && !has.has(a.key)).map((a) =>
			({ type: a.key, label: `${a.when} (${plugin.name} plugin)`, actions: [`due_${`${plugin.id}.${a.key}`.replace(/[^a-z0-9]+/g, '_')}`.slice(0, 60)] }));
		for (const ev of [...(plugin.events ?? []), ...own]) {
			const name = String(ev.type).replace(new RegExp(`^${plugin.id}\\.`), '');
			if (!/^[a-z][a-z0-9_.-]{0,40}$/.test(name)) continue;
			out.push({
				type: `${plugin.id}.${name}`, label: String(ev.label).slice(0, 120),
				actions: (ev.actions ?? []).map(String).filter((a) => /^[a-z][a-z0-9_]{0,60}$/.test(a)).slice(0, 20), plugin: plugin.id,
				...('about' in ev && /^[a-z_]{1,40}$/.test(String(ev.about)) ? { about: String(ev.about) } : {}),
				...('permission' in ev && ev.permission ? { permission: String(ev.permission) } : {}),
				...('gives' in ev && ev.gives ? { gives: (ev.gives as EventGives[]).filter((g) => /^[a-z][a-z0-9_]{0,40}$/.test(g.key)).slice(0, 12).map((g) => ({ key: g.key, label: String(g.label).slice(0, 80) })) } : {})
			});
		}
	}
	return out;
}

/** After a check-in commits. A failure is logged and never undoes the check-in. */
export async function afterCheckin(s: Store | undefined, e: CheckinEvent, staffId: number | null) {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		try {
			await plugin.hooks?.afterCheckin?.(await ctxFor(s, settings, staffId), e);
		} catch (err) {
			console.error(`plugin ${plugin.id} afterCheckin failed:`, (err as Error).name);
		}
	}
}

/** Inside a change's transaction, before a made booking's lines or return time change: the first refusal, or null.
 *  A failing plugin refuses, in words (as beforeBooking does). */
export async function beforeBookingChange(s: Store | undefined, e: BookingChangeEvent, staffId: number | null): Promise<string | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.beforeBookingChange) continue;
		try {
			const r = await plugin.hooks.beforeBookingChange(await ctxFor(s, settings, staffId), e);
			if (r && !r.ok) return String(r.reason).slice(0, 400);
		} catch (err) {
			console.error(`plugin ${plugin.id} beforeBookingChange failed: ${(err as Error).message}`);
			return `The ${plugin.name} plugin couldn’t check this change. Ask an administrator to look at it.`;
		}
	}
	return null;
}

/** Hands somebody's own mailbox to the plugin that keeps those (`ownMailConnected`). False when no installed one does. */
export async function ownMailConnected(e: { provider: string; address: string; refresh: string }, staffId: number, s?: Store): Promise<boolean> {
	for (const { plugin, settings } of await enabledPlugins(s)) if (plugin.hooks?.ownMailConnected && (await plugin.hooks.ownMailConnected(await ctxFor(s, settings, staffId), e))) return true;
	return false;
}
/** An email somebody sends with a button, offered to the plugins (`sendAs`). Null when it goes the program's way. A plugin that
 *  breaks is passed over. */
export async function sentAs(
	e: { to: string; subject: string; text: string; kind: string; attachments: EmailAttachment[] }, staffId: number, s?: Store
): Promise<{ plugin: string; r: EmailResult } | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.sendAs) continue;
		try {
			const r = await plugin.hooks.sendAs(await ctxFor(s, settings, staffId), e);
			if (r) return { plugin: plugin.id, r };
		} catch (err) {
			console.error(`plugin ${plugin.id} sendAs failed: ${(err as Error).message}`);
		}
	}
	return null;
}

/**
 * What still names somebody who leaves the staff, from every installed plugin (`staffHolds`). A plugin that fails is
 * listed as something to look at, so nobody takes silence for "nothing".
 * @param e Who leaves, or left.
 * @param by Who is asking.
 * @returns Each thing with `id` ("<plugin>.<key>") and the plugin's name in `from`.
 */
export async function staffHolds(s: Store | undefined, e: StaffLeaver, by: number): Promise<Array<Omit<StaffHold, 'href'> & { id: string; plugin: string; from: string; href?: string }>> {
	const out: Awaited<ReturnType<typeof staffHolds>> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.staffHolds) continue;
		try {
			for (const h of await plugin.hooks.staffHolds(await ctxFor(s, settings, by), e)) if (h.count > 0) out.push({
				...h, label: h.label.slice(0, 160), href: h.href && at(h.href), id: `${plugin.id}.${h.key}`, plugin: plugin.id, from: plugin.name
			});
		} catch (err) {
			console.error(`plugin ${plugin.id} staffHolds failed: ${(err as Error).message}`);
			out.push({
				id: `${plugin.id}.failed`, plugin: plugin.id, from: plugin.name, key: 'failed', count: 1,
				label: `${plugin.name} couldn’t say what they hold`, then: 'look', hint: 'Look there before you remove them.'
			});
		}
	}
	return out;
}

/**
 * Gives on or stops what was ticked, each plugin in a transaction of its own: one that fails changes nothing of its own
 * and stops no other.
 * @param e Who left and who gets it.
 * @param held The ticked things, as `staffHolds` gave them.
 * @param by Who does this.
 * @returns What the plugins say, and the names of those that failed.
 */
export async function staffLeaves(
	s: Store | undefined, e: StaffLeaver & { to: { id: number; name: string } | null }, held: Array<{ plugin: string; key: string }>,
	by: number
): Promise<{ notes: string[]; failed: string[] }> {
	const notes: string[] = [], failed: string[] = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		const keys = held.filter((h) => h.plugin === plugin.id).map((h) => h.key), f = plugin.hooks?.staffLeaves;
		if (!keys.length || !f) continue;
		try {
			notes.push(...((await immediate(async () => f(await ctxFor(s, settings, by), { ...e, keys }), s)) ?? []));
		} catch (err) {
			console.error(`plugin ${plugin.id} staffLeaves failed: ${(err as Error).message}`);
			failed.push(plugin.name);
		}
	}
	return { notes, failed };
}

/**
 * Whose details have to stay, and why, from every installed plugin (`keepsPerson`). A plugin that fails keeps everybody it
 * was asked about: silence must never read as "nothing is open".
 * @param e Who, and since when a visit counts (the nightly run only).
 * @returns One row per person and plugin that keeps them.
 */
export async function keepsPerson(s: Store | undefined, e: { borrowerIds: number[]; before?: string }): Promise<Array<PersonKept & { plugin: string }>> {
	const out: Array<PersonKept & { plugin: string }> = [], asked = new Set(e.borrowerIds);
	if (!asked.size) return out;
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.keepsPerson) continue;
		try {
			for (const k of await plugin.hooks.keepsPerson(await ctxFor(s, settings, null), e)) if (asked.has(Number(k.borrowerId))) out.push({
				borrowerId: Number(k.borrowerId), why: String(k.why).slice(0, 160), plugin: plugin.id
			});
		} catch (err) {
			console.error(`plugin ${plugin.id} keepsPerson failed: ${(err as Error).message}`);
			for (const id of asked) out.push({ borrowerId: id, why: `${plugin.name} couldn’t say whether something is open`, plugin: plugin.id });
		}
	}
	return out;
}

/** Inside the transaction that takes somebody's details off: every installed plugin clears its own. One that throws undoes all. */
export async function forgetPerson(s: Store | undefined, e: BorrowerEvent, staffId: number | null): Promise<void> {
	for (const { plugin, settings } of await enabledPlugins(s)) await plugin.hooks?.forgetPerson?.(await ctxFor(s, settings, staffId), e);
}

/**
 * The bell for this person: the first installed plugin whose `bell` answers (a notifications plugin), or null.
 * @param staff Who is looking.
 * @returns The count, what it is called, and where it leads.
 */
export async function bellFor(
	staff: { id: number; role: 'admin' | 'staff'; all?: boolean; perms?: readonly string[] }, s?: Store
): Promise<(Omit<Bell, 'href'> & { href: string; plugin: string }) | null> {
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.hooks?.bell) continue;
		// As waitingFor: no bell from a plugin this person can't open, and its role is theirs in that plugin (opencinecheck.com/docs/settings/roles).
		const held = staff.perms ? { all: !!staff.all, perms: staff.perms } : null;
		if (held && !can(held, `${plugin.id}.use`)) continue;
		try {
			const b = await plugin.hooks.bell({ ...(await ctxFor(s, settings, staff.id)), staffRole: held ? pluginRole(held, plugin.id) : staff.role });
			if (b && Number.isFinite(b.count) && typeof b.href === 'string' && /^\/p\//.test(b.href)) return {
				count: Math.max(0, Math.floor(b.count)), label: String(b.label).slice(0, 60), href: at(b.href), plugin: plugin.id
			};
		} catch (err) {
			console.error(`plugin ${plugin.id} bell failed: ${(err as Error).message}`);
		}
	}
	return null;
}

/** Ids switched on in the database that no plugin answers to now: an uploaded file that is gone (a restore, a move). */
export async function missingPlugins(): Promise<string[]> {
	const known = new Set(allPlugins().map((p) => p.id));
	return [...(await states()).values()].filter((r) => r.enabled === 1 && !known.has(r.id)).map((r) => r.id).sort();
}

const OWN_PAGE = /^\/p\/([a-z][a-z0-9-]{0,39})\/[a-z0-9-]{1,40}(\?[\w=&%.-]{0,200})?$/;
/**
 * Every plugin's kiosk choices (`kioskModes`), installed or not, for the Kiosks plugin's setup page and its lock:
 * whether each is ready (it and what it `needs` are installed), what to install first, and a choice's options now.
 * A path that isn't one of the plugin's own pages is left out; a plugin whose options fail gives none.
 * @returns Every choice, ready or not.
 */
export async function kioskModes(staffId: number | null, s?: Store): Promise<KioskOffer[]> {
	const st = await states(s);
	const all = allPlugins();
	const on = (id: string) => st.get(id)?.enabled === 1;
	const nameOf = (id: string) => all.find((p) => p.id === id)?.name ?? id;
	const own = (path: unknown, id: string) => typeof path === 'string' && OWN_PAGE.exec(path)?.[1] === id;
	const out: KioskOffer[] = [];
	for (const p of all) {
		for (const m of (Array.isArray(p.kioskModes) ? p.kioskModes : []).slice(0, 20)) {
			if (!m || typeof m.key !== 'string' || !/^[a-z0-9-]{1,40}$/.test(m.key) || !own(m.path, p.id)) continue;
			const missing = [...(on(p.id) ? [] : [p.name]), ...(Array.isArray(m.needs) ? m.needs : []).filter((id) => id !== p.id && !on(id)).map(nameOf)];
			const ready = missing.length === 0;
			let choose: KioskOffer['choose'] = null;
			if (m.choose && /^[a-z][a-z0-9_]{0,30}$/.test(m.choose.param)) {
				let options: Array<{ value: string; label: string }> = [];
				if (ready)
					try {
						options = ((await m.choose.options(await ctxFor(s, openSettings(p, settingsOf(p, st.get(p.id))), staffId)))
							?? []).slice(0, 200).map((o) => ({ value: String(o.value).slice(0, 60), label: String(o.label).slice(0, 120) }));
					} catch (e) {
						console.error(`[plugin ${p.id}] kiosk choices failed: ${(e as Error).message}`);
					}
				choose = { label: String(m.choose.label).slice(0, 80), param: m.choose.param, options };
			}
			let blocked: string | null = null;
			if (ready && typeof m.unavailable === 'function')
				try {
					const why = await m.unavailable(await ctxFor(s, openSettings(p, settingsOf(p, st.get(p.id))), staffId));
					blocked = why ? String(why).slice(0, 300) : null;
				} catch (e) {
					console.error(`[plugin ${p.id}] kiosk choice check failed: ${(e as Error).message}`);
				}
			out.push({
				plugin: p.id, pluginName: p.name, key: m.key, label: String(m.label).slice(0, 80), description: String(m.description).slice(0, 400), prompt: typeof m.prompt === 'string'
					? m.prompt.slice(0, 120)
					: '', blocked, path: m.path,
				also: (Array.isArray(m.also) ? m.also : []).filter((x) => own(x, p.id)).slice(0, 5),
				icon: (PLUGIN_ICONS as readonly string[]).includes(m.icon ?? '') ? (m.icon as PluginIcon) : (p.icon ?? 'plug'),
				ready, missing, choose
			});
		}
	}
	return out;
}

/** The currency prices are kept in (`Plugin.currency`), or '' when no installed plugin says one. */
export function currencyOf(on: Array<{ plugin: Plugin; settings: Record<string, unknown> }>): string {
	for (const { plugin, settings } of on) {
		const c = plugin.currency?.(settings);
		if (typeof c === 'string' && /^[A-Z]{3}$/.test(c)) return c;
	}
	return '';
}

/** Hand a notice to the installed plugin that delivers them, or null when there is none. */
export async function deliverNotice(input: NotifyInput, staffId: number | null, s?: Store): Promise<unknown> {
	// A scan only being tried (try-scans.ts) sends nothing: a message can't be rolled back.
	if (isTrying()) return { ok: false, delivered: 0, message: 'Nothing is sent while a scan is only tried.' };
	const on = (await enabledPlugins(s)).find((p) => typeof p.plugin.deliverNotice === 'function');
	return on ? await on.plugin.deliverNotice!(await ctxFor(s, on.settings, staffId), input) : null;
}

/** A service an installed plugin offers others (`provides`, through `core.use`): null when that plugin is off or has
 *  no such service. It runs with its own settings, in the caller's store (and transaction). Its throw reaches the caller. */
export async function useService(pluginId: string, service: string, args: unknown, staffId: number | null, s?: Store): Promise<unknown> {
	const on = (await enabledPlugins(s)).find((p) => p.plugin.id === pluginId);
	const fns = on?.plugin.provides;
	const fn = fns && Object.hasOwn(fns, service) ? fns[service] : undefined;
	if (!on || typeof fn !== 'function') return null;
	const out = await fn(await ctxFor(s, on.settings, staffId), args);
	return out ?? null;
}

/**
 * Paths for /sitemap.xml from installed plugins' `sitemap`: each must be under that plugin's own `/pub/<id>/`. A
 * plugin that fails is skipped.
 * @param ctxFor0 Makes what a public page of this plugin is given.
 * @returns Paths, and when each last changed if the plugin says so.
 */
export async function sitemapEntries(
	ctxFor0: (p: Plugin, settings: Record<string, unknown>) => Promise<import('../plugin-api.ts').PublicContext>, s?: Store
): Promise<Array<{ path: string; lastmod?: string }>> {
	const out: Array<{ path: string; lastmod?: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.sitemap) continue;
		try {
			for (const e of (await plugin.sitemap(await ctxFor0(plugin, settings))) ?? []) {
				if (out.length >= 5000) break;
				const path = String(e?.path ?? '');
				if (!(path.startsWith(`/pub/${plugin.id}/`) || (!isUploaded(plugin.id) && pageAt(path, shortAddresses([plugin])))) || /[\s?#<>"'\\]/.test(path) || path.includes('..')) continue;
				const lastmod = typeof e.lastmod === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.lastmod) ? e.lastmod.slice(0, 10) : undefined;
				out.push({ path, lastmod });
			}
		} catch (err) {
			console.error(`plugin ${plugin.id} sitemap failed:`, (err as Error).name);
		}
	}
	return out;
}

/** Indexable public pages of installed plugins (`index: true`), as `/pub/<id>/<key>`: robots.txt allows these. */
export async function indexablePaths(s?: Store): Promise<string[]> {
	const safe = (k: string) => /^[a-z0-9_-]{1,40}$/.test(k);
	return (await enabledPlugins(s)).flatMap(({ plugin }) => {
		const pages = Object.entries(plugin.public ?? {}).filter(([k, pg]) => pg.index === true && safe(k)).map(([k]) => `/pub/${plugin.id}/${k}`);
		const files = pages.length ? (plugin.indexFiles ?? []).filter((k) => safe(k) && Object.hasOwn(plugin.publicFiles ?? {}, k)).map((k) => `/pub/${plugin.id}/files/${k}/`) : [];
		const short = isUploaded(plugin.id)
			? []
			: shortAddresses([plugin]).filter((s) => Object.hasOwn(plugin.public ?? {}, s.page.split('/')[0]) && plugin.public![s.page.split('/')[0]].index === true).map((s) => s.address);
		return [...short, ...pages, ...files];
	});
}
