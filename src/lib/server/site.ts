// The program's public front (opencinecheck.com/docs/settings/home-page): what the home page says (settings), the short addresses of plugins'
// public pages, the menu on top of them, and what plugins add to the home page. Each plugin is asked on its own: one
// that fails costs its own part, never the page.
import type { Cookies } from '@sveltejs/kit';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { SiteLink } from '../plugin-api.ts';
import { cleanMenu, cleanPart, cleanSteps, joinParts, pageAt, shortAddresses, type ShortAddress, type Step } from '../home.ts';
import { plainPicture, sniffImage } from '../images.ts';
import { all, immediate, type Store } from './db.ts';
import { enabledPlugins, isUploaded } from './plugins.ts';
import { publicContext } from './public-context.ts';
import { deleteSetting, readSettings, setSetting } from './settings.ts';

/** What the home page says, as an administrator set it. */
export interface HomeSettings {
	/** Off: / goes to the staff sign-in, as before there was a home page. */
	on: boolean;
	headline: string; words: string;
	/** A line across the top for now: "Closed for winter break until January 6". */
	notice: string;
	address: string[]; phone: string; email: string;
	/** Three steps in the program's own words, or none for the usual ones. */
	steps: Step[]; showSteps: boolean;
	/** Show the kinds of gear (names and pictures, never how many or where) when no plugin shows gear of its own. */
	showGear: boolean;
	/** Visitors may look through the gear itself at /gear, by name and picture, when no plugin has that address. */
	showList: boolean;
	/** Which part of the photo stays in sight where it is cut. */
	keep: 'top' | 'middle' | 'bottom';
	photo: { src: string; alt: string; w: number; h: number } | null;
}
const lines = (v: string, n: number, max: number) => v.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim().slice(0, max)).filter(Boolean).slice(0, n);

/** What visitors see, or (`home_draft`) what an administrator is looking at before saving it. Each has its words, its photo
 *  and what the photo is. */
export type Which = 'home' | 'home_draft';
const PARTS = ['', '_photo', '_photo_info'] as const;
/**
 * Reads the home page, or its draft.
 * @param which The one the public sees, or the draft.
 * @returns Every part, with its default when it was never saved.
 */
export async function readHome(s?: Store, which: Which = 'home'): Promise<HomeSettings> {
	const m = new Map((await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key IN (${which}, ${which + '_photo_info'})`, s)).map((r) => [r.key, r.value]));
	const json = (k: string): Record<string, unknown> => {
		try {
			const v = JSON.parse(m.get(k) ?? '{}');
			return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
		} catch {
			return {};
		}
	};
	const h = json(which), p = json(`${which}_photo_info`);
	const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
	return {
		on: h.on !== false, headline: str(h.headline, 80), words: str(h.words, 400), notice: str(h.notice, 200),
		address: lines(str(h.address, 400), 5, 80), phone: str(h.phone, 40), email: str(h.email, 120),
		steps: cleanSteps(h.steps), showSteps: h.showSteps !== false, showGear: h.showGear === true, showList: h.showList === true, keep: h.keep === 'top' || h.keep === 'bottom' ? h.keep : 'middle',
		photo: typeof p.hash === 'string' && /^[a-f0-9]{16}$/.test(p.hash) && typeof p.ext === 'string'
			? { src: `/pictures/home-${p.hash}.${p.ext}`, alt: str(h.photoAlt, 250), w: Number(p.w) || 1, h: Number(p.h) || 1 }
			: null
	};
}
/** The home page's form. */
export interface HomeInput {
	on: boolean; headline: string; words: string; notice: string; address: string; phone: string; email: string; steps: Step[];
	showSteps: boolean; showGear: boolean; showList: boolean; keep: HomeSettings['keep']; photoAlt: string
}
/**
 * Keep it for visitors, or as a draft to look at.
 * @param h What the form says.
 * @param upload A new photo, or that the photo goes; null leaves it.
 * @param to The page visitors see, or the draft.
 * @param from Whose photo stays when none is sent.
 */
export async function saveHome(h: HomeInput, upload: Uint8Array | 'remove' | null, s?: Store, to: Which = 'home', from: Which = 'home') {
	const photo = upload && upload !== 'remove' ? plainPicture(upload) : upload;
	await immediate(async () => {
		await setSetting(to, JSON.stringify(h), s);
		if (photo === 'remove') for (const p of ['_photo', '_photo_info']) await deleteSetting(to + p, s);
		else if (photo) {
			const i = sniffImage(photo)!;
			await setSetting(`${to}_photo`, `data:${i.type};base64,${Buffer.from(photo).toString('base64')}`, s);
			await setSetting(
				`${to}_photo_info`,
				JSON.stringify({ hash: createHash('sha256').update(photo).digest('hex').slice(0, 16), ext: i.type === 'image/png' ? 'png' : i.type === 'image/webp' ? 'webp' : 'jpg', w: i.w, h: i.h }),
				s
			);
		} else if (from !== to) await copyParts(from, to, ['_photo', '_photo_info'], s);
		if (to === 'home') await dropDraft(s);
	}, s);
}
async function copyParts(from: Which, to: Which, parts: readonly string[], s?: Store) {
	for (const p of parts) {
		const v = (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${from + p}`, s))[0]?.value;
		if (v === undefined) await deleteSetting(to + p, s);
		else await setSetting(to + p, v, s);
	}
}
/** Is there a draft that isn't published? */
export const hasDraft = async (s?: Store) => (await all(sql`SELECT 1 AS x FROM settings WHERE key = 'home_draft'`, s)).length > 0;
/** Throws the draft away. The published page stays as it is. */
export async function dropDraft(s?: Store) {
	for (const p of PARTS) await deleteSetting('home_draft' + p, s);
}
/** The draft becomes what visitors see. False when there is none (saved or changed meanwhile). */
export const publishDraft = (s?: Store): Promise<boolean> => immediate(async () => {
	if (!(await hasDraft(s))) return false;
	await copyParts('home_draft', 'home', PARTS, s);
	await dropDraft(s);
	return true;
}, s);
/** Has nobody saved or looked over the home page's settings yet? Home says so once to whoever may change them. */
export const homeUnseen = async (s?: Store) => !(await all(sql`SELECT 1 AS x FROM settings WHERE key = 'home'`, s)).length;
/** "Keep it as it is": the usual page, said to be looked over. Never writes over what somebody saved. */
export const keepHome = async (s?: Store) => void ((await homeUnseen(s)) && (await setSetting('home', '{}', s)));
/** The home page's photo for its address (/pictures/home-<hash>.jpg), only while it is in use, or in the draft for
 *  someone who may see that (`draft`). */
