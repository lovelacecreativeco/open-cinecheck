import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { expect, it } from 'vitest';
import type { Plugin } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { all, openStore, run } from '../../src/lib/server/db';
import { uploadProblems } from '../../src/lib/server/plugin-uploads';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { freshWhere } from '../fresh-db';

// The plugin printed whole in src/lib/plugin-api.md is run as printed: whoever copies it gets one that works.
it('the plugin in the guide uploads, counts a booking once and refuses the checkout after three', async () => {
	const code = /```js\n(export default \{\n {2}id: 'late-returns'[\s\S]*?)\n```/.exec(readFileSync('src/lib/plugin-api.md', 'utf8').replace(/\r\n/g, '\n'))![1];
	const plugin = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)).default as Plugin;
	expect(uploadProblems(plugin, [])).toEqual([]);

	const s = await openStore(await freshWhere('guide_example'));
	setPluginSource(() => [plugin]);
	const HOUR = 3_600_000, now = Date.now();
	const model = await modelId('Camcorder', 'Cameras', s);
	await addItems(model, 2, [], null, s);
	const codes = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
	const ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date(now).toISOString()})`, s)).lastInsertRowid);
	const book = async () => {
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(now + HOUR), returnAt: new Date(now + 24 * HOUR), lines: [{ target: { modelId: model }, qty: 2 }], staffId: null }, s);
		if (!b.ok) throw new Error(b.problems[0].message);
		return b.id;
	};
	await setEnabled('late-returns', true, null, s);

	for (let i = 0; i < 3; i++) {
		const id = await book();
		for (const c of codes) expect(await scanOut(id, c, null, new Date(now + HOUR), s)).toMatchObject({ ok: true });
		for (const c of codes) expect(await scanIn(c, null, { now: new Date(now + 30 * HOUR) }, s)).toMatchObject({ ok: true });
	}
	const late = async () => (await all(sql`SELECT booking_id FROM p_late_returns_late`, s)).length;
	expect(await late()).toBe(3);

	// Scanned a day late, but recorded as back in time: that is no late return.
	const kept = await book();
	for (const c of codes) expect(await scanOut(kept, c, null, new Date(now + HOUR), s)).toMatchObject({ ok: false });
	await run(sql`DELETE FROM p_late_returns_late WHERE booking_id = (SELECT max(booking_id) FROM p_late_returns_late)`, s);
	for (const c of codes) expect(await scanOut(kept, c, null, new Date(now + HOUR), s)).toMatchObject({ ok: true });
	for (const c of codes) expect(await scanIn(c, null, { now: new Date(now + 48 * HOUR), earlier: { at: new Date(now + 20 * HOUR), why: 'drop_off' } }, s)).toMatchObject({ ok: true });
	expect(await late()).toBe(2);
	await run(sql`INSERT INTO p_late_returns_late (booking_id, borrower_id, at) VALUES (${kept}, ${ada}, ${new Date(now).toISOString()})`, s);

	const next = await book();
	const refused = await scanOut(next, codes[0], null, new Date(now + HOUR), s);
	expect(refused.ok).toBe(false);
	expect(refused.message).toContain('Ada Park was late 3 times in 30 days.');

	await setEnabled('late-returns', false, null, s);
	expect(await scanOut(next, codes[0], null, new Date(now + HOUR), s)).toMatchObject({ ok: true });
});
