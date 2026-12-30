// A gear list with a comma in a name, headings in ordinary letters, and an export from another system: read as they are,
// or asked about above Apply. Axe light and dark, 320 px.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

async function fits(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 800 });
}
async function paste(page: Page, text: string) {
	await ready(page);
	await page.goto('/admin/sheets?sheet=items');
	await page.locator('#csv').fill(text);
	await page.getByRole('button', { name: 'Check it' }).click();
}

test('a comma in a name, and headings in ordinary letters', async ({ page }) => {
	await paste(page, 'Lamps\n12 Comma flood\n10 Comma boxes, full\n\nRigging\n4 Comma clamp\n');
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(page.getByLabel(/^Lamps/)).toBeChecked();
	await expect(page.getByLabel(/^Rigging/)).toBeChecked();
	await expect(page.locator('.listed').first()).toContainText('10 × Comma boxes, full');
	await expect(page.getByText(/Adds 26 items/)).toBeVisible();
	// The number beside Apply says when it is from before a tick.
	await page.getByLabel(/^Lamps/).uncheck();
	await expect(page.getByText('Before your ticks:')).toBeVisible();
	await fits(page, 'comma list');
});

test('an export from another system: known words are read, the others asked about above Apply', async ({ page }) => {
	await paste(page, 'Asset Tag,Item Name,Status\nEX-1,Export cam,Available\nEX-2,Export cam,Checked Out\nEX-3,Export cam,Checked Out\nEX-4,Export cam,Checked Out\nEX-5,Export cam,In Repair\n');
	await expect(page.getByRole('heading', { name: 'Most of this file would stay out' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'What does “Checked Out” mean here?' })).toBeVisible();
	await fits(page, 'status words');
	await page.getByLabel('Status “Checked Out”').selectOption('in_service');
	await page.getByRole('button', { name: 'Read them this way' }).click();
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(page.getByText(/Adds 5 items/)).toBeVisible();
});
