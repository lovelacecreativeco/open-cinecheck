// Pictures of gear (core): checked by their bytes, words required, at most 8 for a model or kit model, one main
// picture through make main and remove; the batched lookup the thumbnails use; the file only at its hashed address;
// the sample pictures matched by name and never over a picture of one's own; the Storefront showing the gear's
// picture when a product has none. Runs on SQLite, and on Postgres with TEST_PG set.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addPicture, makeMain, modelPictures, pictureFile, pictureProblem, picturesOf, removePicture, MAX_PICTURES, PICTURE_MAX } from '../../src/lib/server/pictures';
import { addSamples, sampleable, slug, SAMPLES } from '../../src/lib/server/sample-pictures';
import { storefront, products } from '../../src/plugins/storefront/index';
import { pricing } from '../../src/plugins/pricing/index';
import { freshWhere } from '../fresh-db';

/** A PNG's first bytes: enough for the type and size checks (pictures are kept as uploaded). */
function png(w = 800, h = 600, pad = 64): Uint8Array {
	const b = new Uint8Array(24 + pad);
	b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const v = new DataView(b.buffer);
	v.setUint32(16, w);
	v.setUint32(20, h);
	for (let i = 24; i < b.length; i++) b[i] = (i * 31) & 0xff;
	return b;
}

describe('which uploads can be pictures (pure)', () => {
	it('JPEG, PNG and WebP by their bytes, never by a name; within size and sides', () => {
		expect(pictureProblem(png())).toBeNull();
		expect(pictureProblem(new Uint8Array())).toMatch(/Choose a picture/);
		expect(pictureProblem(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toMatch(/JPEG, PNG or WebP/);
		expect(pictureProblem(png(9000, 600))).toMatch(/9000 × 600 pixels/);
		expect(pictureProblem(png(800, 600, PICTURE_MAX))).toMatch(/keep it under 3 MB/);
	});
	it('names are filed as the sample pictures are', () => {
		expect(slug('XLR cable 25 ft')).toBe('xlr-cable-25-ft');
		expect(slug('Reflector 5-in-1')).toBe('reflector-5-in-1');
		expect(slug('  SD card 64 GB ')).toBe('sd-card-64-gb');
	});
	it('every bundled sample picture is a JPEG the checks accept, one for each sample model', () => {
		for (const [name, bytes] of SAMPLES) expect(pictureProblem(bytes), name).toBeNull();
		for (const n of ['cinema-camera-body', 'prime-lens-set', 'led-panel-kit', 'c-stand', 'v-mount-battery', 'camcorder', 'tripod', 'shotgun-microphone']) expect(SAMPLES.has(n), n).toBe(true);
	});
});

async function setup(name: string) {
	const s = await openStore(await freshWhere(name));
	useStore(s);
	setPluginSource(() => [pricing, storefront]);
	const staffId = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
	return { s, staffId };
}

describe('pictures of a model', () => {
	it('words required, at most 8; make main and remove keep exactly one main picture; audit holds ids only', async () => {
		const { s, staffId } = await setup('mp-limits');
		const t = { kind: 'model' as const, id: await modelId('Camcorder', 'Cameras', s) };
		expect(await addPicture(t, png(), '  ', staffId, s)).toMatchObject({ ok: false, field: 'alt' });
		const ids: number[] = [];
		for (let i = 0; i < MAX_PICTURES; i++) {
			const r = await addPicture(t, png(800 + i, 600), `Camcorder view ${i + 1}`, staffId, s);
			if (!r.ok) throw new Error(r.error);
			ids.push(r.id);
		}
		expect(await addPicture(t, png(), 'One too many', staffId, s)).toMatchObject({ ok: false, error: expect.stringMatching(/already has 8 pictures/) });
		expect((await picturesOf(t, s))[0].id).toBe(ids[0]);
		expect(await makeMain(t, ids[5], s)).toBe(true);
		const after = (await picturesOf(t, s)).map((r) => r.id);
		expect(after).toEqual([ids[5], ...ids.filter((x) => x !== ids[5])]);
		expect(await removePicture(t, ids[5], staffId, s)).toBe(true);
		expect((await picturesOf(t, s))[0].id).toBe(ids[0]);
		expect(await removePicture(t, ids[5], staffId, s)).toBe(false);
		const audit = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE action LIKE 'picture_%'`, s);
		expect(audit.filter((a) => a.action === 'picture_added')).toHaveLength(MAX_PICTURES);
		expect(audit.filter((a) => a.action === 'picture_removed')).toHaveLength(1);
		expect(JSON.stringify(audit)).not.toContain('Camcorder view');
	});

	it('a picture of another model can’t be made main or removed through this one', async () => {
		const { s, staffId } = await setup('mp-owner');
		const a = { kind: 'model' as const, id: await modelId('Tripod', 'Grip', s) };
		const b = { kind: 'model' as const, id: await modelId('Monopod', 'Grip', s) };
		const r = await addPicture(a, png(), 'Tripod', staffId, s);
		if (!r.ok) throw new Error(r.error);
		expect(await makeMain(b, r.id, s)).toBe(false);
		expect(await removePicture(b, r.id, staffId, s)).toBe(false);
		expect(await picturesOf(a, s)).toHaveLength(1);
	});

	it('the thumbnails ask once for every id and get each main picture with its count; kits too', async () => {
		const { s, staffId } = await setup('mp-batch');
		const a = await modelId('Tripod', 'Grip', s);
		const b = await modelId('Monopod', 'Grip', s);
		const k = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Interview kit', ${new Date().toISOString()})`, s)).lastInsertRowid);
		await addPicture({ kind: 'model', id: a }, png(1200, 900), 'Tripod, legs open', staffId, s);
		await addPicture({ kind: 'model', id: a }, png(900, 1200), 'Tripod head', staffId, s);
		await addPicture({ kind: 'kit', id: k }, png(), 'Interview kit in its case', staffId, s);
		const pics = await modelPictures({ modelIds: [a, b, a], kitModelIds: [k, 0, -1] }, s);
		expect(Object.keys(pics.models).map(Number)).toEqual([a]);
		expect(pics.models[a]).toMatchObject({ alt: 'Tripod, legs open', w: 1200, h: 900, count: 2 });
		expect(pics.models[a].src).toMatch(/^\/pictures\/\d+-[a-f0-9]{16}\.png$/);
		expect(pics.kitModels[k]).toMatchObject({ alt: 'Interview kit in its case', count: 1 });
		expect(await modelPictures({}, s)).toEqual({ models: {}, kitModels: {} });
		expect(await coreFor(null, s).modelPictures!({ modelIds: [a] })).toEqual({ models: { [a]: pics.models[a] }, kitModels: {} });
	});

	it('the file answers only at its own address: the right id, hash and kind', async () => {
		const { s, staffId } = await setup('mp-file');
		const m = await modelId('Slider', 'Grip', s);
		const r = await addPicture({ kind: 'model', id: m }, png(), 'Slider on two stands', staffId, s);
		if (!r.ok) throw new Error(r.error);
		const file = (await modelPictures({ modelIds: [m] }, s)).models[m].src.split('/').pop()!;
		expect(await pictureFile(file, s)).toMatchObject({ type: 'image/png' });
		expect(await pictureFile(`${r.id}-0000000000000000.png`, s)).toBeNull();
		expect(await pictureFile(file.replace('.png', '.jpg'), s)).toBeNull();
		expect(await pictureFile(`${r.id}.png`, s)).toBeNull();
		expect(await pictureFile('../etc/passwd', s)).toBeNull();
	});

	it('deleting a model takes its pictures with it', async () => {
		const { s, staffId } = await setup('mp-cascade');
		const m = await modelId('Fog machine', 'Effects', s);
		await addPicture({ kind: 'model', id: m }, png(), 'Fog machine', staffId, s);
		await run(sql`DELETE FROM models WHERE id = ${m}`, s);
		expect(await all(sql`SELECT id FROM model_pictures`, s)).toEqual([]);
	});
});

