// Plugin data on the records (opencinecheck.com/docs/developers/core-and-plugins, step 8): Insurance's Coverage needed and Storefront's On the
// shop are record fields, so a model's page, its list's bulk bar and the Models sheet set them.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { pluginDb, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { saveFields } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet } from '../../src/lib/server/sheets';
import { insurance } from '../../src/plugins/insurance/index';
import { storefront, products } from '../../src/plugins/storefront/index';
import { freshWhere } from '../fresh-db';

const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

describe('Insurance: the coverage a model needs', () => {
	it('refuses checkout below it, whatever the gear is worth, and says which gear needs it', async () => {
		const s = await openStore(await freshWhere('ins-minimum'));
		setPluginSource(() => [insurance]);
		await setEnabled('insurance', true, null, s);
		await saveSettings('insurance', form({ require: 'yes', remind_days: '30' }), null, s);
		const m = await modelId('Drone', 'Aerial', s);
		await addItems(m, 1, [], null, s);
		const code = (await all<{ code: string }>(sql`SELECT code FROM items`, s))[0].code;
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const now = Date.now();
		const b = (await createBooking({ borrowerId: ada, pickupAt: new Date(now - 60_000), returnAt: new Date(now + 86400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)) as { id: number };
		await pluginDb(s).run(`INSERT INTO p_insurance_certs (holder, holder_id, insurer, policy, coverage_cents, expires_on, added_at) VALUES ('borrower', ?, 'Acme', 'P1', 100000, '2999-01-01', ?)`, ada, new Date().toISOString());
		// Worth nothing on record, but it needs $5,000 of coverage: an administrator sets that on the model.
		expect((await saveFields('model', m, form({ f_insurance__min_coverage: '5000' }), 'admin', null, s)).changed).toBe(1);
		expect(await scanOut(b.id, code, null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringContaining('Ada Park’s insurance covers $1,000.00, less than the $5,000.00 that Drone needs') });
		await saveFields('model', m, form({ f_insurance__min_coverage: '500' }), 'admin', null, s);
		expect((await scanOut(b.id, code, null, new Date(), s)).ok).toBe(true);
	});
});

describe('Storefront: what is on the shop', () => {
	it('is the On the shop field: the Models sheet puts gear on and takes it off, and its words stay', async () => {
		const s = await openStore(await freshWhere('shop-online'));
		const m = await modelId('Tripod', 'Grip', s);
		const k = await modelId('Slider', 'Grip', s);
		const db = pluginDb(s);
		// Listed before the field (the plugin as it was): its update puts the field on what was listed.
		setPluginSource(() => [{ ...storefront, migrations: storefront.migrations.slice(0, 4) }]);
		await setEnabled('storefront', true, null, s);
		await db.run(`INSERT INTO p_storefront_products (target, blurb, sort, created_at) VALUES (?, 'Old words.', 0, ?)`, `m${k}`, new Date().toISOString());
		setPluginSource(() => [storefront]);
		await setEnabled('storefront', true, null, s);
		expect((await products(db)).map((x) => [x.name, x.blurb])).toEqual([['Slider', 'Old words.']]);
		const on = 'name,on_the_shop\nTripod,yes\nSlider,yes\n';
		const p = await checkSheet('models', on, null, new Date(), s);
		expect(p.problems).toEqual([]);
		expect((await applySheet('models', on, p.print, null, new Date(), s)).ok).toBe(true);
		expect((await products(db)).map((x) => x.name)).toEqual(['Slider', 'Tripod']);
		expect((await saveFields('model', m, form({ f_storefront__online: 'yes', f_storefront__shop_description: 'Sturdy.' }), 'admin', null, s, 'storefront')).changed).toBeGreaterThan(0);
		expect((await products(db)).find((x) => x.name === 'Tripod')?.blurb).toBe('Sturdy.');
		const off = 'name,on_the_shop\nTripod,-\n';
		const p2 = await checkSheet('models', off, null, new Date(), s);
		expect((await applySheet('models', off, p2.print, null, new Date(), s)).ok).toBe(true);
		expect((await products(db)).map((x) => x.name)).toEqual(['Slider']);
	});
});
