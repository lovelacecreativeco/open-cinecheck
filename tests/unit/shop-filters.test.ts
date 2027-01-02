// The shop's search and filters, and what a visitor is told when the number free is kept back (src/plugins/storefront).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, pluginList, saveSettings, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { answered } from '../../src/lib/api-kit';
import { addCustomField } from '../../src/lib/server/custom-fields';
import { bands, fieldParam, isFilter, narrow, narrowed, plainOf, readAsked, type Thing } from '../../src/plugins/storefront/filters';
import { pricing } from '../../src/plugins/pricing/index';
import { storefront } from '../../src/plugins/storefront/index';
import type { PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const thing = (name: string, kind: string, brand: string, dollars: number | null): Thing => ({ key: name, name, words: plainOf(`${name} ${kind} ${brand}`), dayCents: dollars === null ? null : dollars * 100, says: { kind: [kind], f_brand: brand ? [brand] : [] } });
const GEAR = [thing('Alexa', 'Cameras', 'Arri', 900), thing('FX3', 'Cameras', 'Sony', 120), thing('SkyPanel', 'Lights', 'Arri', 150), thing('Cable', 'Power', '', 5), thing('Écran', 'Lights', 'Sony', null)];
const LABELS = { kind: 'Kind', f_brand: 'Brand' };
const ask = (q: string) => narrow(GEAR, readAsked(new URLSearchParams(q)), LABELS, 'USD');
const names = (q: string) => ask(q).found.map((t) => t.name);

describe('narrowing the shop', () => {
	it('words, kinds, brands and prices: any of one filter, all of several', () => {
		expect(names('')).toHaveLength(5);
		expect(names('q=ARRI+cam')).toEqual(['Alexa']);
		expect(names('q=ecran')).toEqual(['Écran']);
		expect(names('kind=Cameras&kind=Power')).toEqual(['Alexa', 'FX3', 'Cable']);
		expect(names('kind=Cameras&f_brand=Arri')).toEqual(['Alexa']);
		// The top of a band isn't in it, and what has no price is in none.
		expect(names('price=120-150')).toEqual(['FX3']);
		expect(names('price=0-10&price=500-')).toEqual(['Alexa', 'Cable']);
		expect(names('kind=Nothing')).toEqual([]);
	});
	it('a number beside a choice is what pressing it would leave', () => {
		for (const q of ['', 'kind=Cameras', 'f_brand=Arri', 'q=s&kind=Lights', 'price=0-10&f_brand=Sony']) for (const f of ask(q).filters) for (const o of f.options) {
			const only = new URLSearchParams(q);
			only.delete(f.name);
			only.append(f.name, o.value);
			expect(names(String(only)).length, `${q} + ${f.name}=${o.value}`).toBe(o.n);
		}
		// The choices hold still: the same ones, in the same order, whatever is asked for.
		const order = (q: string) => ask(q).filters.find((f) => f.name === 'kind')!.options.map((o) => o.value);
		expect(order('f_brand=Arri')).toEqual(order(''));
	});
	it('by price, and what has none comes last', () => {
		expect(names('sort=low')).toEqual(['Cable', 'FX3', 'SkyPanel', 'Alexa', 'Écran']);
		expect(names('sort=high')).toEqual(['Alexa', 'SkyPanel', 'FX3', 'Cable', 'Écran']);
		// With no prices to see there is no band and no such order.
		const none = narrow(GEAR, readAsked(new URLSearchParams('sort=low&price=0-10')), LABELS, null);
		expect(none.found).toHaveLength(5);
		expect(none.filters.map((f) => f.name)).toEqual(['kind', 'f_brand']);
	});
	it('bands hold every price once', () => {
		for (const cents of [[500, 12_000, 15_000, 90_000], [1, 2, 3, 4, 5].map((n) => n * 1000), Array.from({ length: 40 }, (_, i) => 99 + i * i * 37)]) {
			const all = bands(cents);
			expect(all.length).toBeGreaterThan(1);
			expect(all.length).toBeLessThanOrEqual(4);
			for (const c of cents) expect(all.filter((v) => { const [a, b] = v.split('-'); return c >= Number(a) * 100 && (!b || c < Number(b) * 100); }), `${c} in ${all}`).toHaveLength(1);
		}
		expect(bands([500, 500, 500, 500])).toEqual([]);
		expect(bands([500, 900])).toEqual([]);
	});
	it('an address made up by somebody asks for nothing', () => {
		const a = readAsked(new URLSearchParams('price=9-1&price=x&sort=evil&free=yes&__proto__=x&from=2027-01-01&kind='));
		expect(a).toEqual({ q: '', pick: {}, free: false, sort: '' });
		expect(narrowed(a)).toBe(false);
		expect(narrowed(readAsked(new URLSearchParams('sort=low')))).toBe(false);
		expect(readAsked(new URLSearchParams(Array.from({ length: 90 }, (_, i) => ['kind', String(i)]))).pick.kind).toHaveLength(30);
		expect(fieldParam('f_custom__mount')).toBe('f_mount');
		expect(['q', 'kind', 'f_mount'].every(isFilter)).toBe(true);
		expect(isFilter('from')).toBe(false);
	});
});

const NOW = new Date('2027-03-01T18:00:00Z'), DATES = 'from=2027-03-09&to=2027-03-11';
async function shop(name: string, set: Record<string, string> = {}) {
	const s = await openStore(await freshWhere(`filters-${name}`)), db = pluginDb(s), jar = new Map<string, string>();
	setPluginSource(() => [pricing, storefront]);
	for (const id of ['pricing', 'storefront']) await setEnabled(id, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
	const cam = await modelId('Cinema Camera', 'Cameras', s), light = await modelId('Soft Light', 'Lights', s);
	await addItems(cam, 3, [], null, s);
	await addItems(light, 5, [], null, s);
	for (const [plugin, field, value] of [['pricing', 'day_rate', '4500'], ['storefront', 'online', '1']])
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT ${plugin}, ${field}, 'model', id, created_at, ${value} FROM models`, s);
	const keep = async (fields: Record<string, string>) => {
		const f = new FormData();
		for (const [k, v] of Object.entries({ ...(await settingsFor('storefront', s)), ...fields })) for (const x of k === 'filters' ? String(v).split(',') : [v === true ? 'yes' : v]) if (x !== false && x !== '') f.append(k, String(x));
		return saveSettings('storefront', f, null, s);
	};
	if (Object.keys(set).length) await keep(set);
	const ctx = async (key: string, q = '', rest = ''): Promise<PublicContext> => ({
		db, core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/${key}?${q}`), rest, now: NOW, zone: 'UTC', terms: {}, program: 'Lumen',
		cookies: { get: (n) => jar.get(n) ?? null, set: (n, v) => void jar.set(n, v), delete: (n) => void jar.delete(n) }
	});
	const look = async (key: 'shop' | 'cart', q = DATES, rest = '') => (await storefront.public![key].load(await ctx(key, q, rest))) as Record<string, any>;
	const act = async (key: 'shop' | 'cart', action: string, fields: Record<string, string>, rest = '') => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		return (await storefront.public![key].actions![action]({ ...(await ctx(key, '', rest)), form })) as Record<string, any>;
	};
	const api = async (q: string, site?: string) => (await answered(async () => storefront.apiRoutes![0].run({ db, core: coreFor(null, s), settings: await settingsFor('storefront', s), now: NOW, staffId: null, zone: 'UTC', program: 'Lumen', origin: 'https://rent.example.com' }, { id: null, query: new URLSearchParams(q), body: '', headers: {}, ...(site ? { site: { origin: site, origins: [site] } } : {}) } as never))) as { status: number; json: any };
	return { s, cam, light, keep, look, act, api };
}
/** A field of the program's own on models, with what each says. */
async function own(t: Awaited<ReturnType<typeof shop>>, label: string, says: Record<number, string>) {
	const key = label.toLowerCase();
	expect(await addCustomField({ entity: 'model', label, type: 'text', choices: '', hint: '', listColumn: false }, null, t.s)).toMatchObject({ ok: true });
	for (const [id, v] of Object.entries(says)) expect(await coreFor(null, t.s).setField!('model', Number(id), `f_custom__${key}`, v)).toEqual({ ok: true });
	return `f_custom__${key}`;
}

