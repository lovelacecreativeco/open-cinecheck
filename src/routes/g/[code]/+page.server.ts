// The address written on a tag (opencinecheck.com/docs/plugins/tags). Any phone opens it. A signed-in staff member goes to the page of the
// gear the code is on. Anyone else is told whose it is and how to reach them, in the same words whether or not the code
// is on anything, so the address says nothing about what the program has.
import { redirect } from '@sveltejs/kit';
import { hasAdmin } from '$lib/server/auth';
import { findByCode } from '$lib/server/custody';
import { limitPublic } from '$lib/server/public-page';
import { readSettings } from '$lib/server/settings';
import { frontOf, homeParts, readHome } from '$lib/server/site';
import { mailOf, telOf } from '$lib/home';

const PAGES = { item: '/admin/items/', kit: '/admin/kits/', model: '/admin/models/' };

/**
 * The address written on a tag. Staff go to the gear's page. Anyone else sees whose it is and how to reach them,
 * the same words whether or not the code is on anything.
 * @throws redirect(303) to /admin/setup; redirect(303) to where the person goes next.
 */
export const load = async ({ params, locals, url, cookies, getClientAddress, setHeaders }) => {
	if (!(await hasAdmin())) redirect(303, '/admin/setup');
	limitPublic(getClientAddress, 'g', false);
	setHeaders({ 'cache-control': 'private, no-store' });
	const asked = params.code.trim().slice(0, 64);
	if (locals.staff) {
		const f = await findByCode(asked);
		if (f) redirect(303, `${PAGES[f.kind]}${f.id}`);
	}
	// Said back only when it looks like a code: an address is anyone's to make up, and this page speaks for the program.
	const code = /^[\w./-]{1,40}$/.test(asked) ? asked : '';
	const [p, h] = await Promise.all([readSettings(), readHome()]);
	// What the home page tells anyone, only while there is one.
	const parts = h.on ? await homeParts({ url, cookies }) : null;
	const name = parts?.intro?.name || p.name;
	const where = parts ? (h.address.length ? [{ name: '', lines: h.address, phone: '' }] : parts.places) : [];
	const phones = parts ? [...new Set([h.phone, ...where.map((x) => x.phone ?? '')].filter(Boolean))] : [];
	return {
		site: h.on ? await frontOf({ url, cookies }) : null,
		brand: { name, href: h.on ? '/' : '/admin' },
		tag: {
			code, unknown: !!locals.staff, name,
			phones: phones.map((v) => ({ text: v, href: telOf(v) })),
			mail: parts && h.email ? { text: h.email, href: mailOf(h.email, `Found ${p.terms.gear.toLowerCase()}${code ? ` (${code})` : ''}`) } : null,
			places: where.map((x) => ({ name: x.name, lines: x.lines })),
			next: `/admin/signin?next=${encodeURIComponent(`/g/${encodeURIComponent(asked)}`)}`
		}
	};
};
