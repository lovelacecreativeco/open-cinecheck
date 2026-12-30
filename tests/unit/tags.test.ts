// Tags (src/plugins/tags): what a tag read says, step by step, and what a phone's reading is taken for.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { enabledPlugins, recordLinks, saveSettings, scanLinks, setEnabled, setPluginSource, pluginDb } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { findByCode } from '../../src/lib/server/custody';
import { eitherKind, tapText } from '../../src/lib/tag-number';
import { counts, gearOf, sayKind, step, untagged } from '../../src/plugins/tags/tagging';
import { tags } from '../../src/plugins/tags/index';
import { codeInLink, ourLink, readTap, Taps, whyNot } from '../../src/plugins/tags/nfc';
import type { Plugin, ScannedEvent } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, item: number, other: number, kit: number;
let ctx: Parameters<typeof step>[0];
const TAG = '04:a2:2b:6a:11:5c:80', PLAIN = '04A22B6A115C80';
const codeOf = async (id: number) => (await all<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))[0].code;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-tags'));
	useStore(s);
	setPluginSource(() => [tags]);
	expect(await setEnabled('tags', true, null, s)).toBe(true);
	kit = await kitByName('Light kit B', s);
	[item, other] = await addItems(await modelId('Lens', 'Lenses', s), 2, [], null, s);
	ctx = { db: pluginDb(), core: coreFor(null) } as unknown as typeof ctx;
});

describe('one tag for one thing', () => {
	it('a second tag waits for a yes, or goes on the next label', async () => {
		const had = (await step(ctx, await gearOf(ctx, 'item', item), PLAIN)).gear!;
		const N = '04112233445566', r = await step(ctx, had, N, { one: true });
		expect(r).toMatchObject({ ok: false, wait: N, gear: { id: item } });
		expect(await findByCode(N, s)).toBeFalsy();
		// The tag it has, again: nothing to ask.
		expect(await step(ctx, had, PLAIN, { one: true })).toMatchObject({ ok: true, on: { already: true } });
		expect(await step(ctx, had, await codeOf(other), { one: true, held: N })).toMatchObject({ ok: true, gear: { id: other }, on: { already: false } });
		expect((await findByCode(N, s))?.id).toBe(other);
	});
	it('a tag that was read first waits for a label, and only a label', async () => {
		const held = 'nfc:04112233445566';
		expect(await step(ctx, null, 'NOBODY', { held })).toMatchObject({ ok: false, wait: held, gear: null });
		await step(ctx, await gearOf(ctx, 'item', other), PLAIN);
		expect(await step(ctx, null, tapText(TAG), { held })).toMatchObject({ wait: held });
		expect(await findByCode('04112233445566', s)).toBeFalsy();
		expect(await step(ctx, null, await codeOf(item), { held })).toMatchObject({ ok: true, gear: { id: item, tags: [{ kind: 'nfc' }] } });
	});
	it('what can be done about a scan is asked of every plugin: read the case, or put a new tag on something', async () => {
		const ask = async (e: Partial<ScannedEvent>, may = true) => (await scanLinks({ found: null, id: null, code: '04DEADBEEF0001', tag: null, may: () => may, ...e }, s)).map((l) => [l.label, l.href]);
		expect(await ask({ tag: 'nfc' })).toEqual([['Put this tag on something', '/admin/p/tags/add?tag=nfc%3A04DEADBEEF0001']]);
		expect(await ask({ tag: 'nfc' }, false)).toEqual([]);
		expect(await ask({})).toEqual([]);
		expect(await ask({ found: 'kit', id: kit })).toEqual([]);
		const f = new FormData();
		for (const [k, v] of Object.entries({ reader: 'keyboard', speed: '115200' })) f.set(k, v);
		await saveSettings('tags', f, null, s);
		expect(await ask({ found: 'kit', id: kit })).toEqual([['Read this case', `/admin/p/tags/read?way=look&kit=${kit}`]]);
	});
});

