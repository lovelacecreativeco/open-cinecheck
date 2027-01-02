// Every route is placed on purpose (opencinecheck.com/docs/settings/roles): open without sign-in, named by routePermission, guarded by its
// own check, or listed in ANY_STAFF with why. And behind the hook, every load, endpoint and action routePermission
// names checks the permission itself (requirePerm, or the route's own can() helper): two layers, never the hook alone.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ANY_STAFF, gate, OPEN_ADMIN, OWN_GUARD, routePermission } from '../../src/lib/permissions';
import { at, inner, movedAddress, readPath, STAFF_PAGES } from '../../src/lib/addresses';

const ROOT = 'src/routes/admin'; // every page staff use; anything outside it is public (gate)
const ROUTE_FILES = ['+page.server.ts', '+page.svelte', '+server.ts'];

function routes(dir = ROOT): string[] {
	const out: string[] = [];
	const here = readdirSync(dir);
	if (here.some((f) => ROUTE_FILES.includes(f))) out.push(dir.slice(ROOT.length) || '/');
	for (const f of here) if (statSync(`${dir}/${f}`).isDirectory()) out.push(...routes(`${dir}/${f}`));
	return out;
}
/** A real address for a route id: [id] → 1, [[optional]] → nothing, [...rest] → a. */
const sample = (id: string) => id.replace(/\/\[\[[^\]]+\]\]/g, '').replace(/\[\.\.\.[^\]]+\]/g, 'a').replace(/\[[^\]]+\]/g, '1') || '/';
const open = (p: string) => OPEN_ADMIN.some((o) => sample(o) === p);
const LINK = '/signin/password/1';

/** The guard calls that count as the route's own check. */
const GUARD = /requirePerm\(locals, '([^']+)'\)|adminOnly\(|staffManager\(|guard\(locals\.staff\)/;