describe('filters by the program’s own fields', () => {
	it('a field ticked in the settings is a filter on the page and in the API, and one that is gone is passed over', async () => {
		const t = await shop('fields'), mount = await own(t, 'Mount', { [t.cam]: 'PL' });
		expect((await t.look('shop')).filters.map((f: any) => f.name)).toEqual(['kind']);
		expect((await pluginList(t.s)).find((p) => p.id === 'storefront')!.fields.find((f: { key: string }) => f.key === 'filters')!.options).toEqual([{ value: mount, label: 'Mount' }]);
		expect(await t.keep({ filters: `${mount},<script>` })).toMatchObject({ ok: false });
		await t.keep({ filters: `${mount},f_custom__gone` });
		expect((await settingsFor('storefront', t.s)).filters).toBe(`${mount},f_custom__gone`);
		await coreFor(null, t.s).setField!('model', t.light, mount, 'None');
		const list = await t.look('shop', `${DATES}&f_mount=PL`);
		expect(list.items.map((i: any) => i.name)).toEqual(['Cinema Camera']);
		expect(list.filters.find((f: any) => f.name === 'f_mount')).toMatchObject({ label: 'Mount', options: [{ value: 'None', n: 1, on: false }, { value: 'PL', n: 1, on: true }] });
		expect((await t.api('detail=f_mount:PL')).json.data.map((i: any) => i.name)).toEqual(['Cinema Camera']);
		expect((await t.api('category=Lights')).json.data.map((i: any) => i.name)).toEqual(['Soft Light']);
		expect((await t.api('')).json.data[0].details).toEqual([{ key: 'f_mount', label: 'Mount', value: 'PL' }]);
	});
	it('many records’ fields in one question, and only what was asked for', async () => {
		const t = await shop('values'), mount = await own(t, 'Mount', { [t.cam]: 'PL' }), core = coreFor(null, t.s);
		expect(await core.fieldValues!('model', [t.cam, t.light, 999], [mount])).toMatchObject({ [t.cam]: { [mount]: 'PL' } });
		expect((await core.fieldValues!('model', [t.light], [mount]))[t.light] ?? {}).toEqual({});
		expect(await core.fieldValues!('model', [t.cam], ['f_custom__nothing'])).toEqual({});
	});
});

