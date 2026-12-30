// How long a 20,000-row Items check takes when rows match by serial (no code), on a fresh database.
//   BENCH=1 npx vitest run tests/unit/bench-serial-check.test.ts
import { describe, expect, it } from 'vitest';
import { openStore, useStore } from '../../src/lib/server/db';
import { applySheet, checkSheet } from '../../src/lib/server/sheets';
import { freshWhere } from '../fresh-db';

describe.skipIf(!process.env.BENCH)('bench', () => {
	it('20,000 rows by serial', async () => {
		const s = await openStore(await freshWhere('cc-bench'));
		useStore(s);
		const rows = Array.from({ length: 20_000 }, (_, i) => `Camera ${i % 50},SN-${i}`);
		const text = ['model,serial', ...rows].join('\n');
		const p = await checkSheet('items', text, null, new Date(), s);
		await applySheet('items', text, p.print, null, new Date(), s);
		const again = ['model,serial,notes', ...rows.map((r) => `${r},checked`)].join('\n');
		const t = Date.now();
		const plan = await checkSheet('items', again, null, new Date(), s);
		const ms = Date.now() - t;
		expect(ms, `check by serial took ${ms} ms`).toBeLessThan(5000);
		expect(plan.changed).toBe(20_000);
	}, 600_000);
});