describe('who may', () => {
	it('someone who may not change the catalog puts no tag on and takes none off, whatever they post', async () => {
		const page = Object.entries(tags.pages!).find(([k]) => k === 'add')![1];
		const post = async (action: 'read' | 'off', may: boolean, o: Record<string, string>) => {
			const form = new FormData();
			for (const [k, v] of Object.entries(o)) form.set(k, v);
			return (await page.actions![action]({ ...ctx, form, can: () => may, url: new URL('http://x/admin/p/tags/add') } as never)) as { ok: boolean; message: string };
		};
		expect((await post('read', false, { item: String(item), code: TAG })).ok).toBe(false);
		expect(await findByCode(TAG, s)).toBeFalsy();
		expect((await post('read', true, { item: String(item), code: TAG })).ok).toBe(true);
		expect((await post('off', false, { item: String(item), tag: PLAIN })).ok).toBe(false);
		expect(await findByCode(TAG, s)).toMatchObject({ id: item });
		// Only from what it is on.
		expect((await post('off', true, { item: String(other), tag: PLAIN })).ok).toBe(false);
		expect((await post('off', true, { item: String(item), tag: PLAIN })).ok).toBe(true);
		expect(await findByCode(TAG, s)).toBeFalsy();
	});
});

describe('putting a tag on', () => {
	it('a label puts its gear in hand, the tag goes on it, and the tag then finds it however a reader writes it', async () => {
		const one = await step(ctx, null, await codeOf(item));
		expect(one).toMatchObject({ ok: true, gear: { kind: 'item', id: item, tags: [] } });
		const two = await step(ctx, one.gear, tapText(TAG));
		expect(two).toMatchObject({ ok: true, on: { already: false }, gear: { id: item, tags: [{ kind: 'nfc' }] } });
		for (const as of [TAG, PLAIN, PLAIN.toLowerCase(), '805C116A2BA204', tapText(TAG, 'https://other.example/x')]) expect((await findByCode(as, s))?.id, as).toBe(item);
		expect(await step(ctx, two.gear, tapText(TAG))).toMatchObject({ ok: true, on: { already: true } });
	});
	it('a tag on something else never moves by itself, tapped or typed; a label takes its own gear in hand', async () => {
		const a = await step(ctx, await gearOf(ctx, 'item', item), tapText(TAG));
		expect(a.ok).toBe(true);
		const had = await gearOf(ctx, 'item', other);
		for (const as of [tapText(TAG), PLAIN]) {
			const r = await step(ctx, had, as);
			expect(r.ok, as).toBe(false);
			expect(r.message).toContain('already');
			expect(r.gear?.id).toBe(other);
		}
		expect((await findByCode(PLAIN, s))?.id).toBe(item);
		expect((await step(ctx, had, await codeOf(item))).gear?.id).toBe(item);
	});
	it('a whole case has a tag of its own, and an RFID number is known by its length', async () => {
		const k = await gearOf(ctx, 'kit', kit);
		expect(await step(ctx, k, 'E28011700000020F1234ABCD')).toMatchObject({ ok: true, gear: { kind: 'kit', tags: [{ kind: 'rfid' }] } });
	});
	it('a short number’s kind is a guess a person can put right; a long one’s isn’t', async () => {
		const had = (await step(ctx, await gearOf(ctx, 'item', item), 'AABBCCDD11223344')).gear!;
		expect(had.tags).toMatchObject([{ kind: 'rfid' }]);
		const now = await sayKind(ctx, had, 'AABBCCDD11223344', 'nfc');
		expect(now).toMatchObject({ ok: true, message: 'Kept as an NFC tag.', gear: { tags: [{ code: 'AABBCCDD11223344', kind: 'nfc' }] } });
		expect((await sayKind(ctx, now.gear!, 'AABBCCDD11223355', 'rfid')).ok).toBe(false);
		// A phone's seven bytes are never an RFID number, and a long one always is.
		expect(['AABBCCDD', 'AABBCCDD11223344', '04A22B6A115C80', 'E28011700000020F1234ABCD'].map(eitherKind)).toEqual([true, true, false, false]);
	});
	it('a long number kept as a plain code is asked about, and reading it as a tag settles it', async () => {
		const N = '301400000000000000001234', ctx = { db: pluginDb(), core: coreFor(null) };
		await ctx.core.addCode!({ itemId: item }, N, '');
		const had = (await gearOf(ctx, 'item', item))!;
		expect(had).toMatchObject({ tags: [], maybe: [{ code: N }] });
		expect(await step(ctx, had, N)).toMatchObject({ ok: true, gear: { tags: [{ code: N, kind: 'rfid' }], maybe: [] } });
		await ctx.core.addCode!({ itemId: other }, '301400000000000000001235', '');
		expect(await sayKind(ctx, (await gearOf(ctx, 'item', other))!, '301400000000000000001235', 'rfid')).toMatchObject({ ok: true, gear: { tags: [{ kind: 'rfid' }] } });
		// A shop's barcode is never asked about.
		await ctx.core.addCode!({ itemId: other }, '50123456789000', '');
		expect((await gearOf(ctx, 'item', other))!.maybe).toEqual([]);
	});
	it('a printed barcode read at the desk isn’t taken for a tag, unless a person says it is one', async () => {
		const ctx = { db: pluginDb(), core: coreFor(null) }, had = (await gearOf(ctx, 'item', item))!;
		for (const printed of ['012345678905', '00012345678905', '96385074']) expect(await step(ctx, had, printed), printed).toMatchObject({ ok: false, message: expect.stringContaining('printed barcode') });
		expect((await gearOf(ctx, 'item', item))!.tags).toEqual([]);
		expect(await step(ctx, had, 'nfc:00012345678905')).toMatchObject({ ok: true, gear: { tags: [{ code: '00012345678905', kind: 'nfc' }] } });
		for (const tag of ['04112233445566', '2712847316', 'E2801170AAAA020F00004001']) expect((await step(ctx, had, tag)).ok, tag).toBe(true);
	});
	it('nothing in hand: an unknown tag asks for the label first, and a typed word that is no tag goes on nothing', async () => {
		expect((await step(ctx, null, tapText(TAG))).message).toContain('Scan the label');
		const had = await gearOf(ctx, 'item', item);
		expect((await step(ctx, had, 'NOBODY')).ok).toBe(false);
		expect((await step(ctx, had, '  ')).ok).toBe(false);
		// A phone or card that makes up a number each time is no tag.
		expect((await step(ctx, had, tapText('08:11:22:33'))).ok).toBe(false);
		expect((await gearOf(ctx, 'item', item))!.tags).toEqual([]);
	});
	it('a link on a tag names its gear, and the tag is put on only by a second tap', async () => {
		const r = await step(ctx, null, tapText(TAG, `https://gear.example.org/g/${await codeOf(item)}`));
		expect(r).toMatchObject({ ok: true, gear: { id: item, tags: [] } });
		expect((await step(ctx, r.gear, tapText(TAG))).on).toEqual({ code: expect.any(String), already: false });
	});
	it('counts what has none, a chunk at a time', async () => {
		await step(ctx, await gearOf(ctx, 'item', item), tapText(TAG));
		expect(await counts(ctx.db)).toEqual({ items: 2, kits: 1, taggedItems: 1, taggedKits: 0, rfidItems: 0 });
		await step(ctx, await gearOf(ctx, 'item', other), 'E28011700000020F1234ABCD');
		expect(await counts(ctx.db)).toMatchObject({ taggedItems: 2, rfidItems: 1 });
		await ctx.core.removeCode!({ itemId: other }, 'E28011700000020F1234ABCD');
		expect((await untagged(ctx.db, 'item', 25)).rows.map((r) => r.id)).toEqual([other]);
		expect(await untagged(ctx.db, 'kit', 0)).toEqual({ total: 1, rows: [] });
	});
});

