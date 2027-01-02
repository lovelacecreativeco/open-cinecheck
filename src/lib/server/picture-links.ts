// Pictures by their address (opencinecheck.com/docs/plugins/picture-search): a spreadsheet's Picture link column and the API put addresses in a queue,
// and the pictures are fetched in the background, a few at a time, so a file of a thousand links is brought in at once.
//
// Nothing is fetched from a site that isn't on the list administrators keep on Settings → Pictures from links. It starts
// empty. A link to another site waits, and goes once somebody allows it. The list is asked again for every address a site
// leads to, and the guard of every outside fetch (public-fetch.ts: public addresses only, https, size, time) holds too, so
// allowing a site never opens this server's own network.
//
// What can't be fetched is kept with why, in words, until somebody tries it again or takes it off the list.
import { sql } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { readJson } from '../json.ts';
import { creditFor, linksIn, readSite, siteAllowed, siteName, SITES_MAX } from '../picture-links.ts';
import { sniffImage } from '../images.ts';
import { addPicture, MAX_PICTURES, PICTURE_MAX, pictureProblem, removePicture, type Target } from './pictures.ts';
import { fetchPublic, pictureUrl, testOrigin, type Fetched } from './public-fetch.ts';
import { setSetting } from './settings.ts';
import type { PictureLink } from '../plugin-api.ts';

const KEY = 'picture_sites';

/** A site's name as the list keeps it, or null for one it can't. The tests' stand-in for another site is an address on
 *  this machine, which the list never takes otherwise. */
const nameFor = (raw: string): string | null => {
	const local = testOrigin(), t = raw.trim();
	return readSite(raw) ?? (local && new URL(local).hostname === t ? t : null);
};

