import { redirect } from '@sveltejs/kit';
import { hasAdmin } from '$lib/server/auth';
import { favorites, kindsOf, publicGear, type PublicGear } from '$lib/server/gear-list';
import { can } from '$lib/permissions';
import { limitPublic } from '$lib/server/public-page';
import { frontOf, hasDraft, homeParts, ownGearList, readHome } from '$lib/server/site';
import { readSettings } from '$lib/server/settings';
import { askOf, defaultSteps, defaultWords, heroPicture, mailOf, telOf } from '$lib/home';
import { lower } from '$lib/terms';
import type { HomeSection } from '$lib/plugin-api';

/** The kinds of gear the program has, with a picture of each: names only, never how many or where. With the program's own
 *  list on (/gear), each opens it at that kind. */
function kinds(gear: PublicGear[], title: string, open: boolean): HomeSection[] {
	const items = kindsOf(gear).filter((k) => k.value !== 'other').slice(0, 12).map((k) => ({
		title: k.label, href: open ? `/gear?kind=${encodeURIComponent(k.value)}` : undefined, pictures: k.picture ? [{ ...k.picture, alt: '' }] : []
	}));
	return items.length ? [{ title, look: 'tiles', items, more: open ? { label: 'See all of it', href: '/gear' } : undefined }] : [];
}

// The program's home page (opencinecheck.com/docs/settings/home-page), for anyone: what Settings → Home page says and what plugins add.
/**
 * The home page, for anyone. Sent to setup before there is an administrator, and to sign-in while the home page is
 * off. `?draft` shows an administrator their unsaved draft.
 * @throws redirect(303) to /admin/setup; redirect(303) to /; redirect(303) to where the person goes next.
 */
export const load = async ({ locals, url, cookies, getClientAddress, setHeaders }) => {
	if (!(await hasAdmin())) redirect(303, '/admin/setup');
	// "See it before saving": the page as an administrator's unsaved settings would have it, for them alone.
	const asked = url.searchParams.has('draft'), draft = asked && can(locals.staff, 'settings') && (await hasDraft());
	if (asked && !draft) redirect(303, '/');
	const which = draft ? 'home_draft' : 'home';
	const h = await readHome(undefined, which);
	if (!h.on && !draft) redirect(303, locals.staff ? '/admin' : '/admin/signin');
	limitPublic(getClientAddress, 'home', true);
	const [p, site, parts] = await Promise.all([readSettings(), frontOf({ url, cookies, which }), homeParts({ url, cookies })]);
	const list = await ownGearList(undefined, which);
	const own = defaultWords(p.terms, p.name, false);
	const name = parts.intro?.name || p.name;
	const headline = h.headline || parts.intro?.headline || (parts.intro?.name ?? own.headline);
	const words = h.words || parts.intro?.words || own.words;
	const gear = parts.sections.length || !h.showGear ? null : await publicGear();
	const sections = gear ? kinds(gear, `${p.terms.gear} you can borrow`, list) : parts.sections;
	const origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '');
	const seen = new Set<string>();
	const pictures = sections.flatMap((s) => s.items.flatMap((i) => i.pictures ?? [])).filter((x) => !seen.has(x.src) && !!seen.add(x.src));
	// What the first screen shows already: the first section's cards, or the first of its tiles.
	const first = sections[0]?.items.slice(0, sections[0].look === 'tiles' ? 1 : 3).flatMap((i) => i.pictures ?? []).map((x) => x.src);
	setHeaders({ 'cache-control': draft ? 'no-store' : 'private, no-cache' });
	return {
		site, brand: { name, href: '/' },
		home: {
			name, headline, words, notice: h.notice, photo: h.photo,
			keep: h.keep,
			// Without a photo of the place, the gear itself: one picture as large as a photo, of what is borrowed
			// most, or the first a plugin's sections have.
			gear: h.photo ? null : heroPicture(gear ? await favorites(gear) : pictures, first),
			// Where nothing is booked online, the way to see what there is and the way to ask for it.
			see: list && !parts.dates ? { label: `See the ${lower(p.terms.gear)}`, href: '/gear' } : null, ask: parts.dates ? null : askOf(h, p.terms),
			dates: parts.dates, sections,
			steps: !h.showSteps ? [] : h.steps.length === 3 ? h.steps : (parts.steps ?? defaultSteps(p.terms)),
			places: h.address.length ? [{ name, lines: h.address, phone: '' }] : parts.places.map((x) => ({ ...x, phone: x.phone === h.phone ? '' : (x.phone ?? '') })),
			phone: h.phone, email: h.email, hours: parts.hours
		},
		draft, on: h.on,
		canonical: origin ? `${origin}/` : null,
		image: origin && (h.photo ?? pictures[0]) ? origin + (h.photo ?? pictures[0]).src : null,
		links: Object.fromEntries([h.phone, ...parts.places.map((x) => x.phone ?? '')].filter(Boolean).map((v) => [v, telOf(v)])) as Record<string, string | null>,
		mail: h.email ? mailOf(h.email, parts.dates ? '' : `${p.terms.gear} request`) : null
	};
};