/** Each handler of a server file with the first lines of its body: load, GET/POST…, and each action. */
function handlers(src: string): Array<{ name: string; body: string }> {
	const out: Array<{ name: string; body: string }> = [];
	const re = /export const (load|GET|POST|PUT|PATCH|DELETE)\b[^=]*=|\n\t([A-Za-z]+): async \(/g;
	for (let m; (m = re.exec(src)); ) out.push({ name: m[1] ? m[1] : `action:${m[2]}`, body: src.slice(m.index, m.index + 400) });
	return out;
}

describe('every route is placed on purpose', () => {
	const all = routes();

	it('finds the routes', () => expect(all.length).toBeGreaterThan(40));

	it('each is open, named by routePermission, guarded by its own check, or listed in ANY_STAFF', () => {
		const loose = all.filter((id) => {
			const p = sample(id);
			if (open(p) || id in OWN_GUARD || id in ANY_STAFF) return false;
			return !routePermission(p, 'GET', 'default') && !routePermission(p, 'POST', 'default');
		});
		expect(loose, `Place these on purpose: name them in routePermission, or add them to ANY_STAFF with a reason`).toEqual([]);
	});

	it('ANY_STAFF lists real routes only, each with a reason, none of them refused for reading', () => {
		for (const [id, why] of Object.entries(ANY_STAFF)) {
			expect(all, id).toContain(id);
			expect(why.length, id).toBeGreaterThan(10);
			expect(routePermission(sample(id), 'GET', 'default'), id).toBeNull();
		}
		for (const id of Object.keys(OWN_GUARD)) expect(all, id).toContain(id);
	});

	it('every load, endpoint and action that routePermission names checks the same permission itself', () => {
		const missing: string[] = [];
		for (const id of all) {
			const p = sample(id);
			if (open(p)) continue;
			for (const file of ['+page.server.ts', '+server.ts']) {
				let src: string;
				try {
					src = readFileSync(join(ROOT, id, file), 'utf8');
				} catch {
					continue;
				}
				for (const h of handlers(src)) {
					const need = h.name.startsWith('action:') ? routePermission(p, 'POST', h.name.slice(7)) : routePermission(p, h.name === 'load' || h.name === 'GET' ? 'GET' : h.name, 'default');
					if (!need) continue;
					const m = GUARD.exec(h.body);
					if (!m) missing.push(`${id}/${file} ${h.name} needs ${need}`);
					else if (m[1] && m[1] !== need) missing.push(`${id}/${file} ${h.name} checks ${m[1]}, needs ${need}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it('a page with a named address that has no server file of its own still gets a load that checks', () => {
		for (const id of all) {
			const p = sample(id);
			const need = routePermission(p, 'GET', 'default');
			if (!need || open(p)) continue;
			const files = readdirSync(join(ROOT, id));
			if (files.includes('+page.svelte')) expect(files, `${id} needs a +page.server.ts whose load checks ${need}`).toContain('+page.server.ts');
		}
	});
});

// Where pages live (src/lib/addresses.ts) and the one decision the hook makes about a request (gate).
describe('addresses and the gate', () => {
	const all = routes();
	const paths = all.map(sample);
	const NOBODY = null, CLERK = { all: false, perms: [] as string[] }, ADMIN_USER = { all: true, perms: [] as string[] };
	const ask = (pathname: string, staff: typeof NOBODY | typeof CLERK, method = 'GET', routeId: string | null = null, ready = true) => gate({ pathname, routeId, method, action: 'default', ready, staff });
	let seed = 7;
	const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
	/** The same address with some of its letters written as %xx, in either case, as anyone may type it. */
	const dressed = (p: string) => p.replace(/[a-z0-9.-]/gi, (c) => (rnd() < 0.4 ? `%${c.charCodeAt(0).toString(16)[rnd() < 0.5 ? 'toUpperCase' : 'toString']()}` : c));
	const PUBLIC = ['/pub/storefront/shop', '/pub/portal/signin', '/api/v1/items', '/in/stripe/hook', '/pictures/3-abc.jpg', '/logo', '/theme.css', '/scheme', '/healthz', '/robots.txt', '/sitemap.xml', '/_app/x.js', '/favicon.svg', '/signin/with/google', '/signin/with/google/back', '/gear', '/account', '/administrator', '/bookings2', '/settingsx/a'];

	it('address-1: the folders of src/routes/admin are the staff pages, and no staff page is outside it', () => {
		const dirs = (d: string) => readdirSync(d).filter((f) => statSync(`${d}/${f}`).isDirectory()).sort();
		expect(dirs(ROOT)).toEqual([...STAFF_PAGES].sort());
		for (const d of dirs('src/routes')) if (d !== 'admin' && d !== 'signin') expect(STAFF_PAGES as readonly string[], d).not.toContain(d);
		expect(readdirSync('src/routes/signin')).toEqual(['with']);
	});

	it('address-2: at() adds /admin to staff paths alone, once, and inner() takes it off again', () => {
		for (const p of paths) for (const tail of ['', '?a=1&back=/x', '#part', '?/act', '?q=%2Fsettings']) {
			const w = at(p + tail);
			expect(w).toBe(p === '/' ? `/admin${tail}` : `/admin${p}${tail}`);
			expect(at(w)).toBe(w);
			expect(inner(w)).toBe(p + tail);
			// Every old address goes to its new one, but '/' (the home page now).
			expect(movedAddress(p + tail)).toBe(p === '/' ? null : w);
			expect(movedAddress(w)).toBeNull();
		}
		for (const p of PUBLIC) {
			expect(at(p), p).toBe(p);
			expect(movedAddress(p), p).toBeNull();
			expect(inner(p), p).toBeNull();
		}
	});

	it('gate-1: signed out, every staff page asks for a sign-in however it is spelled; signing in and public addresses open', () => {
		for (const p of paths) for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE']) for (let k = 0; k < 6; k++) {
			const typed = k ? dressed(at(p)) : at(p);
			expect(ask(typed, NOBODY, method), typed).toBe(p === '/signin' || p === '/signin/second' || p === '/signin/second/codes.pdf' || p === '/signin/ask' || p === LINK ? 'open' : p === '/setup' ? 'home' : 'signin');
			expect(ask(typed, NOBODY, method, null, false), typed).toBe(open(p) && p !== LINK && !p.startsWith('/signin/second') && p !== '/signin/ask' ? 'open' : 'setup');
		}
		for (const p of PUBLIC) expect(ask(p, NOBODY), p).toBe('open');
	});

	it('gate-2: signed in without the permission, a page is refused however it is spelled, and opens with it', () => {
		let named = 0;
		for (const p of paths) for (const method of ['GET', 'HEAD', 'POST']) {
			if (open(p)) continue;
			const need = routePermission(p, method, 'default');
			if (need) named++;
			for (let k = 0; k < 12; k++) {
				const typed = k ? dressed(at(p)) : at(p);
				expect(readPath(typed)).toBe(at(p));
				expect(ask(typed, CLERK, method), `${method} ${typed}`).toBe(need ? 'refuse' : 'open');
				expect(ask(typed, { all: false, perms: need ? [need] : [] }, method), typed).toBe('open');
				expect(ask(typed, ADMIN_USER, method), typed).toBe('open');
			}
		}
		expect(named).toBeGreaterThan(50);
		// A look (GET or HEAD) and a change to the same page can ask for different things.
		for (const m of ['GET', 'HEAD']) expect(routePermission('/settings/rules', m, 'default')).toBe('settings.see');
		for (const p of ['/settings/rules', '/settings/home', '/settings/plugins', '/settings/backups']) expect(routePermission(p, 'POST', 'default'), p).toBe('settings');
	});

	it('an address that begins with two slashes, which a browser reads as another site, opens nothing', () => {
		for (const p of ['//example.org', '//example.org/admin/bookings', '//', '/\\example.org']) expect(readPath(p), p).toBeNull();
		for (const p of ['/', '/gear//x', '/admin/bookings']) expect(readPath(p), p).toBe(p);
	});

	it('gate-3: a staff route reached by an address that is not a staff one is missing, never open', () => {
		for (const id of all) for (const p of [...PUBLIC, '/', '/x', '/%', '/%61dmi', '//admin/settings'])
			for (const who of [NOBODY, CLERK, ADMIN_USER]) expect(ask(p, who, 'GET', id === '/' ? '/admin' : `/admin${id}`), `${p} ${id}`).toBe('missing');
	});
});
