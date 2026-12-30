// Labels over the API: what can be printed, a PDF that says what it cut off, and designs by the page's own rules.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, type Store, useStore } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { apiRequest, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { labelsWaiting, queueLabels } from '../../src/lib/server/label-queue';
import { api } from '../../src/plugins/api/index';
import { makeKey } from '../../src/plugins/api/keys';
import { labelStocks } from '../../src/plugins/label-stocks/index';
import { PDFDocument } from 'pdf-lib';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';

let s: Store, k: string, ids: number[], kit: number, tests = 0;
type Json = Record<string, unknown>;
const call = async (method: string, path: string, body?: unknown, q = '', key = k) => (await apiRequest(
	{ method, path, query: new URLSearchParams(q), headers: { authorization: `Bearer ${key}` }, body: body === undefined ? '' : JSON.stringify(body), network: `l${tests}` }, 'https://gear.example.org', s
))! as { status: number; json: Json & { error?: { field?: string; message: string }; lost?: Array<{ code: string; words: string }>; base64?: string } };
const key = async (scopes: string[]) => {
	const x = makeKey();
	await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${x.kid}, ${x.hash}, 'Labels', ${JSON.stringify(scopes)}, ${new Date().toISOString()})`, s);
	return x.key;
};
const words = async (r: { json: Json }) => (await pdfText(Buffer.from(String(r.json.base64), 'base64'))).map((p) => p.join(' '));
const waiting = async () => (await labelsWaiting(100, s)).length;

beforeEach(async () => {
	tests++;
	s = await openStore(await freshWhere('label-api'));
	useStore(s);
	setPluginSource(() => [api, labelStocks]);
	await setEnabled('api', true, null, s);
	ids = await addItems(await modelId('Tripod', 'Grip', s), 2, ['SN-1', 'SN-2'], null, s);
	const made = await kitByName('Interview kit', s);
	kit = typeof made === 'number' ? made : (made as { id: number }).id;
	await run(sql`DELETE FROM label_queue`, s);
	k = await key(['catalog:read', 'catalog:write']);
});

describe('printing', () => {
	it('says what can be printed on, the looks and the fields', async () => {
		const { json } = await call('GET', 'label-formats') as unknown as { json: Json & { formats: Json[]; looks: Json[]; fields: Json[] } };
		expect(json.formats.map((f) => [f.id, f.per_page, f.sheet])).toEqual([['sheet30', 30, true], ['roll2x1', 1, false]]);
		expect(json.looks.map((l) => l.id)).toEqual(['look:classic', 'look:large', 'look:name', 'look:code', 'look:case', 'look:stripes']);
		expect(json.fields.map((f) => f.key)).toEqual(expect.arrayContaining(['code', 'name', 'serial']));
	});
	it('one PDF for items and kits; trying it leaves the print list and the log alone, printing clears them', async () => {
		await queueLabels({ items: ids, kits: [kit] }, null, s);
		const n = await waiting();
		expect(n).toBe(3);
		const logged = async () => (await all(sql`SELECT id FROM audit_log WHERE action = 'labels_printed'`, s)).length;
		const tried = await call('POST', 'labels', { item_ids: ids, kit_ids: [kit], try: true });
		expect([tried.status, tried.json.count, await waiting(), await logged()]).toEqual([200, 3, n, 0]);
		expect((await words(tried))[0]).toContain('SN-1');
		const printed = await call('POST', 'labels', { waiting: true });
		expect([printed.json.count, await waiting(), await logged()]).toEqual([3, 0, 1]);
		expect(await call('POST', 'labels', { waiting: true })).toMatchObject({ status: 409 });
	});
	it('names what a label loses, and with smaller letters it loses less', async () => {
		const long = await addItems(await modelId('Extremely long name for a motorized carbon fiber tripod with fluid head and spreader, second edition', 'Grip', s), 1, ['SERIAL-NUMBER-THAT-NEVER-ENDS-0000000000000000001'], null, s);
		const r = await call('POST', 'labels', { item_ids: long, format: 'roll2x1', try: true });
		expect(r.json.lost!.length).toBeGreaterThan(0);
		expect(r.json.lost![0].words).toBeTruthy();
		const fit = await call('POST', 'labels', { item_ids: long, format: 'roll2x1', fit: true, try: true });
		expect(fit.json.lost!.length).toBeLessThanOrEqual(r.json.lost!.length);
	});
	it('refuses what it can’t print, by name', async () => {
		const field = async (body: Json) => { const r = await call('POST', 'labels', body); return [r.status, r.json.error?.field ?? null]; };
		expect(await field({ try: true })).toEqual([400, 'item_ids']);
		expect(await field({ item_ids: ['x'] })).toEqual([400, 'item_ids']);
		expect(await field({ item_ids: ids, waiting: true })).toEqual([400, 'item_ids']);
		expect(await field({ item_ids: ids, skip: 300 })).toEqual([400, 'skip']);
		expect(await field({ item_ids: ids, design: 'usual', template: { elements: [] } })).toEqual([400, 'template']);
		expect((await call('POST', 'labels', { item_ids: ids, format: 'nope:1' })).status).toBe(422);
		expect((await call('POST', 'labels', { item_ids: ids, design: '99' })).status).toBe(422);
		const none = await call('POST', 'labels', { item_ids: ids, template: { elements: [{ type: 'text', text: 'No code', x: 0, y: 0, w: 1, size: 10 }] } });
		expect([none.status, none.json.error!.message]).toEqual([422, 'A label needs its QR code, or stripes: without one nobody can scan it.']);
	});
	it('one label of an item or a kit, to look at', async () => {
		const one = await call('GET', `items/${ids[0]}/label`), box = await call('GET', `kits/${kit}/label`, undefined, 'format=roll2x1&design=look:case');
		expect([one.status, one.json.count, box.status, box.json.count]).toEqual([200, 1, 200, 1]);
		expect((await call('GET', 'items/9999/label')).status).toBe(404);
		expect((await call('GET', `items/${ids[0]}/label`, undefined, 'fit=maybe')).status).toBe(400);
		// On the stock it names, and with smaller letters only when asked.
		const page = async (r: { json: Json }) => { const [p] = (await PDFDocument.load(Buffer.from(String(r.json.base64), 'base64'))).getPages(); return [p.getWidth(), p.getHeight()]; };
		expect([await page(one), await page(box)]).toEqual([[612, 792], [144, 72]]);
		const [long] = await addItems(await modelId('Extremely long name for a motorized carbon fiber tripod with fluid head and spreader, second edition', 'Grip', s), 1, [], null, s);
		const lost = async (fit: string) => (await call('GET', `items/${long}/label`, undefined, `format=roll2x1&design=look:classic&fit=${fit}`)).json.lost!.length;
		expect(await lost('false')).toBeGreaterThanOrEqual(await lost('true'));
	});
});

describe('designs', () => {
	const make = (body: Json) => call('POST', 'label-designs', body);
	it('one for items and one for kits print by themselves, and changing what prints leaves one of each', async () => {
		const a = await make({ name: 'For cables', kind: 'item', look: 'code', is_default: true }), b = await make({ name: 'For cases', kind: 'kit', look: 'case', is_default: true });
		expect([a.status, a.json.look, b.json.kind]).toEqual([201, 'code', 'kit']);
		const c = await make({ name: 'For cables, bigger', kind: 'item', look: 'large', is_default: true });
		const { designs } = (await call('GET', 'label-designs')).json as { designs: Array<{ id: number; kind: string; is_default: boolean }> };
		expect(designs.filter((d) => d.is_default).map((d) => [d.kind, d.id]).sort()).toEqual([['item', c.json.id], ['kit', b.json.id]]);
		const gone = await call('DELETE', `label-designs/${c.json.id}`);
		expect(gone.json).toMatchObject({ deleted: true, instead: 'the built-in layout' });
		expect((await call('DELETE', `label-designs/${c.json.id}`)).status).toBe(404);
	});
	it('changes only what is sent, and refuses a design nobody could scan', async () => {
		const d = (await make({ name: 'Plain', look: 'classic', is_default: true })).json;
		expect(d).toMatchObject({ kind: 'any', is_default: true });
		expect((await call('PATCH', `label-designs/${d.id}`, { name: 'Plainer' })).json).toMatchObject({ name: 'Plainer', look: 'classic', template: d.template, kind: 'any', is_default: true });
		expect((await call('PATCH', `label-designs/${d.id}`, { template: { elements: [] } })).status).toBeGreaterThanOrEqual(400);
		expect((await call('PATCH', `label-designs/${d.id}`, {})).status).toBe(400);
		expect((await make({ look: 'classic' })).json.error!.field).toBe('name');
		expect((await make({ name: 'No look' })).json.error!.field).toBe('look');
		expect(await make({ name: 'Plainer', look: 'classic' })).toMatchObject({ status: 409, json: { error: { field: 'name' } } });
		// What it shows is taken as sent, and only from what the look has.
		for (const shows of ['name', ['name', 'price']]) expect(await make({ name: 'Wrong', look: 'code', shows })).toMatchObject({ status: 400, json: { error: { field: 'shows' } } });
		for (const field of ['words', 'code_size']) expect(await make({ name: 'Wrong', look: 'code', [field]: 'sideways' }), field).toMatchObject({ status: 400, json: { error: { field } } });
		const named = (await make({ name: 'Code and name', look: 'code', shows: ['name'], words: 'under', code_size: 'small' })).json;
		expect(JSON.stringify(named.template)).toContain('{{name}}');
		expect((named.template as { from: Json }).from).toMatchObject({ look: 'code', words: 'under', size: 'small' });
		// A new name alone doesn't make one print by itself.
		const quiet = (await make({ name: 'Quiet', look: 'code' })).json;
		expect((await call('PATCH', `label-designs/${quiet.id}`, { name: 'Quieter' })).json).toMatchObject({ name: 'Quieter', is_default: false });
		expect((await call('PATCH', 'label-designs/9999', { name: 'Nobody' })).status).toBe(404);
	});
	it('a key that may only read can’t save one or print', async () => {
		const reader = await key(['catalog:read']);
		expect((await call('POST', 'label-designs', { name: 'x', look: 'classic' }, '', reader)).status).toBe(403);
		expect((await call('POST', 'labels', { item_ids: ids }, '', reader)).status).toBe(403);
		expect((await call('GET', `items/${ids[0]}/label`, undefined, '', reader)).status).toBe(200);
	});
});
