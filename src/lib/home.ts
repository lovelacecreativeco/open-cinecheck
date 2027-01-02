// The program's public front (opencinecheck.com/docs/settings/home-page): the home page at /, the menu on top of it and of every page a plugin
// gives a short address (/gear, /cart, /account), and what plugins add to them. Pure: what a plugin answers is cleaned
// here, so a wrong answer costs its own part and never the page.
import { oneLine as line } from './text.ts';
import { inner, movedAddress } from './addresses.ts';
import { lower, type Terms } from './terms.ts';
import type { HomeCard, HomePart, HomePicture, HomeSection, SiteLink } from './plugin-api.ts';


/** A link the front may carry: a public page of this site, never a staff page and never another site. */
export function frontHref(v: unknown): string | null {
	if (typeof v !== 'string' || v.length > 500 || !/^\/(?![/\\])[^\s"'<>\\]*$/.test(v) || v.includes('..')) return null;
	return inner(v) === null && movedAddress(v) === null ? v : null;
}

// ---- Short addresses. ----
const SHORT = /^\/[a-z][a-z0-9-]{1,30}(?:\/[a-z][a-z0-9-]{1,30})?$/;
/** Addresses the app itself answers: no plugin can take one. */
export const TAKEN = ['admin', 'api', 'demo', 'g', 'healthz', 'in', 'logo', 'pictures', 'pub', 'scheme', 'signin', 'robots.txt', 'sitemap.xml', 'theme.css', 'favicon.svg', 'favicon.ico', 'manifest.webmanifest', 'app-icon'];
/** Why a plugin can't have this short address, or null when it can. */
export const shortProblem = (address: string): string | null => {
	if (!SHORT.test(address)) return `“${address}” isn’t a short address: one or two lower-case words, like /gear.`;
	return TAKEN.includes(address.split('/')[1]) || movedAddress(address) ? `“${address}” belongs to the app.` : null;
};

/** A short address, like /gear, and the plugin's page behind it. */
export interface ShortAddress { plugin: string; address: string; page: string }
/** The short addresses of these plugins, in order: the first plugin to name one has it. */
export function shortAddresses(plugins: Array<{ id: string; addresses?: Record<string, string> }>): ShortAddress[] {
	const out: ShortAddress[] = [];
	for (const p of plugins)
		for (const [address, page] of Object.entries(p.addresses ?? {}))
			if (!shortProblem(address) && typeof page === 'string' && /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/i.test(page) && !out.some((x) => x.address === address)) out.push({ plugin: p.id, address, page });
	return out;
}
const under = (path: string, top: string) => path === top || path.startsWith(`${top}/`);
/** The plugin page a short address opens ('/gear/m12-camera' → shop, rest m12-camera), the longest one that fits. */
export function pageAt(path: string, all: ShortAddress[]): { plugin: string; key: string; rest: string } | null {
	const s = all.filter((x) => under(path, x.address)).sort((a, b) => b.address.length - a.address.length)[0];
	if (!s) return null;
	const [key, ...rest] = (s.page + path.slice(s.address.length)).split('/');
	return { plugin: s.plugin, key, rest: rest.join('/') };
}
/** The short address of a plugin's public page, or null when it has none. */
export function shortFor(plugin: string, key: string, rest: string, all: ShortAddress[]): string | null {
	const page = rest ? `${key}/${rest}` : key;
	const s = all.filter((x) => x.plugin === plugin && under(page, x.page)).sort((a, b) => b.page.length - a.page.length)[0];
	return s ? s.address + page.slice(s.page.length) : null;
}

// ---- What plugins add. ----
/**
 * A plugin's links for the public menu, cut to what fits: at most 8, only addresses on this site, and nothing a
 * visitor couldn't follow.
 * @param raw What the plugin gave, so anything.
 */
export function cleanMenu(raw: unknown): SiteLink[] {
	return (Array.isArray(raw) ? raw : []).slice(0, 8).flatMap((x) => {
		const o = (x && typeof x === 'object' ? x : {}) as Partial<SiteLink>;
		const label = line(o.label, 30), href = frontHref(o.href);
		if (!label || !href) return [];
		const count = Number.isInteger(o.count) && Number(o.count) > 0 ? Math.min(999, Number(o.count)) : undefined;
		return [{ label, href, ...(o.end === true ? { end: true } : {}), ...(count ? { count } : {}), ...(o.signIn === true ? { signIn: true } : {}), ...(o.drawer === true ? { drawer: true } : {}) }];
	});
}
const picture = (v: unknown): HomePicture | null => {
	const o = (v && typeof v === 'object' ? v : {}) as Partial<HomePicture>;
	if (typeof o.src !== 'string' || !/^\/(pictures|pub\/[a-z0-9-]+\/files)\/[A-Za-z0-9/._-]+$/.test(o.src) || o.src.includes('..')) return null;
	const side = (n: unknown) => (Number.isFinite(n) && Number(n) > 0 && Number(n) <= 20_000 ? Math.round(Number(n)) : 1);
	return { src: o.src, alt: line(o.alt, 250), w: side(o.w), h: side(o.h) };
};
/**
 * Cards a plugin gave for the home page, cut to size. One without a title is left out, and a link only stays when
 * it leads into this site.
 */
function cards(raw: unknown, max: number): HomeCard[] {
	return (Array.isArray(raw) ? raw : []).slice(0, max).flatMap((x) => {
		const o = (x && typeof x === 'object' ? x : {}) as Partial<HomeCard>;
		const title = line(o.title, 80);
		if (!title) return [];
		const pictures = (Array.isArray(o.pictures) ? o.pictures : []).slice(0, 4).flatMap((p) => picture(p) ?? []);
		return [{ title, href: frontHref(o.href) ?? undefined, text: line(o.text, 200) || undefined, note: line(o.note, 60) || undefined, pictures }];
	});
}
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
/**
 * One plugin's part of the home page, or null when nothing of it can be shown.
 * @param raw What the plugin answered. Anything may be in it.
 * @returns What it gave that can be shown, each text cut to length.
 */
export function cleanPart(raw: unknown): HomePart | null {
	if (!raw || typeof raw !== 'object') return null;
	const o = raw as HomePart;
	const out: HomePart = {};
	const d = o.dates;
	if (d && typeof d === 'object' && frontHref(d.href)) out.dates = {
		href: frontHref(d.href)!, title: line(d.title, 80) || 'When do you need it?', hint: line(d.hint, 200),
		button: line(d.button, 40) || 'Show what’s free', today: day(d.today), from: day(d.from), to: day(d.to)
	};
	const sections = (Array.isArray(o.sections) ? o.sections : []).slice(0, 4).flatMap((s): HomeSection[] => {
		const title = line(s?.title, 80), items = cards(s?.items, s?.look === 'tiles' ? 12 : 6);
		if (!title || !items.length) return [];
		const more = s.more && frontHref(s.more.href) && line(s.more.label, 60) ? { label: line(s.more.label, 60), href: frontHref(s.more.href)! } : undefined;
		return [{ title, text: line(s.text, 240) || undefined, look: s.look === 'tiles' ? 'tiles' : 'cards', items, more }];
	});
	if (sections.length) out.sections = sections;
	const steps = cleanSteps(o.steps);
	if (steps.length === 3) out.steps = steps;
	if (o.intro && typeof o.intro === 'object') {
		const intro = { headline: line(o.intro.headline, 80), words: line(o.intro.words, 300), name: line(o.intro.name, 80) };
		if (intro.headline || intro.words || intro.name) out.intro = intro;
	}
	const places = (Array.isArray(o.places) ? o.places : []).slice(0, 6).flatMap((p) => {
		const lines = (Array.isArray(p?.lines) ? p.lines : []).slice(0, 5).flatMap((l) => line(l, 80) || []);
		return lines.length ? [{ name: line(p.name, 80), lines, phone: line(p.phone, 40) }] : [];
	});
	if (places.length) out.places = places;
	const h = o.hours;
	if (h && typeof h === 'object') {
		const rows = (Array.isArray(h.rows) ? h.rows : []).slice(0, 14).flatMap((r) =>
			(line(r?.label, 40) && line(r?.value, 80) ? [{ label: line(r.label, 40), value: line(r.value, 80), ...(r.today === true ? { today: true } : {}) }] : []));
		if (rows.length) out.hours = { now: line(h.now, 120), rows, notes: (Array.isArray(h.notes) ? h.notes : []).slice(0, 4).flatMap((n) => line(n, 120) || []) };
	}
	return Object.keys(out).length ? out : null;
}

/** How many across, so a section's last row is full: its own cards, or with one more that leads to all of them. */
export function rowsOf(n: number, more: boolean): { across: number; closed: boolean } {
	for (const [m, closed] of more ? ([[n, false], [n + 1, true]] as const) : ([[n, false]] as const)) for (const c of [4, 3, 5]) if (m % c === 0) return { across: c, closed };
	return { across: n < 4 ? Math.max(n, 1) : 4, closed: false };
}

/** One of the numbered steps on the home page. */
export interface Step { title: string; text: string }
/** At most three steps, each with a title. The same limits for a plugin's as for an administrator's own. */
export function cleanSteps(raw: unknown): Step[] {
	return (Array.isArray(raw) ? raw : []).slice(0, 3).flatMap((s) => (line(s?.title, 60) ? [{ title: line(s.title, 60), text: line(s.text, 200) }] : []));
}

/**
 * What the plugins add to the home page, put together: the first intro and dates offered, and every place, section and
 * step.
 */
export interface JoinedParts {
	intro: HomePart['intro'] | null; places: NonNullable<HomePart['places']>; dates: HomePart['dates'] | null; sections: HomeSection[];
	steps: Step[] | null; hours: HomePart['hours'] | null
}
/** Several plugins' parts as one: the first date picker, steps and hours; every section in order. */
export function joinParts(parts: HomePart[]): JoinedParts {
	return {
		intro: parts.find((p) => p.intro)?.intro ?? null,
		places: parts.find((p) => p.places)?.places ?? [],
		dates: parts.find((p) => p.dates)?.dates ?? null,
		sections: parts.flatMap((p) => p.sections ?? []).slice(0, 8),
		steps: parts.find((p) => p.steps)?.steps ?? null,
		hours: parts.find((p) => p.hours)?.hours ?? null
	};
}

// ---- The program's own words until an administrator writes theirs. ----
/** The headline of the home page and the words under it. */
export interface HomeWords { headline: string; words: string }
const a = (s: string) => (/^[aeiou]/i.test(s) ? `an ${s}` : `a ${s}`);
/**
 * The headline and words until somebody writes their own.
 * @param online Can gear be reserved on the site? It changes what a visitor is told to do.
 */
export const defaultWords = (t: Terms, program: string, online: boolean): HomeWords => ({
	headline: program,
	words: online ? `Pick your dates, see what’s free and reserve it here.` : `${t.gear} for our ${lower(t.borrowers)}. Ask at the ${lower(t.room)}, sign it out and bring it back on time.`
});
/** How borrowing works, in three steps and in the program's own words. */
export const defaultSteps = (t: Terms): Step[] => [
	{ title: 'Ask', text: `Tell us what you need and when. We’ll set up ${a(lower(t.booking))} and check that it’s free.` },
	{ title: 'Pick it up', text: `Come to the ${lower(t.room)}. We scan each piece out to you, so you know exactly what you have.` },
	{ title: 'Bring it back', text: 'Return it by the time we agreed. We scan it in, and you’re done.' }
];

/** A phone number as a tel: link has it, or null. */
export const telOf = (v: string): string | null => {
	const t = v.replace(/(?:ext\.?|x)\s*\d+$/i, '').replace(/[^\d+]/g, '');
	return /^\+?\d{5,15}$/.test(t) ? `tel:${t}` : null;
};
/** The one picture big enough to stand for a program with no photo of its own: wide enough to fill half a screen and lying
 *  on its side. Else the largest there is no use blowing up, so none. `below`: the pictures right under it on the page, passed over
 *  when there is another. */
export function heroPicture<P extends { src: string; w: number; h: number }>(pictures: P[], below: string[] = []): P | null {
	const shaped = (least: number) => pictures.filter((p) => p.w >= 800 && p.w / p.h >= least && p.w / p.h <= 2.4);
	const wide = shaped(1.2), fit = wide.length ? wide : shaped(0.95);
	return fit.find((p) => !below.includes(p.src)) ?? fit[0] ?? null;
}
/** Where the home page says how to reach the program. */
export const FIND_US = 'find-us';
/** What a visitor can press to ask, where nothing can be booked online: with an email, the part of the home page that says it
 *  (a mail link alone does nothing on a computer with no mail program), else a call. */
export interface Ask { label: string; href: string }
/**
 * The button for a program that can't be booked online: to the email address if there is one, or else the phone. Null
 * with neither, so there is no button that does nothing.
 */
export const askOf = (h: { email: string; phone: string }, t: Terms): Ask | null => {
	const tel = h.phone ? telOf(h.phone) : null;
	return h.email && mailOf(h.email) ? { label: `Ask for ${lower(t.gear)}`, href: `/#${FIND_US}` } : tel ? { label: `Call ${h.phone}`, href: tel } : null;
};
/** A `mailto:` link, or null for something that isn't an address: it is typed by a person and ends up in an `href`. */
export const mailOf = (v: string, subject = ''): string | null =>
	(/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(v) ? `mailto:${v}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}` : null);
