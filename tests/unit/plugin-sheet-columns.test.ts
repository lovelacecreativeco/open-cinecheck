// When a plugin is installed, every field it adds to a record is a column of that record's spreadsheet: the template,
// the check and the export all carry it. Uninstalled, the columns go.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, useStore } from '../../src/lib/server/db';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { sheetExtras } from '../../src/lib/server/sheets';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

const SHEET = { model: 'models', kit_model: 'kit_models', item: 'items', borrower: 'borrowers' } as const;

describe('plugin fields in spreadsheets', () => {
	for (const p of PLUGINS.filter((x) => x.fields?.length)) {
		it(`${p.name}: each field is a column of its sheet while installed`, async () => {
			const s = await openStore(await freshWhere(`cc-sheetcols-${p.id}`));
			useStore(s);
			setPluginSource(() => PLUGINS);
			// An administrator: a field may be for those who may see what gear costs.
			await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', '2026-01-01T00:00:00.000Z')`, s);
			await setEnabled(p.id, true, null, s);
			for (const f of p.fields!)
				for (const kind of f.on) {
					const keys = (await sheetExtras(SHEET[kind], s, 1))!.cols.map((c) => c.key);
					expect(keys.includes(f.key) || keys.includes(`${p.id}_${f.key}`), `${f.key} on ${SHEET[kind]}`).toBe(true);
				}
			await setEnabled(p.id, false, null, s);
			for (const f of p.fields!) for (const kind of f.on) expect((await sheetExtras(SHEET[kind], s, 1))!.cols.map((c) => c.key)).not.toContain(f.key);
		});
	}
});
