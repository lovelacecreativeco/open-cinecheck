// Finding a picture of gear on the web (opencinecheck.com/docs/plugins/picture-search). Everyone gets a link that searches the web in a new tab, and
// can paste the picture back. When an installed plugin can search (its `pictureSearch` hook), the results show on the page.
//
// The plugin only says where the pictures are. This file does all the fetching, so one guard (public-fetch.ts) holds for
// every search there is or will be, and a browser never loads an outside address. A result reaches the page sealed with
// the server's key: a form or an address can only hand back what a search here answered in the last hour, never an address
// of its own. Nothing a search answers is kept, only the picture somebody chooses, from its own site, with where it is from.
import { sniffImage } from '../images.ts';
import { addPicture, PICTURE_MAX, pictureProblem, type Target } from './pictures.ts';
import { findPictures } from './plugins.ts';
import { fetchPublic } from './public-fetch.ts';
import { seal, secretsProblem, unseal } from './secrets.ts';
import type { FoundPicture } from '../plugin-api.ts';
import type { Store } from './db.ts';

/** How long a result can still be used after its search. */
const GOOD_FOR_MS = 60 * 60_000;
/** Results shown for one search, at most. */
export const RESULTS_MAX = 24;

/** One result as the page has it: `use` and `preview` are sealed. */
export interface WebPicture { title: string; site: string; page: string; size: string; preview: string; use: string }
/** The pictures found, or why there are none. */
export type WebSearch = { ok: true; from: string; words: string; results: WebPicture[] } | { ok: false; words: string; message: string };

type Sealed = { k: 'show'; at: string; x: number } | { k: 'use'; at: string; page: string; title: string; x: number };
const wrap = (v: Sealed) => seal(JSON.stringify(v)).replace(/^enc1:/, '');
/**
 * Opens a sealed address this server gave out itself. Anything else is null, so nobody can have the server fetch
 * an address of their own.
 */
function open<K extends Sealed['k']>(token: string, k: K, now: Date): Extract<Sealed, { k: K }> | 'old' | null {
	if (!token || token.length > 9000) return null;
	try {
		const v = JSON.parse(unseal(`enc1:${token}`) ?? 'null') as Sealed | null;
		if (v?.k !== k) return null;
		return v.x < now.getTime() ? 'old' : (v as Extract<Sealed, { k: K }>);
	} catch {
		return null;
	}
}

/** Who can search from here ("Brave"), or null: no plugin that searches, or none set up yet. */
export async function searchFrom(s?: Store): Promise<string | null> {
	return secretsProblem() ? null : ((await findPictures('', s))?.from ?? null);
}

/** Pictures for these words, ready for the page. */
export async function searchWeb(raw: string, s?: Store, now = new Date()): Promise<WebSearch> {
	const words = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
	if (words.length < 2) return { ok: false, words, message: 'Type at least two letters, like “tripod” or “LED panel”.' };
	const a = secretsProblem() ? null : await findPictures(words, s);
	if (!a) return { ok: false, words, message: 'No picture search is set up here any more. Search the web in a new tab instead, and paste the picture.' };
	if (a.problem) return { ok: false, words, message: a.problem };
	const x = now.getTime() + GOOD_FOR_MS;
	return { ok: true, from: a.from, words, results: (a.results ?? []).slice(0, RESULTS_MAX).map((r) => shown(r, x)) };
}
const shown = (r: FoundPicture, x: number): WebPicture => ({
	title: r.title,
	site: new URL(r.page).hostname.replace(/^www\./, ''),
	page: r.page,
	size: r.w && r.h ? `${r.w} × ${r.h}` : '',
	preview: wrap({ k: 'show', at: r.thumb || r.image, x }),
	use: wrap({ k: 'use', at: r.image, page: r.page, title: r.title, x })
});

/** A result's small picture for the page, by its seal. */
export async function webPreview(token: string, now = new Date()): Promise<{ type: string; body: Uint8Array } | null> {
	const v = open(token, 'show', now);
	if (!v || v === 'old') return null;
	const r = await fetchPublic(v.at, PICTURE_MAX);
	const kind = r.ok && !pictureProblem(r.body) ? sniffImage(r.body) : null;
	return r.ok && kind ? { type: kind.type, body: r.body } : null;
}

const PASTE = 'open its page, copy the picture there and paste it below, or choose another.';
/** Keep a result as a picture of `t`, fetched from its own site and checked like an upload. */
export async function addWebPicture(
	t: Target, token: string, alt: string, staffId: number | null, s?: Store, now = new Date()
): Promise<{ ok: true; id: number } | { ok: false; error: string; page?: string }> {
	const v = open(token, 'use', now);
	if (!v) return { ok: false, error: 'That picture isn’t one of the results. Search again.' };
	if (v === 'old') return { ok: false, error: 'That search is over an hour old. Search again.' };
	const r = await fetchPublic(v.at, PICTURE_MAX);
	const no = (error: string) => ({ ok: false as const, error, page: v.page });
	if (!r.ok) return no(r.why === 'large' ? `That picture is over 3 MB. To use it, ${PASTE}` : `Its site didn’t hand the picture over. To use it, ${PASTE}`);
	if (!sniffImage(r.body)) return no(`That one isn’t a JPEG, PNG or WebP picture. To use it, ${PASTE}`);
	const kept = await addPicture(t, r.body, alt.trim() || v.title, staffId, s, now, { text: v.title, url: v.page });
	return kept.ok ? kept : no(kept.error);
}
