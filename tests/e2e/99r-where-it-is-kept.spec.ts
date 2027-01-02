// Where counted stock and kits are kept: on the model's page, on a kit's, and several kits at once. With JavaScript and
// without, on a desk screen and on a phone.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('a counted model and a kit say where they are kept, and several kits are moved at once', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.getByLabel('CSV file').setInputFiles({
		name: 'gear.csv', mimeType: 'text/csv',
		buffer: Buffer.from('model,quantity,kit\nStage weight,12,\nHeadset,2,Headset case 1\nHeadset,2,Headset case 2\nHeadset,1,\n')
	});
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import 17 items$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();

	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/models?q=Stage+weight');
	await page.getByRole('link', { name: 'Stage weight' }).click();
	await page.getByLabel('Yes, count it instead').check();
	await page.getByRole('button', { name: 'Count it instead' }).click();
	await page.getByLabel('Location').fill('Weight rack');
	await page.locator('form[action="?/save"]').getByRole('button', { name: 'Save' }).click();
	await expect(page.locator('main dl', { hasText: 'Weight rack' }).first()).toBeVisible();
	// A labeled model has none of its own.
	await page.goto('/admin/models?q=Headset');
	await page.getByRole('link', { name: 'Headset', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Headset' })).toBeVisible();
	await expect(page.locator('form[action="?/save"]').getByLabel('Location')).toHaveCount(0);

	await page.goto('/admin/kits?q=Headset');
	await page.getByLabel('Tick Headset case 1').check();
	await page.getByLabel('Tick Headset case 2').check();
	await page.getByRole('button', { name: 'Change them' }).click();
	await page.locator('#bulk-location').fill('Comms shelf');
	await axe(page, 'the kits list with its changes open');
	await page.locator('#bulk').getByRole('button', { name: /^Change/ }).click();
	await expect(page.getByText('Changed 2 kits.')).toBeVisible();
	await expect(page.locator('tbody tr', { hasText: 'Headset case 1' })).toContainText('Comms shelf');

	await page.getByRole('link', { name: 'Headset case 2' }).click();
	await axe(page, 'a kit');
	await page.getByLabel('Location').fill('Repair bench');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved. The place is on every item in the kit.')).toBeVisible();
	await page.goto('/admin/settings/locations');
	await expect(page.getByRole('link', { name: '1 counted model' })).toBeVisible();

	// Without JavaScript, on a phone.
	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto('/admin/kits?q=Headset');
	expect(await plain.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
	await plain.getByLabel('Tick Headset case 1').check();
	const change = plain.locator('#bulk');
	if (!(await change.getByLabel('Status').isVisible())) await plain.getByText('Change several at once').click();
	await change.getByLabel('Status').selectOption('maintenance');
	await change.getByRole('button', { name: /^Change/ }).click();
	await expect(plain.getByText('Changed 1 kit.')).toBeVisible();
	await expect(plain.locator('tbody tr', { hasText: 'Headset case 1' })).toContainText('In maintenance');
	await ctx.close();
});
