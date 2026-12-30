// What a kit should hold: a list made from what its kits hold, and a short kit said on its page and at the counter.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('make the list from a kit, then a kit that lost a piece says so', async ({ page }) => {
	await ready(page);
	const add = async (name: string) => {
		await page.goto('/admin/kits');
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByRole('button', { name: 'Add kit' }).click();
		await expect(page.getByText('Kit added.')).toBeVisible();
		return page.url().split('?')[0];
	};
	const one = await add('Sound bag 1'), two = await add('Sound bag 2');
	// Two pieces of the same model, one in each kit, and one more in the first.
	const codes: string[] = [];
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill('Bag lav mic');
	await page.getByLabel(/^How many/).fill('3');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page.getByText('Model added.')).toBeVisible();
	await page.goto('/admin/items?q=Bag+lav');
	for (const c of await page.locator('table .code').allTextContents()) if (/^[A-Z0-9]{6}$/.test(c.trim())) codes.push(c.trim());
	expect(codes.length).toBeGreaterThanOrEqual(3);
	for (const [kit, code] of [[one, codes[0]], [one, codes[1]], [two, codes[2]]]) {
		await page.goto(kit);
		await page.getByLabel('Scan or type the item’s code').fill(code);
		await page.getByRole('button', { name: 'Put in' }).click();
		await expect(page.getByText(/Added Bag lav mic/)).toBeVisible();
	}
	await page.getByRole('link', { name: 'Sound bag', exact: true }).click();
	await expect(page.getByText('Most of its 2 kits hold 1 × Bag lav mic.')).toBeVisible();
	await page.getByRole('button', { name: 'Use that as the list' }).click();
	await expect(page.getByText('The list is now what most of these kits hold.')).toBeVisible();
	await expect(page.getByRole('row', { name: /Sound bag 1/ })).toContainText('Extra 1');
	await expect(page.getByRole('row', { name: /Sound bag 2/ })).toContainText('Matches');
	await page.getByLabel('Bag lav mic', { exact: true }).fill('2');
	await page.getByRole('button', { name: 'Save the list' }).click();
	await expect(page.getByText('No gear moved.')).toBeVisible();
	await expect(page.getByRole('row', { name: /Sound bag 1/ })).toContainText('Matches');
	await expect(page.getByRole('row', { name: /Sound bag 2/ })).toContainText('Short 1');
	await axe(page, 'what a kit should hold');
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.goto(two);
	await expect(page.getByText(/Short\s+1 × Bag lav mic/)).toBeVisible();
	await axe(page, 'a kit that is short');
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.goto('/admin/kits');
	await expect(page.getByRole('row', { name: /Sound bag 2/ })).toContainText('Short 1');
	// Emptied, nothing is compared.
	await page.goto(two);
	await page.getByRole('link', { name: 'What it should hold' }).click();
	await page.getByLabel('Bag lav mic', { exact: true }).fill('0');
	await page.getByRole('button', { name: 'Save the list' }).click();
	await expect(page.getByText('The list is empty, so kits aren’t compared with it.')).toBeVisible();
});
