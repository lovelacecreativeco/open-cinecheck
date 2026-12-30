// The helper against a real model, run only on purpose:
//   LIVE_MODEL_URL=http://localhost:11434/v1 LIVE_MODEL=llama3.2:3b npx vitest run tests/unit/assistant-live.test.ts
// Each request goes through the page's own Draft action and the draft page is read back, the way staff see it:
// the person chosen, the pickup and return in the boxes, the gear and how many. Prints what the model took.
import { beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { enabledPlugins, pluginDb, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { assistant } from '../../src/plugins/assistant/index';
import type { Block, FieldBlock, PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const url = process.env.LIVE_MODEL_URL;
const model = process.env.LIVE_MODEL;
const zone = 'America/Los_Angeles';
const now = new Date('2026-12-05T17:00:00Z'); // Saturday 9 AM, Los Angeles

let s: Store;
const ids: Record<string, number> = {};
const people: Record<string, number> = {};
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};
async function ctx(url2 = 'http://x/p/assistant'): Promise<PageContext> {
	const settings = (await enabledPlugins(s)).find((p) => p.plugin.id === 'assistant')!.settings;
	return { db: pluginDb(s), url: new URL(url2), settings, staffId: 1, staffRole: 'staff', terms: { borrower: 'student', booking: 'checkout' }, zone, now, core: coreFor(1, s) };
}

/** Draft a request with the real model, then read the draft page's form the way staff see it. */
async function draft(request: string) {
	const t0 = Date.now();
	const r = (await assistant.pages![''].actions!.draft({ ...(await ctx()), form: form({ request }) })) as { redirect?: string; message?: string };
	const ms = Date.now() - t0;
	expect(r.redirect, r.message).toMatch(/draft\?id=\d+/);
	const page = (await assistant.pages!.draft.load!(await ctx(`http://x${r.redirect}`))) as { blocks: Block[] };
	const f = page.blocks.find((b) => b.type === 'form' && b.action === 'book') as Extract<Block, { type: 'form' }>;
	const val = (n: string) => f.fields.find((x: FieldBlock) => x.name === n)?.value;
	const qty = Object.fromEntries(f.fields.filter((x) => x.name.startsWith('q_m')).map((x) => [Number(x.name.slice(3)), Number(x.value)]));
	const out = { ms, borrower: Number(val('borrower')) || null, pickup: String(val('pickup') ?? ''), ret: String(val('return') ?? ''), qty, check: (page.blocks.find((b) => b.type === 'notice' && b.title.startsWith('Check it against what was asked')) as { items?: string[] } | undefined)?.items ?? [] };
	console.log(`${model} ${ms} ms: ${request}\n  ${JSON.stringify(out)}`);
	return out;
}

describe.skipIf(!url || !model)('a real model, through the draft page', () => {
	beforeAll(async () => {
		process.env.SECRET_KEY = 'test-secret-key-0123456789';
		s = await openStore(await freshWhere('cc-live'));
		useStore(s);
		setPluginSource(() => [assistant]);
		const at = new Date().toISOString();
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Rivera', 'sam@example.org', 'x', 'admin', ${at})`, s);
		for (const [k, name, group] of [['tripod', 'Tripod', 'Grip'], ['camcorder', 'Camcorder', 'Cameras'], ['stand', 'Light stand', 'Lighting'], ['mic', 'Shotgun microphone', 'Sound'], ['rec', 'Handheld recorder', 'Sound']]) {
			ids[k] = await modelId(name, group, s);
			await addItems(ids[k], 3, [], null, s);
		}
		for (const name of ['Ada Park', 'Grace Lee', 'Jun Ito', 'Mia Chen']) people[name] = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${name.split(' ')[0].toLowerCase() + '@example.org'}, ${at})`, s)).lastInsertRowid);
		await setEnabled('assistant', true, 1, s);
		expect((await saveSettings('assistant', form({ endpoint: url!, model: model!, timeout_s: '170', pickup_default: '10:00', return_default: '16:00' }), 1, s)).ok).toBe(true);
	});

	it('the moment’s sentence: Ada, a tripod, Thursday to Saturday', { timeout: 200_000 }, async () => {
		const d = await draft('Ada needs a tripod Thursday to Saturday');
		expect(d.borrower).toBe(people['Ada Park']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-10T10:00', '2026-12-12T16:00']);
		expect(d.qty[ids.tripod]).toBe(1);
		expect(d.check).toContain('No pickup time was said, so it’s set at 10 AM.');
	});

	it('a first name, a count and times: Grace, two tripods, Tuesday 9am till Friday 3pm', { timeout: 200_000 }, async () => {
		const d = await draft('Grace wants two tripods next Tuesday 9am till Friday 3pm');
		expect(d.borrower).toBe(people['Grace Lee']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-08T09:00', '2026-12-11T15:00']);
		expect(d.qty[ids.tripod]).toBe(2);
	});

	it('a casual one: ada park, a camcorder and 2 light stands, monday morning to wednesday by 4', { timeout: 200_000 }, async () => {
		const d = await draft('hey can ada park grab a camcorder and 2 light stands on monday morning, back wednesday by 4');
		expect(d.borrower).toBe(people['Ada Park']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-07T09:00', '2026-12-09T16:00']);
		expect(d.qty[ids.camcorder]).toBe(1);
		expect(d.qty[ids.stand]).toBe(2);
		expect(d.check.some((c) => c.startsWith('Not in the catalog'))).toBe(false);
	});

	// Sentences a person typed: calendar dates, a length, the weekend, "till", and a thing by another name.
	it('calendar dates: Grace, a tripod, 12/14 to 12/16', { timeout: 200_000 }, async () => {
		const d = await draft('Grace needs a tripod 12/14 to 12/16');
		expect(d.borrower).toBe(people['Grace Lee']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-14T10:00', '2026-12-16T16:00']);
		expect(d.qty[ids.tripod]).toBe(1);
	});

	it('month names: three tripods from Dec 14 to Dec 16', { timeout: 200_000 }, async () => {
		const d = await draft('can Grace Lee borrow three tripods from Dec 14 to Dec 16');
		expect(d.borrower).toBe(people['Grace Lee']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-14T10:00', '2026-12-16T16:00']);
		expect(d.qty[ids.tripod]).toBe(3);
		expect(d.check.some((c) => c.startsWith('Not in the catalog'))).toBe(false);
	});

	it('a length: Jun, a tripod for 3 days starting Tuesday', { timeout: 200_000 }, async () => {
		const d = await draft('Jun needs a tripod for 3 days starting Tuesday');
		expect(d.borrower).toBe(people['Jun Ito']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-08T10:00', '2026-12-11T10:00']);
	});

	it('the weekend: Mia, a camcorder this weekend (asked on a Saturday morning)', { timeout: 200_000 }, async () => {
		const d = await draft('Mia wants a camcorder this weekend');
		expect(d.borrower).toBe(people['Mia Chen']);
		expect([d.pickup, d.ret]).toEqual(['2026-12-05T10:00', '2026-12-06T16:00']);
		expect(d.qty[ids.camcorder]).toBe(1);
	});

	it('someone not on the list and a thing by another name: Zed, a boom mic, today till 5', { timeout: 200_000 }, async () => {
		const d = await draft('Zed needs a boom mic today till 5');
		expect(d.borrower).toBeNull();
		expect([d.pickup, d.ret]).toEqual(['2026-12-05T10:00', '2026-12-05T17:00']);
		expect(d.check[0]).toBe('Student: nobody called “Zed” is on the list. Choose them below, or add them first.');
		// Whatever the model picked for "boom mic", a match that shares no word with it says to check it.
		for (const line of d.check.filter((c) => c.includes(' × '))) expect(line.includes('microphone') || line.includes('check this one')).toBe(true);
	});
});
