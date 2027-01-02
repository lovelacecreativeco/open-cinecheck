// Installing a starter set (src/lib/plugin-sets.ts), from Settings → Plugins or the first-run question
// (opencinecheck.com/docs/developers/core-and-plugins, step 7): each of its plugins not yet on is installed in order, one that fails is skipped
// and named, and the set's own choices are made for the plugins this press installed, where nobody chose yet.
import type { PluginSet } from '../plugin-sets.ts';
import { pluginList, presetSettings, setEnabled } from './plugins.ts';

/**
 * Installs the plugins of a set that aren't on yet. One that fails doesn't stop the others.
 * @param set The starter set chosen.
 * @returns What was installed, what couldn't be, and the choices the set made.
 */
export async function installPluginSet(set: PluginSet, staffId: number | null): Promise<{ added: string[]; failed: string[]; chose: Array<{ plugin: string; said: string }> }> {
	const before = new Set((await pluginList()).filter((p) => p.enabled).map((p) => p.id));
	const added: string[] = [];
	const failed: string[] = [];
	for (const id of set.plugins) {
		if (before.has(id)) continue;
		try {
			if (await setEnabled(id, true, staffId)) added.push(id);
		} catch (e) {
			console.error(`[plugin set] ${id} couldn’t be installed:`, (e as Error).message);
			failed.push(id);
		}
	}
	const chose: Array<{ plugin: string; said: string }> = [];
	for (const [plugin, values] of Object.entries(set.settings ?? {})) if (added.includes(plugin)) for (const said of await presetSettings(plugin, values, staffId)) chose.push({ plugin, said });
	return { added, failed, chose };
}