describe('sample pictures and the shop', () => {
	it('models named like a sample get its picture, never over one of their own', async () => {
		const { s, staffId } = await setup('mp-samples');
		const cam = await modelId('Camcorder', 'Cameras', s);
		const tri = await modelId('tripod', 'Grip', s);
		const own = await modelId('Shotgun microphone', 'Audio', s);
		const other = await modelId('Fog machine', 'Effects', s);
		await addPicture({ kind: 'model', id: own }, png(), 'Our own mic', staffId, s);
		expect((await sampleable(undefined, s)).map((m) => m.id).sort()).toEqual([cam, tri].sort());
		expect(await addSamples(staffId, [cam], s)).toBe(1);
		expect(await addSamples(staffId, undefined, s)).toBe(1);
		expect(await addSamples(staffId, undefined, s)).toBe(0);
		const pics = await modelPictures({ modelIds: [cam, tri, own, other] }, s);
		expect(pics.models[cam].alt).toBe('Camcorder (sample picture, drawn)');
		expect(pics.models[own].alt).toBe('Our own mic');
		expect(pics.models[other]).toBeUndefined();
	});

	it('a shop product without its own picture shows the gear’s', async () => {
		const { s, staffId } = await setup('mp-shop');
		for (const id of ['pricing', 'storefront']) await setEnabled(id, true, null, s);
		const m = await modelId('Gimbal stabilizer', 'Grip', s);
		const db = pluginDb(s);
		await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'shop_description', 'model', id, created_at, 'Steady shots.' FROM models WHERE id = ?`, m);
		// What is on the shop, and its words there, are fields on the model.
		await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, m);
		expect((await products(db, undefined, coreFor(null, s)))[0].photo).toBeNull();
		await addPicture({ kind: 'model', id: m }, png(), 'Gimbal, folded', staffId, s);
		expect((await products(db, undefined, coreFor(null, s)))[0].photo).toMatchObject({ alt: 'Gimbal, folded', src: expect.stringMatching(/^\/pictures\//) });
		expect((await products(db))[0].photo).toBeNull();
	});
});