export async function homePhotoFile(file: string, draft: boolean, s?: Store): Promise<{ type: string; body: Uint8Array; which: Which } | null> {
	let which: Which | null = null;
	for (const w of draft ? (['home', 'home_draft'] as const) : (['home'] as const)) if ((await readHome(s, w)).photo?.src === `/pictures/${file}`) which ??= w;
	if (!which) return null;
	const r = (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${which + '_photo'}`, s))[0];
	const m = r && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(r.value);
	return m ? { type: m[1], body: new Uint8Array(Buffer.from(m[2], 'base64')), which } : null;
}

/** The short addresses in use: installed plugins', never an uploaded one's. */
export async function shortsNow(s?: Store): Promise<ShortAddress[]> {
	return shortAddresses((await enabledPlugins(s)).filter((p) => !isUploaded(p.plugin.id)).map((p) => p.plugin));
}

/** Has an installed plugin (a shop) taken /gear for its own page? */
export const pluginHasGear = async (s?: Store) => !!pageAt('/gear', await shortsNow(s));
/** Does /gear show the program's own list? Turned on, and no installed plugin has the address. */
export async function ownGearList(s?: Store, which: Which = 'home'): Promise<boolean> {
	const h = await readHome(s, which);
	return h.on && h.showList && !(await pluginHasGear(s));
}

interface Visit { url: URL; cookies?: Cookies; /** Whose settings: what visitors see, or the draft. */ which?: Which }
/** Asks every plugin that is on for its part of the home page or the menu. One that fails is left out. */
async function eachPlugin<T>(what: 'home' | 'siteMenu', v: Visit, clean: (raw: unknown) => T): Promise<T[]> {
	const out: T[] = [];
	for (const { plugin, settings } of await enabledPlugins()) {
		if (typeof plugin[what] !== 'function') continue;
		try {
			out.push(clean(await plugin[what]!(await publicContext(plugin.id, settings, v.url, '', v.cookies))));
		} catch (e) {
			console.error(`[plugin ${plugin.id}] ${what} failed: ${(e as Error).message}`);
		}
	}
	return out;
}
/** The menu of the public front: the program's own gear list, then the plugins' links, those for the far end last. */
export async function siteMenu(v: Visit): Promise<SiteLink[]> {
	const own: SiteLink[] = (await ownGearList(undefined, v.which)) ? [{ label: (await readSettings()).terms.gear, href: '/gear' }] : [];
	const links = [...own, ...(await eachPlugin('siteMenu', v, cleanMenu)).flat()].slice(0, 12);
	return [...links.filter((l) => !l.end), ...links.filter((l) => l.end)];
}
/** What the plugins that are on add to the home page, for this visitor. */
export const homeParts = async (v: Visit) => joinParts((await eachPlugin('home', v, cleanPart)).flatMap((p) => p ?? []));

/** The menu of the public pages. */
export interface Front { menu: SiteLink[]; /** Where the name on top leads, when it isn't the page's own to say. */ home: string | null }
/** The top of every page of the front: the menu, and home while there is a home page. */
export const frontOf = async (v: Visit): Promise<Front> => ({ menu: await siteMenu(v), home: (await readHome()).on ? '/' : null });