/** The sites pictures may be fetched from, in order of the alphabet. */
export async function pictureSites(s?: Store): Promise<string[]> {
	const kept = readJson<unknown>((await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${KEY}`, s))?.value ?? null, []);
	return Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : [];
}
/** What a changed list came to, or what is wrong with it. */
export type SitesSaved = { ok: true; sites: string[]; released: number } | { ok: false; message: string };
/**
 * Sets the whole list. Links that waited for a site now on it go within a minute.
 * @param raw The sites as typed: names, or addresses copied from them.
 * @returns The list as it is kept and how many links it lets go, or what is wrong with what was typed.
 */
export async function setPictureSites(raw: string[], staffId: number | null, s?: Store, now = new Date()): Promise<SitesSaved> {
	const read = raw.map((x) => ({ said: x, name: nameFor(x) }));
	const bad = read.find((x) => !x.name);
	if (bad) return { ok: false, message: `“${bad.said.trim().slice(0, 80)}” isn’t a site’s name. Type it like example.com, or paste a link from it.` };
	const names = [...new Set(read.map((x) => x.name!))];
	// One under another that is there already says nothing more.
	const sites = names.filter((x) => !names.some((y) => y !== x && x.endsWith(`.${y}`))).sort((a, b) => (a < b ? -1 : 1));
	if (sites.length > SITES_MAX) return { ok: false, message: `The list holds ${SITES_MAX} sites at most.` };
	return immediate(async () => {
		const before = await pictureSites(s);
		if (JSON.stringify(before) === JSON.stringify(sites)) return { ok: true as const, sites, released: 0 };
		await setSetting(KEY, JSON.stringify(sites), s);
		const freed = (await waitingBySite(s)).filter((w) => siteAllowed(sites, w.site) && !siteAllowed(before, w.site));
		if (freed.length) await run(sql`UPDATE picture_links SET next_at = ${now.toISOString()}, tries = 0 WHERE state = 'waiting' AND site IN (${sql.join(freed.map((f) => f.site))})`, s);
		await audit('picture_sites_changed', 'settings', null, { sites: sites.length }, staffId, s);
		return { ok: true as const, sites, released: freed.reduce((n, f) => n + f.n, 0) };
	}, s);
}
/** Adds one site. What was typed may name several, one to a line or with commas between. */
export async function allowSites(raw: string, staffId: number | null, s?: Store, now = new Date()): Promise<SitesSaved> {
	const more = raw.split(/[\s,;]+/).filter(Boolean);
	if (!more.length) return { ok: false, message: 'Type the site’s name, like example.com.' };
	return immediate(async () => setPictureSites([...(await pictureSites(s)), ...more], staffId, s, now), s);
}
/** Takes one site off. Pictures fetched from it stay. */
export async function dropSite(site: string, staffId: number | null, s?: Store): Promise<SitesSaved> {
	return immediate(async () => setPictureSites((await pictureSites(s)).filter((x) => x !== site), staffId, s), s);
}
const waitingBySite = async (s?: Store) =>
	(await all<{ site: string; n: number }>(sql`SELECT site, count(*) AS n FROM picture_links WHERE state = 'waiting' GROUP BY site ORDER BY count(*) DESC, site`, s)).map((r) => ({ site: r.site, n: Number(r.n) }));

// ---------- putting links in the queue ----------

const col = (t: Target) => (t.kind === 'model' ? sql.ref('model_id') : sql.ref('kit_model_id'));
/** What one model has: pictures and links on their way, counted together, and each address it was given before. */
interface Has { n: number; links: Map<string, { id: number; live: boolean }> }
/** What every model and kit model has, read once for a whole file. */
export type LinkFacts = Map<string, Has>;
const nameOf = (t: Target) => `${t.kind}:${t.id}`;
/**
 * Reads what every model and kit model has.
 * @param only One model or kit model, when nothing else is asked about.
 * @returns By model: how many pictures it has or waits for, and each address it was given before.
 */
export async function linkFacts(s?: Store, only?: Target): Promise<LinkFacts> {
	const out: LinkFacts = new Map();
	const of = (r: { model_id: number | null; kit_model_id: number | null }) => {
		const k = nameOf(r.model_id === null ? { kind: 'kit', id: Number(r.kit_model_id) } : { kind: 'model', id: Number(r.model_id) });
		const had = out.get(k) ?? { n: 0, links: new Map() };
		out.set(k, had);
		return had;
	};
	const where = only ? sql`WHERE ${col(only)} = ${only.id}` : sql``;
	for (const r of await all<{ model_id: number | null; kit_model_id: number | null; n: number }>(sql`SELECT model_id, kit_model_id, count(*) AS n FROM model_pictures ${where} GROUP BY model_id, kit_model_id`, s)) of(r).n = Number(r.n);
	for (const r of await all<{ id: number; model_id: number | null; kit_model_id: number | null; url: string; state: string; picture_id: number | null }>(
		sql`SELECT id, model_id, kit_model_id, url, state, picture_id FROM picture_links ${where} ORDER BY id`, s
	)) {
		const has = of(r), waits = r.state === 'waiting';
		if (waits) has.n++;
		if (!has.links.get(r.url)?.live) has.links.set(r.url, { id: Number(r.id), live: waits || (r.state === 'done' && r.picture_id !== null) });
	}
	return out;
}
/** What came of a cell's links. `sites` and `ids`: the site and the number of each one queued. */
export interface Queued { sites: string[]; ids: number[]; left: Array<{ said: string; why: string }> }
/**
 * Puts a model's links in the queue. One it has already, or one on its way, is left as it is.
 * @param t The model or kit model.
 * @param cell The links, as they were given.
 * @param o `import`: the import they came with, so undoing it takes them back. `whenNone`: only the first, and only
 * for a model with no picture yet. `one`: it is one address, whatever is in it.
 * @returns What was queued, and what was left out with why. Nothing is fetched here.
 */
export async function queueLinks(
	t: Target, cell: string, o: { staffId: number | null; import?: number; facts?: LinkFacts; whenNone?: boolean; one?: boolean; now?: Date }, s?: Store
): Promise<Queued> {
	const facts = o.facts ?? (await linkFacts(s, t));
	const has = facts.get(nameOf(t)) ?? { n: 0, links: new Map() };
	facts.set(nameOf(t), has);
	const out: Queued = { sites: [], ids: [], left: [] };
	if (o.whenNone && has.n) return out;
	const at = (o.now ?? new Date()).toISOString();
	for (const said of o.one ? [cell.trim()] : linksIn(cell)) {
		if (o.whenNone && out.sites.length) break;
		const u = pictureUrl(said);
		// A site the list can't hold (a number, a name on your own network) would wait for good.
		if (!u || !nameFor(u.hostname)) {
			out.left.push({ said: said.slice(0, 120), why: /^https?:\/\//i.test(said) ? 'isn’t an address anybody can open' : 'isn’t a web address' });
			continue;
		}
		const had = has.links.get(u.href);
		if (had?.live) continue;
		if (has.n >= MAX_PICTURES) {
			out.left.push({ said: said.slice(0, 120), why: `would be more than the ${MAX_PICTURES} pictures one can have` });
			continue;
		}
		const site = siteName(u.hostname);
		const id = had
			? (await run(sql`UPDATE picture_links SET state = 'waiting', why = '', tries = 0, next_at = ${at}, site = ${site}, import_id = ${o.import ?? null}, staff_id = ${o.staffId}, picture_id = NULL WHERE id = ${had.id}`, s), had.id)
			: (await run(
					sql`INSERT INTO picture_links (model_id, kit_model_id, url, site, next_at, import_id, staff_id, created_at)
					    VALUES (${t.kind === 'model' ? t.id : null}, ${t.kind === 'kit' ? t.id : null}, ${u.href}, ${site}, ${at}, ${o.import ?? null}, ${o.staffId}, ${at})`,
					s
				)).lastInsertRowid;
		has.links.set(u.href, { id: Number(id), live: true });
		has.n++;
		out.sites.push(site);
		out.ids.push(Number(id));
	}
	return out;
}
/**
 * Takes back what an import asked for: its links, and the pictures that came by them.
 * @returns The model or kit model of each one taken back.
 */
export async function undoLinks(importId: number, staffId: number | null, s?: Store): Promise<Target[]> {
	const rows = await all<{ state: string; model_id: number | null; kit_model_id: number | null; picture_id: number | null }>(sql`SELECT state, model_id, kit_model_id, picture_id FROM picture_links WHERE import_id = ${importId}`, s);
	const of: Target[] = [];
	for (const r of rows) {
		const t: Target = r.model_id === null ? { kind: 'kit', id: Number(r.kit_model_id) } : { kind: 'model', id: Number(r.model_id) };
		// One that never came, or was taken off since, is nothing to take back.
		if (r.picture_id === null ? r.state === 'waiting' : await removePicture(t, Number(r.picture_id), staffId, s)) of.push(t);
	}
	await run(sql`DELETE FROM picture_links WHERE import_id = ${importId}`, s);
	return of;
}

// ---------- fetching ----------

/** Fetched at the same time, at most. */
const TOGETHER = 4;
/** No new one is started after this long in one go, so the next minute's jobs aren't held up. */
const GO_MS = 30_000;
/** A site that didn't answer is asked again after these; then it is said. */
const AGAIN_MS = [10 * 60_000, 60 * 60_000];
/** While one is being fetched nobody else takes it. A server that stops halfway leaves it to be taken again after this. */
const HOLD_MS = 5 * 60_000;

/**
 * Fetches what is due, from the sites on the list. Never throws for one link: what went wrong is kept with it.
 * @returns How many pictures were kept.
 */
export async function fetchLinks(now: () => Date = () => new Date(), s?: Store): Promise<number> {
	const until = now().getTime() + GO_MS;
	let kept = 0;
	const seen = new Set<number>();
	while (now().getTime() < until) {
		const list = await pictureSites(s);
		const due = await dueSites(now(), s);
		const sites = due.filter((x) => siteAllowed(list, x));
		if (!sites.length) break;
		const rows = (await all<{ id: number; url: string; tries: number }>(
			sql`SELECT id, url, tries FROM picture_links WHERE state = 'waiting' AND next_at <= ${now().toISOString()} AND site IN (${sql.join(sites)}) ORDER BY next_at, id LIMIT ${TOGETHER}`, s
		)).filter((r) => !seen.has(Number(r.id)));
		if (!rows.length) break;
		const done = await Promise.all(rows.map(async (r) => {
			const id = Number(r.id), tries = Number(r.tries) + 1;
			seen.add(id);
			const t = now();
			// Taken by whoever changes it first: two servers on one database never fetch the same one.
			const mine = await run(sql`UPDATE picture_links SET tries = ${tries}, next_at = ${new Date(t.getTime() + HOLD_MS).toISOString()} WHERE id = ${id} AND state = 'waiting' AND tries = ${tries - 1} AND next_at <= ${t.toISOString()}`, s);
			if (!mine.changes) return false;
			return settle(id, tries, await fetchPublic(r.url, PICTURE_MAX, (site) => siteAllowed(list, site)), now(), s);
		}));
		kept += done.filter(Boolean).length;
	}
	return kept;
}
const dueSites = async (now: Date, s?: Store) =>
	(await all<{ site: string }>(sql`SELECT DISTINCT site FROM picture_links WHERE state = 'waiting' AND next_at <= ${now.toISOString()}`, s)).map((r) => r.site);
/** Whether anything can be fetched now: a quiet minute writes nothing down. */
export async function linksDue(now = new Date(), s?: Store): Promise<boolean> {
	const due = await dueSites(now, s);
	if (!due.length) return false;
	const list = await pictureSites(s);
	return due.some((x) => siteAllowed(list, x));
}
const WHY = {
	refused: 'It isn’t an address anybody can open.',
	large: 'The picture is over 3 MB.',
	gone: 'Its site didn’t hand it over, three times.',
	kind: 'What is there isn’t a JPEG, PNG or WebP picture. A link to a page about it doesn’t work: use the picture’s own address.'
};
/** Keeps the picture, or why there is none. */
async function settle(id: number, tries: number, r: Fetched, now: Date, s?: Store): Promise<boolean> {
	return immediate(async () => {
		// Undone, forgotten or gone with its model while it was on its way: nothing is kept.
		const l = await get<{ url: string; model_id: number | null; kit_model_id: number | null; staff_id: number | null; name: string }>(
			sql`SELECT p.url, p.model_id, p.kit_model_id, p.staff_id, coalesce(m.name, k.name) AS name FROM picture_links p LEFT JOIN models m ON m.id = p.model_id LEFT JOIN kit_models k ON k.id = p.kit_model_id
			    WHERE p.id = ${id} AND p.state = 'waiting' AND p.tries = ${tries}`, s
		);
		if (!l) return false;
		const failed = async (why: string) => (await run(sql`UPDATE picture_links SET state = 'failed', why = ${why} WHERE id = ${id}`, s), false);
		if (!r.ok) {
			if (r.why === 'site' && !nameFor(r.site)) return failed(WHY.refused);
			if (r.why === 'site') {
				await run(sql`UPDATE picture_links SET site = ${siteName(r.site)}, tries = 0, next_at = ${now.toISOString()} WHERE id = ${id}`, s);
				return false;
			}
			const wait = r.why === 'gone' ? AGAIN_MS[tries - 1] : undefined;
			if (wait === undefined) return failed(WHY[r.why]);
			await run(sql`UPDATE picture_links SET next_at = ${new Date(now.getTime() + wait).toISOString()} WHERE id = ${id}`, s);
			return false;
		}
		const wrong = sniffImage(r.body) ? pictureProblem(r.body) : WHY.kind;
		if (wrong) return failed(wrong);
		const t: Target = l.model_id === null ? { kind: 'kit', id: Number(l.kit_model_id) } : { kind: 'model', id: Number(l.model_id) };
		const kept = await addPicture(t, r.body, l.name, l.staff_id, s, now, creditFor(l.url));
		if (!kept.ok) return failed(kept.error);
		await run(sql`UPDATE picture_links SET state = 'done', why = '', picture_id = ${kept.id} WHERE id = ${id}`, s);
		return true;
	}, s);
}
/** Starts fetching right after an import or a site was allowed, instead of at the next minute. */
export function fetchSoon(): void {
	if (process.env.JOBS === 'off') return;
	setTimeout(() => void fetchLinks().catch((e) => console.error('[pictures] links:', (e as Error).message)), 50).unref?.();
}

// ---------- looking at the queue ----------

/**
 * Links, newest first.
 * @param q `state`: only those. `before`: only older than this id, for the next page.
 */
export async function pictureLinks(q: { state?: string; before?: number; id?: number; limit?: number } = {}, s?: Store): Promise<PictureLink[]> {
	const list = await pictureSites(s);
	const rows = await all<Omit<PictureLink, 'site_allowed'>>(
		sql`SELECT p.id, p.model_id, p.kit_model_id, coalesce(m.name, k.name) AS name, p.url, p.site, p.state, p.why, p.created_at
		    FROM picture_links p LEFT JOIN models m ON m.id = p.model_id LEFT JOIN kit_models k ON k.id = p.kit_model_id
		    WHERE p.id < ${q.before ?? 2_147_483_647} ${q.state ? sql`AND p.state = ${q.state}` : sql``} ${q.id ? sql`AND p.id = ${q.id}` : sql``} ORDER BY p.id DESC LIMIT ${q.limit ?? 50}`,
		s
	);
	const id = (v: number | null) => (v === null ? null : Number(v));
	return rows.map((r) => ({ ...r, id: Number(r.id), model_id: id(r.model_id), kit_model_id: id(r.kit_model_id), site_allowed: siteAllowed(list, r.site) }));
}
/** How the queue stands: on their way, waiting for a site (which, and how many), and not fetched. */
export interface LinksStand { going: number; held: Array<{ site: string; n: number }>; failed: number; done: number }
/** How it stands, for everything or for one import. */
export async function linksStand(importId?: number, s?: Store): Promise<LinksStand> {
	const list = await pictureSites(s);
	const rows = await all<{ site: string; state: string; n: number }>(sql`SELECT site, state, count(*) AS n FROM picture_links ${importId ? sql`WHERE import_id = ${importId}` : sql``} GROUP BY site, state ORDER BY count(*) DESC, site`, s);
	const out: LinksStand = { going: 0, held: [], failed: 0, done: 0 };
	for (const r of rows) {
		const n = Number(r.n);
		if (r.state === 'done') out.done += n;
		else if (r.state === 'failed') out.failed += n;
		else if (siteAllowed(list, r.site)) out.going += n;
		else out.held.push({ site: r.site, n });
	}
	return out;
}
/** Tries failed links again: one, or all of them. */
export async function retryLinks(id: number | null, s?: Store, now = new Date()): Promise<number> {
	return (await run(sql`UPDATE picture_links SET state = 'waiting', why = '', tries = 0, next_at = ${now.toISOString()} WHERE state = 'failed' ${id === null ? sql`` : sql`AND id = ${id}`}`, s)).changes;
}
/** Gives up on links that aren't fetched: one, every failed one, or every one waiting for a site. A picture already here stays. */
export async function forgetLinks(which: { id: number } | { failed: true } | { site: string }, s?: Store): Promise<number> {
	const what = 'id' in which ? sql`id = ${which.id} AND state <> 'done'` : 'site' in which ? sql`site = ${which.site} AND state = 'waiting'` : sql`state = 'failed'`;
	return (await run(sql`DELETE FROM picture_links WHERE ${what}`, s)).changes;
}
