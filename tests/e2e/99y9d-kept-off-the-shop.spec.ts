// Gear is on the shop by itself. A checkbox on its own page takes it off, and the Storefront page says what is kept off.
import { expect, test, type Page } from '@playwright/test';
import { axe, emptyShop, install, ownGear, ready, uninstall } from './helpers';

/** First by name: a whole run leaves more gear kept off than the page shows at once. */
const GEAR = 'Aardvark light';
const things = (p: Page) => p.getByRole('main').locator('li.product');
const tick = (p: Page) => p.locator('form[action="?/save"]').getByLabel('On the shop', { exact: true });
async function gearPage(page: Page) {
	await page.goto(`/admin/models?q=${encodeURIComponent(GEAR)}`);
	await page.getByRole('link', { name: GEAR, exact: true }).first().click();
	await page.waitForURL(/\/models\/\d+/);
}
async function save(page: Page) {
	await page.locator('form[action="?/save"]').getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.').first()).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
	const page = await (await browser.newContext()).newPage();
	await ready(page);
	await install(page, 'Storefront');
	await emptyShop(page);
	await page.context().close();
});
test.afterAll(async ({ browser }) => {
	const page = await (await browser.newContext()).newPage();
	await ready(page);
	await uninstall(page, 'Storefront');
	await page.context().close();
});

for (const javaScriptEnabled of [true, false])
	test(`new gear is on the shop, and its checkbox takes it off and puts it back, ${javaScriptEnabled ? 'with' : 'without'} JavaScript`, async ({ browser }) => {
		if (javaScriptEnabled) {
			const page = await (await browser.newContext()).newPage();
			await ready(page);
			const v = await (await browser.newContext()).newPage();
			expect((await v.goto('/gear'))?.status()).toBe(404);
			// The gear is made, and nothing else is pressed.
			await ownGear(page, GEAR, 2);
			await v.goto('/gear');
			await expect(things(v)).toHaveCount(1);
			await expect(things(v)).toContainText(GEAR);
			await v.context().close();
			await page.context().close();
		}
		const page = await (await browser.newContext({ javaScriptEnabled, viewport: { width: 390, height: 844 } })).newPage();
		await ready(page);
		await gearPage(page);
		await expect(tick(page)).toBeChecked();
		await tick(page).uncheck();
		await save(page);
		await expect(tick(page)).not.toBeChecked();
		if (javaScriptEnabled) await axe(page, 'a model kept off the shop');
		expect((await page.request.get('/gear')).status()).toBe(404);
		// The Storefront page names it, and puts it back.
		await page.goto('/admin/p/storefront');
		await expect(page.getByText('The shop isn’t public yet')).toBeVisible();
		await page.getByRole('button', { name: `Put it on the shop: ${GEAR}` }).click();
		await expect(page.getByText('It’s on the shop.').first()).toBeVisible();
		if (javaScriptEnabled) await axe(page, 'the Storefront page');
		await page.goto('/gear');
		await expect(things(page)).toContainText(GEAR);
		await gearPage(page);
		await expect(tick(page)).toBeChecked();
		await page.context().close();
	});
