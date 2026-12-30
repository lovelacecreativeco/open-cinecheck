// What a public page, public file or sitemap of a plugin gets (PublicContext): no one is signed in.
import type { Cookies } from '@sveltejs/kit';
import { createHmac, randomBytes } from 'node:crypto';
import type { PublicContext } from '../plugin-api.ts';
import { allPlugins, isUploaded, pluginDb } from './plugins.ts';
import { coreFor } from './plugin-core.ts';
import { readSettings } from './settings.ts';
import { secretKey } from './server-key.ts';
import { networkKey as networkOf } from './rate.ts';

const NAME = /^[a-z0-9_]{1,30}$/i;
const VALUE = /^[A-Za-z0-9_-]{0,200}$/;

/**
 * A plugin's own cookies on public pages: `pc_<plugin>_<name>`, httpOnly, SameSite Lax, for /pub/<plugin>/ only. One
 * with short addresses (/gear, /account) has them on the whole site, as `ps_<plugin>_<name>`: its own name, so a cookie
 * left from before the short addresses never answers in its place.
 * @param cookies The request's cookies.
 * @param plugin The plugin's id.
 * @param url The page's address. Over https the cookies are sent over https only.
 * @param wide The plugin has short addresses.
 * @returns `get`, `set` and `delete`, by the plugin's own names.
 * @throws From `get`, `set` and the rest, for a name or value a cookie may not have.
 */
export function pluginCookies(cookies: Cookies, plugin: string, url: URL, wide = false): NonNullable<PublicContext['cookies']> {
	const full = (n: string) => {
		if (!NAME.test(n)) throw new Error('A plugin cookie’s name is letters, digits and _ (at most 30).');
		return `${wide ? 'ps' : 'pc'}_${plugin.replace(/[^a-z0-9]/gi, '_')}_${n}`;
	};
	const opts = { path: wide ? '/' : `/pub/${plugin}/`, httpOnly: true, sameSite: 'lax' as const, secure: url.protocol === 'https:' };
	return {
		get: (n) => {
			const v = cookies.get(full(n));
			return v && VALUE.test(v) ? v : null;
		},
		set: (n, v, days) => {
			if (!VALUE.test(v)) throw new Error('A plugin cookie’s value is at most 200 letters, digits, - and _.');
			cookies.set(full(n), v, { ...opts, maxAge: Math.round(Math.max(0, Math.min(400, days)) * 86_400) });
		},
		delete: (n) => cookies.delete(full(n), opts)
	};
}

// A salt for network keys: the server's key, else one made when the process starts (so keys change on a
// restart, which only resets the plugins' per-network limits).
const RANDOM_SALT = randomBytes(32).toString('hex');
/** A visitor's network address as a key a plugin can count with (an HMAC, 32 hex characters): never the address
 *  itself, and not reversible without the server's secret. */
export const networkKey = (address: string) => createHmac('sha256', secretKey() || RANDOM_SALT).update(networkOf(address)).digest('hex').slice(0, 32);

/** Does this plugin have short addresses? Then its cookies reach every page. */
const wideOf = (plugin: string) => !isUploaded(plugin) && Object.keys(allPlugins().find((p) => p.id === plugin)?.addresses ?? {}).length > 0;

/**
 * What a plugin's public page is handed. No staff member is in it, so nothing on it can count as done by one.
 * @param rest What stands in the address after the page's key, often a secret from a link.
 */
export async function publicContext(plugin: string, settings: Record<string, unknown>, url: URL, rest: string, cookies?: Cookies, address?: string): Promise<PublicContext> {
	const p = await readSettings();
	return {
		db: pluginDb(), core: coreFor(null), settings, url, rest, now: new Date(), zone: p.timeZone, terms: { ...p.terms }, program: p.name,
		...(cookies ? { cookies: pluginCookies(cookies, plugin, url, wideOf(plugin)) } : {}),
		...(address ? { network: networkKey(address) } : {})
	};
}
