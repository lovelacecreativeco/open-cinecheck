import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

// A gear list never comes in wrong without a word: a count column the sheet doesn't know is asked about above Apply,
// the same file again says so, and a price is never shown beside numbers it isn't for.
const check = async (page: import('@playwright/test').Page, rows: string) => {
	await page.goto('/admin/sheets?sheet=items');
	await page.locator('#csv').fill(rows);
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
};
const LIST = 'name,category,On hand\nAsked Flag,Grip,3\nAsked Stand,Grip,2\n';

test('a count column under another name is asked about, then read; the same file again is named', async ({ page }) => {
	await ready(page);
	await check(page, LIST);
	await expect(page.getByText('Is “On hand” how many there are?')).toBeVisible();
	await page.setViewportSize({ width: 320, height: 800 });
	await axe(page, 'count question');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.getByRole('button', { name: 'Yes, read it as Quantity' }).click();
	await expect(page.getByText(/Adds 5 items/)).toBeVisible();
	await expect(page.getByText('Is “On hand” how many there are?')).toHaveCount(0);
	// The labels question stands above Apply, not under it.
	const ask = (await page.getByText('Does each piece need its own label?').boundingBox())!;
	const apply = (await page.getByRole('button', { name: 'Apply', exact: true }).first().boundingBox())!;
	expect(ask.y).toBeLessThan(apply.y);
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();

	await check(page, LIST);
	await expect(page.getByText('This file is in already')).toBeVisible();
	// What was said is said again, and taken back here for this one column.
	await expect(page.getByText('“On hand” is read as how many there are')).toBeVisible();
	await page.getByRole('button', { name: 'Not this one: forget it' }).click();
	await expect(page.getByText('Is “On hand” how many there are?')).toBeVisible();
});

test('a list with no headings comes in whole, shown as it was read, and Apply goes by the ticks', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('Plain list\n12 Plain Stands\nPlain Flag x3\n50 ft Plain Cable\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Read as a plain list' })).toBeVisible();
	await expect(page.locator('.listed').first()).toContainText('12 × Plain Stands');
	await expect(page.locator('.listed').first()).toContainText('1 × 50 ft Plain Cable');
	await axe(page, 'plain list');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	// Its first line names the list, so it is ticked as a heading and the numbers leave it out from the start.
	await expect(page.getByLabel(/^Plain list/)).toBeChecked();
	await expect(page.getByText(/Adds 16 items/)).toBeVisible();
	await page.getByLabel(/^Plain Stands/).check();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('4 items and 12 counted pieces added')).toBeVisible();
});

test('without JavaScript the same: ticks go with Apply', async ({ browser }) => {
	const c = await browser.newContext({ javaScriptEnabled: false });
	const page = await c.newPage();
	await ready(page);
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('5 Bare Bags\n2 Bare Lights\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByLabel(/^Bare Bags/).check();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('2 items and 5 counted pieces added')).toBeVisible();
	await c.close();
});
