// The import's matching step: an Items file with a column and a status word the sheet doesn't know. The check offers
// to match them; matched, the file checks again with no problems and applies; the matches are listed under "Matched
// before" and can be forgotten. Axe light and dark, 320 px.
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

const FILE = 'model,code,Drawer,status\nMatch Test Light,MT-1,Cage B,Gone\nMatch Test Light,MT-2,Cage C,in service\n';

test('unknown columns and status words are matched once, then read that way', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/sheets?sheet=items');
	await page.locator('#csv').fill(FILE);
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await page.getByText('Match what this sheet doesn’t know').click();
	await page.getByLabel('Column Drawer').selectOption('notes');
	await page.getByLabel('Status “Gone”').selectOption('retired');
	await fits(page, 'matching step');
	await page.getByRole('button', { name: 'Read them this way' }).click();
	await expect(page.getByText(/Adds 2 items/)).toBeVisible();
	await page.getByText('Match what this sheet doesn’t know').click();
	await page.getByLabel('Column Drawer').selectOption('notes');
	await page.getByRole('button', { name: 'Use these and check again' }).click();
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(page.getByText(/Adds 2 items/)).toBeVisible();
	await expect(page.getByText('Drawer into notes', { exact: false })).toBeVisible();
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();

	await expect(page.getByRole('heading', { name: 'Matched before' })).toBeVisible();
	await expect(page.locator('.matches')).toContainText('Column “drawer”: added to notes');
	await page.getByRole('button', { name: 'Forget them' }).click();
	await expect(page.getByText('Forgotten. The next file asks again.')).toBeVisible();
});
