// The print list: what joins it by itself, what printing takes off, putting a jammed sheet back, and the audits' old queue.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { labelsForIds } from '../../src/lib/server/label-data';
import { BACK_DAYS, dropLabels, labelCount, labelsPrinted, labelsWaiting, printedLately, putBack, queueLabels } from '../../src/lib/server/label-queue';
import { makeGearSample } from '../../src/lib/server/sample';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setEnabled, setPluginSource, pluginDb } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { audits } from '../../src/plugins/audits/index';

let s: Store, cam: number;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-label-queue'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	cam = await modelId('Camera', 'Cameras', s);
});
afterEach(async () => { useStore(undefined as never); await s.close(); });
const codes = async () => (await labelsWaiting(1000, s)).map((l) => l.code).sort();
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;

describe('the print list', () => {
	it('new gear joins it, and printing takes off exactly what was printed', async () => {
		const [a, b] = await addItems(cam, 2, [], null, s), kit = await kitByName('Kit 1', s);
		expect(await labelCount(s)).toEqual({ waiting: 3, fresh: 3 });
		expect((await labelsWaiting(1000, s)).map((l) => l.kind)).toEqual(['kit', 'item', 'item']);
		expect(await labelsPrinted([await codeOf(a)], new Date(), s)).toBe(1);
		expect(await codes()).toEqual([await codeOf(b), (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code].sort());
		expect(await labelsPrinted([await codeOf(a)], new Date(), s), 'a second print of the same label').toBe(0);
	});

	it('one waiting already stays as it is; one printed before waits again', async () => {
		const [a] = await addItems(cam, 1, [], null, s);
		expect(await queueLabels({ items: [a, a] }, null, s)).toBe(0);
		expect((await labelsWaiting(10, s))[0].why).toBe('new');
		await labelsPrinted([await codeOf(a)], new Date(), s);
		expect(await queueLabels({ items: [a] }, null, s)).toBe(1);
		expect((await labelsWaiting(10, s))[0].why).toBe('worn');
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM label_queue`, s))!.n)).toBe(1);
	});

	it('retired and lost gear is neither put on nor listed, and deleted gear leaves', async () => {
		const [a, b, c] = await addItems(cam, 3, [], null, s);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${a}`, s);
		expect(await labelCount(s)).toEqual({ waiting: 2, fresh: 2 });
		expect(await codes()).toEqual([await codeOf(b), await codeOf(c)].sort());
		await dropLabels('all', null, s);
		expect(await queueLabels({ items: [a, b, 9999] }, null, s)).toBe(1);
		await run(sql`DELETE FROM items WHERE id = ${b}`, s);
		expect((await all(sql`SELECT * FROM label_queue`, s)).length).toBe(0);
	});

	it('a jammed sheet goes back whole, and only that sheet', async () => {
		const [a, b] = await addItems(cam, 2, [], null, s), now = new Date('2026-12-26T10:00:00Z'), later = new Date('2026-12-26T11:00:00Z');
		await labelsPrinted([await codeOf(a)], now, s);
		await labelsPrinted([await codeOf(b)], later, s);
		expect(await printedLately(later, s)).toEqual([{ at: later.toISOString(), n: 1 }, { at: now.toISOString(), n: 1 }]);
		expect(await putBack(now.toISOString(), s)).toBe(1);
		expect(await codes()).toEqual([await codeOf(a)]);
		expect(await printedLately(new Date(later.getTime() + (BACK_DAYS + 1) * 86400_000), s)).toEqual([]);
	});

	it('made-up sample gear is not on it', async () => {
		await makeGearSample('school', null, new Date(), s);
		expect((await labelCount(s)).waiting).toBe(0);
	});

	it('a plugin’s own print takes labels off, and one printed elsewhere can be told', async () => {
		const [a, b] = await addItems(cam, 2, [], null, s), core = coreFor(1, s);
		const r = await core.labelsPdf({ items: [a] });
		expect(r.ok).toBe(true);
		expect(await codes()).toEqual([await codeOf(b)]);
		expect(await core.labelsPrinted!([(await codeOf(b)).toLowerCase()])).toBe(1);
		expect(await core.labelQueue!()).toEqual([]);
		expect((await labelsForIds([a], [], s)).length).toBe(1);
	});

	it('what waited in the audits plugin’s own queue joins the list, once', async () => {
		const [a, b, c] = await addItems(cam, 3, [], null, s);
		await dropLabels({ items: [a, b] }, null, s);
		await labelsPrinted([await codeOf(c)], new Date(), s);
		setPluginSource(() => PLUGINS.map((p) => (p.id === 'audits' ? { ...audits, migrations: audits.migrations.slice(0, 2) } : p)));
		await setEnabled('audits', true, null, s);
		for (const [id, printed] of [[a, null], [b, '2026-12-02T00:00:00Z']] as const) await run(sql`INSERT INTO p_audits_queue (item_id, queued_at, queued_by, printed_at) VALUES (${id}, '2026-12-01T00:00:00Z', 1, ${printed})`, s);
		await setEnabled('audits', false, null, s);
		setPluginSource(() => PLUGINS);
		await setEnabled('audits', true, null, s);
		expect((await labelsWaiting(10, s)).map((l) => [l.id, l.why, l.added_at])).toEqual([[a, 'worn', '2026-12-01T00:00:00Z']]);
		expect((await pluginDb(s).all(`SELECT 1 AS x FROM p_audits_queue WHERE printed_at IS NULL`)).length).toBe(0);
	});
});
