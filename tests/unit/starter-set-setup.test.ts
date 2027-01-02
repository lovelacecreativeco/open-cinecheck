// The first run's "Start with" question (opencinecheck.com/docs/developers/core-and-plugins, step 7): the basics alone installs no plugin; a
// starter set installs its plugins with its own choices, as Settings → Plugins does.
import { describe, expect, it, vi } from 'vitest';
import { openStore, useStore } from '../../src/lib/server/db';
import { pluginList, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { PLUGIN_SETS } from '../../src/lib/plugin-sets';
import { installPluginSet } from '../../src/lib/server/plugin-sets';
import { freshWhere } from '../fresh-db';

const enabled = async () => (await pluginList()).filter((p) => p.enabled).map((p) => p.id).sort();

describe('a starter set', () => {
	it('installs its plugins and its choices once; a second press installs nothing', async () => {
		useStore(await openStore(await freshWhere('cc-set-setup')));
		setPluginSource(() => PLUGINS);
		expect(await enabled()).toEqual([]);
		const school = PLUGIN_SETS.find((s) => s.id === 'school')!;
		const done = await installPluginSet(school, null);
		expect(done.failed).toEqual([]);
		expect(done.added.sort()).toEqual([...school.plugins].sort());
		expect(await enabled()).toEqual([...school.plugins].sort());
		expect(done.chose.map((c) => c.plugin)).toEqual(['productions']);
		expect((await settingsFor('productions')).approvers).toBe('instructor');
		expect(await installPluginSet(school, null)).toEqual({ added: [], failed: [], chose: [] });
	});

	it('one plugin that fails is named and the rest still go on; a choice already made is left', async () => {
		useStore(await openStore(await freshWhere('cc-set-fails')));
		const school = PLUGIN_SETS.find((s) => s.id === 'school')!;
		setPluginSource(() => PLUGINS.map((p) => (p.id === 'semesters' ? { ...p, migrations: [{ name: '001_broken', sql: 'CREATE NONSENSE' }] } : p)));
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
		const done = await installPluginSet(school, null);
		quiet.mockRestore();
		expect(done.failed).toEqual(['semesters']);
		expect(await enabled()).toEqual(school.plugins.filter((p) => p !== 'semesters').sort());
		// Productions was on already, with its own setting: a set pressed later chooses nothing for it.
		useStore(await openStore(await freshWhere('cc-set-chosen')));
		setPluginSource(() => PLUGINS);
		await setEnabled('productions', true, null);
		const was = (await settingsFor('productions')).approvers;
		expect((await installPluginSet(school, null)).chose).toEqual([]);
		expect((await settingsFor('productions')).approvers).toBe(was);
	});

	it('the setup page offers every set and the basics', async () => {
		const { load } = await import('../../src/routes/admin/setup/+page.server');
		const data = (await load()) as { sets: Array<{ id: string; line: string }> };
		expect(data.sets.map((s) => s.id)).toEqual(PLUGIN_SETS.map((s) => s.id));
		expect(data.sets.every((s) => s.line.endsWith('.'))).toBe(true);
	});
});
