// Files as people have them: a class list with no student IDs, a gear list with headings in it. And gear that never
// left the shelf is not called overdue.
import { expect, test } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

test('a class list with no student IDs is matched by email, and says so', async ({ page }) => {
	await ready(page);
	await install(page, 'Class rosters');
	await page.goto('/admin/p/rosters');
	const roster = async (csv: string) => {
		await page.getByLabel('Roster file (CSV)').setInputFiles({ name: 'class.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
		await page.getByRole('button', { name: 'Check the roster' }).click();
	};
	await roster('Class,Student name,Student email\nSound 1,Io Marsh,io@example.edu\nSound 1,Lee Quill,\n');
	await expect(page.getByText('No Student ID column, so these are matched by email')).toBeVisible();
	await expect(page.getByText('Line 3: no email.')).toBeVisible();
	await axe(page, 'roster by email');
	await page.getByRole('button', { name: 'Import 1 row' }).click();
	await expect(page.getByRole('status').filter({ hasText: /1 person added/ })).toBeVisible();
	// Names alone: said plainly what is missing.
	await roster('Class,Student name\nSound 1,Io Marsh\n');
	await expect(page.getByText('Student email (or Student ID)')).toBeVisible();
	await uninstall(page, 'Class rosters');
});

test('headings in a pasted list are ticked, counted out of the numbers, and become categories', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('ARRIVAL LIGHTS\n2 Arrival Fresnel\nARRIVAL TOOLS\n3 ea Arrival Wrench\nArrival Softbox 12 ea\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Are these headings?' })).toBeVisible();
	await expect(page.getByLabel('ARRIVAL TOOLS category Arrival Tools')).toBeChecked();
	await expect(page.getByText(/Adds 17 items/)).toBeVisible();
	await expect(page.locator('.listed').first()).toContainText('12 × Arrival Softbox');
	await axe(page, 'headings');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('17 items added')).toBeVisible();
	await page.goto('/admin/models?q=Arrival');
	await expect(page.getByRole('row', { name: /Arrival Softbox/ })).toContainText('Arrival Tools');
	await expect(page.getByRole('link', { name: 'ARRIVAL TOOLS', exact: true })).toHaveCount(0);
});
