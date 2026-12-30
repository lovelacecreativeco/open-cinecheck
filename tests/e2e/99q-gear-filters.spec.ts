// The Items list narrowed and sorted by its address, and every item that matches changed at once, drawn or not. With
// JavaScript and without, on a desk screen and on a phone.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('narrow a long list, sort it, and change all of it at once', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.getByLabel('CSV file').setInputFiles({ name: 'cables.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Category\n' + 'Filter cable,Cables\n'.repeat(60)) });
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import 60 items$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();

	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/items?q=Filter+cable');
	await page.locator('summary', { hasText: 'Filter' }).first().click();
	await axe(page, 'the filter open');
	await page.getByLabel('Kits').selectOption({ label: 'Not in a kit' });
	await page.getByRole('button', { name: 'Show these' }).click();
	await expect(page).toHaveURL(/kit=loose/);
	await expect(page).toHaveURL(/q=Filter/);
	await expect(page.getByRole('link', { name: 'Take off: Kits: Not in a kit' })).toBeVisible();

	// A heading sorts, and says so.
	await page.getByRole('link', { name: 'Code', exact: true }).click();
	await expect(page.getByRole('columnheader', { name: 'Code' })).toHaveAttribute('aria-sort', 'ascending');
	await page.getByRole('columnheader', { name: 'Code' }).getByRole('link').click();
	await expect(page.getByRole('columnheader', { name: 'Code' })).toHaveAttribute('aria-sort', 'descending');

	// 25 are drawn, 60 change.
	await expect(page.locator('tbody tr')).toHaveCount(25);
	await page.getByLabel('Tick every item on this page').check();
	const bar = page.getByRole('group', { name: 'With the ticked items' });
	await bar.getByRole('button', { name: 'All 60 that match' }).click();
	await expect(bar).toContainText('All 60 that match');
	await bar.getByRole('button', { name: 'Change them' }).click();
	await page.locator('#bulk').getByLabel('Status').selectOption('maintenance');
	await page.locator('#bulk').getByRole('button', { name: /^Change/ }).click();
	await expect(page.getByText('Changed 60 items (60 to maintenance).')).toBeVisible({ timeout: 20_000 });
	await page.goto('/admin/items?q=Filter+cable&status=maintenance');
	await expect(page.locator('tbody tr')).toHaveCount(25);

	// Off again, and nothing else is lost.
	await page.goto('/admin/items?q=Filter+cable&kit=loose');
	await page.getByRole('link', { name: 'Take off: Kits: Not in a kit' }).click();
	await expect(page).not.toHaveURL(/kit=/);
	await expect(page).toHaveURL(/q=Filter/);

	// Without JavaScript, on a phone.
	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto('/admin/items?q=Filter+cable');
	await plain.locator('summary', { hasText: 'Filter' }).first().click();
	await plain.getByLabel('Order').selectOption({ index: 1 });
	await plain.getByRole('button', { name: 'Show these' }).click();
	await expect(plain).toHaveURL(/sort=/);
	expect(await plain.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
	await ctx.close();
	await page.goto('/admin/models');
	await axe(page, 'models with the filter');
});
