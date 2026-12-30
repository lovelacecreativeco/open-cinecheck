// What a kiosk shows (pure, unit-tested): its chosen choices matched against what installed plugins offer now
// (`core.kioskModes()`), in the order an administrator set.
import type { KioskOffer, PluginIcon } from '../../lib/plugin-api.ts';

/** A choice an administrator put on a kiosk: a plugin's mode, and the option picked for it (which lab), if any. */
export interface Chosen { id: number; plugin: string; mode: string; value: string; sort: number }
/** A button on the start screen: where it goes, and the other pages that choice moves between. */
export interface Shown { id: number; plugin: string; key: string; label: string; /** The customer's short line ('' for none). */ prompt: string; icon: PluginIcon; href: string; also: string[] }
/** A choice on the kiosk that can't show now, and why, in words for the setup page. */
export interface Waiting { id: number; label: string; why: string }

export const withParam = (path: string, param: string, value: string) => `${path}${path.includes('?') ? '&' : '?'}${encodeURIComponent(param)}=${encodeURIComponent(value)}`;

/** The kiosk's buttons now, and what waits: a plugin uninstalled (or what it needs), nothing to do there yet (no gear
 *  has a day rate), or a picked option gone. */
export function resolve(chosen: Chosen[], offers: KioskOffer[]): { shown: Shown[]; waiting: Waiting[] } {
	const shown: Shown[] = [], waiting: Waiting[] = [];
	for (const c of [...chosen].sort((a, b) => a.sort - b.sort || a.id - b.id)) {
		const o = offers.find((x) => x.plugin === c.plugin && x.key === c.mode);
		if (!o) {
			waiting.push({ id: c.id, label: `${c.plugin}: ${c.mode}`, why: 'The plugin that offered this is no longer in this build.' });
			continue;
		}
		if (!o.ready) {
			waiting.push({ id: c.id, label: o.label, why: `Install ${and(o.missing)} to use this.` });
			continue;
		}
		if (o.blocked) {
			waiting.push({ id: c.id, label: o.label, why: o.blocked });
			continue;
		}
		let href = o.path, label = o.label;
		if (o.choose) {
			const pick = o.choose.options.find((x) => x.value === c.value);
			if (!pick) {
				waiting.push({ id: c.id, label: o.label, why: `The ${o.choose.label.toLowerCase()} picked for it is gone: choose another.` });
				continue;
			}
			href = withParam(o.path, o.choose.param, pick.value);
			label = `${o.label}: ${pick.label}`;
		}
		if (shown.some((s) => s.href === href)) continue;
		shown.push({ id: c.id, plugin: o.plugin, key: o.key, label, prompt: o.prompt ?? '', icon: o.icon, href, also: o.also });
	}
	return { shown, waiting };
}

/** One button opens straight to its page; several make a start screen; none, a screen that says to ask staff. */
export const screenOf = (shown: Shown[]): 'none' | 'one' | 'many' => (shown.length === 0 ? 'none' : shown.length === 1 ? 'one' : 'many');

/** Every page a kiosk locked to its start screen also opens: each button's page and the pages it moves between. */
export const lockPaths = (shown: Shown[]): string[] => [...new Set(shown.flatMap((s) => [s.href, ...s.also]))];

/** "Storefront", "Storefront and Pricing", "A, B and C". */
export function and(names: string[]): string {
	return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