describe('the number free, kept back', () => {
	it('no page, answer or order says it, and asking for too many is refused in words', async () => {
		const t = await shop('hidden', { show_counts: '' });
		expect((await settingsFor('storefront', t.s)).show_counts).toBe(false);
		const list = await t.look('shop');
		expect(list.counts).toBe(false);
		// One is free, or none: which is all that leaves the server.
		expect(list.items.map((i: any) => i.free)).toEqual([1, 1]);
		expect((await t.look('shop', DATES, `m${t.cam}-cinema-camera`)).free).toBe(1);
		const no = await t.act('shop', 'add', { target: `m${t.cam}`, qty: '4', from: '2027-03-09', to: '2027-03-11' });
		expect(no).toMatchObject({ ok: false, message: 'There aren’t that many of Cinema Camera free for these dates.', errors: { qty: 'Ask for fewer, or try other dates.' } });
		expect(await t.act('shop', 'add', { target: `m${t.cam}`, qty: '2', from: '2027-03-09', to: '2027-03-11' })).toMatchObject({ ok: true });
		const more = await t.act('shop', 'add', { target: `m${t.cam}`, qty: '2', from: '2027-03-09', to: '2027-03-11' });
		expect(more.ok).toBe(false);
		await t.act('cart', 'update', { target: `m${t.cam}`, qty: '50' });
		const cart = await t.look('cart', '');
		expect(cart.canCheckout).toBe(false);
		const tried = await t.act('cart', 'checkout', { name: 'Ada Park', email: 'ada@example.com', insurance: 'waiver' }, 'checkout');
		expect(tried.ok).not.toBe(true);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, t.s))!.n).toBe(0);
		for (const said of [list, no, more, cart, tried]) expect(JSON.stringify(said)).not.toMatch(/\b3 (free|of|or fewer)|[Oo]nly \d|"free":(2|3|4|5)\b/);
	});
	it('a website’s key is told yes or no, and staff’s own key the number', async () => {
		const t = await shop('api', { show_counts: '' }), site = await t.api(DATES, 'https://www.rentals.example');
		expect(site.json.data.map((i: any) => [i.free, i.is_free])).toEqual([[null, true], [null, true]]);
		expect((await t.api(DATES)).json.data.map((i: any) => i.free)).toEqual([3, 5]);
	});
});

it('no link uses the names SvelteKit 3 stopped reading', () => {
	const at = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? at(join(dir, e.name)) : e.name.endsWith('.svelte') ? [join(dir, e.name)] : []));
	expect(at('src').filter((f) => /data-sveltekit-(noscroll|keepfocus)|\b(noScroll|keepFocus|replaceState):/.test(readFileSync(f, 'utf8')))).toEqual([]);
});