describe('what a phone reads', () => {
	const url = (u: string) => ({ recordType: 'url', data: new DataView(new TextEncoder().encode(u).buffer) });
	it('the number, the first link, and whether anything is written', () => {
		expect(readTap({ serialNumber: TAG, message: { records: [] } })).toEqual({ number: TAG, link: '', empty: true });
		expect(readTap({ message: { records: [{ recordType: 'text' }, url('https://a.example/g/K7QM4X')] } })).toEqual({ number: '', link: 'https://a.example/g/K7QM4X', empty: false });
		expect(readTap({ serialNumber: TAG, message: { records: [{ recordType: 'empty' }] } }).empty).toBe(true);
	});
	it('only a link of the kind this app writes is written over without asking', () => {
		expect(ourLink('https://gear.example.org/g/K7QM4X')).toBe(true);
		for (const no of ['https://gear.example.org/', 'https://gear.example.org/g/', 'https://gear.example.org/x/g/K7', 'tel:123', 'https://gear.example.org/g/a/b', '']) expect(ourLink(no), no).toBe(false);
		expect(codeInLink('https://gear.example.org/g/K7QM4X')).toBe('K7QM4X');
	});
	it('says why a device can’t, for each kind of device', () => {
		expect(whyNot('Mozilla/5.0 (iPhone)', true)).toContain('iPhone');
		expect(whyNot('Mozilla/5.0 (Linux; Android 16)', false)).toContain('https');
		expect(whyNot('Mozilla/5.0 (Linux; Android 16)', true)).toContain('Chrome');
		expect(whyNot('Mozilla/5.0 (Windows NT 10.0)', true)).toContain('USB reader');
	});
	it('a phone resting on a tag counts once, the tag being written isn’t a tap, and stopping stops', async () => {
		let made: Fake | undefined;
		class Fake extends EventTarget {
			signal?: AbortSignal;
			wrote: string[] = [];
			// eslint-disable-next-line @typescript-eslint/no-this-alias -- the test speaks to the reader the page made
			constructor() { super(); made = this; }
			async scan(o: { signal: AbortSignal }) { this.signal = o.signal; }
			async write(m: { records: Array<{ data: string }> }) { this.touch(TAG); this.wrote.push(m.records[0].data); }
			touch(n: string) { this.dispatchEvent(Object.assign(new Event('reading'), { serialNumber: n, message: { records: [] } })); }
		}
		const g = globalThis as unknown as Record<string, unknown>;
		g.NDEFReader = Fake;
		try {
			const got: string[] = [], taps = new Taps();
			expect(await taps.start((t) => got.push(t.number), () => {})).toBeNull();
			made!.touch(TAG); made!.touch(TAG); made!.touch('04:01:02:03');
			expect(got).toEqual([TAG, '04:01:02:03']);
			expect(await taps.write('https://x.example/g/A')).toBeNull();
			expect(made!.wrote).toEqual(['https://x.example/g/A']);
			expect(got).toHaveLength(2);
			taps.stop();
			made!.touch('04:09:09:09');
			expect(got).toHaveLength(2);
			expect(made!.signal!.aborted).toBe(true);
		} finally {
			delete g.NDEFReader;
		}
	});
});

describe('a plugin made up here adds its own way to scan and its own button', () => {
	it('both show while it is installed, and only then, with the core knowing neither', async () => {
		const scale: Plugin = { id: 'scale', name: 'Scale', description: 'Weighs a case.', version: 1, migrations: [], scanWay: 'Weigh it', hooks: { recordLinks: (_ctx, e) => [{ label: `Weigh ${e.kind} ${e.id}`, href: '/p/scale' }] } };
		setPluginSource(() => [tags, scale]);
		const links = async () => (await recordLinks({ kind: 'item', id: item, code: 'X' }, s)).map((l) => l.label);
		expect(await links()).toEqual(['Add a tag']);
		await setEnabled('scale', true, null, s);
		expect(await links()).toEqual(expect.arrayContaining(['Add a tag', `Weigh item ${item}`]));
		expect((await enabledPlugins(s)).flatMap((p) => p.plugin.scanWay ?? [])).toEqual(expect.arrayContaining(['Tap tags', 'Weigh it']));
		await setEnabled('tags', false, null, s);
		expect(await links()).toEqual([`Weigh item ${item}`]);
	});
});
