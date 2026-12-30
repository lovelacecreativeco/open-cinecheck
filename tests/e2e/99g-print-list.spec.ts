// The print list, in a browser: new gear joins it, a worn label is added from its page, printing takes them off and a jammed
// sheet goes back. Also with JavaScript off, at phone width, light and dark.
import { test, expect } from '@playwright/test';
import { axe, ready, signIn } from './helpers';

test('new gear waits for its label, a worn one joins it, and printing empties the list', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/models');
	await page.locator('input#name').fill('PL Slate');
	await page.locator('input#category').fill('Sound');
	await page.locator('input#count').fill('2');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/admin\/models\/\d+/);
	await page.goto('/admin/labels');
	await page.getByRole('link', { name: 'See the print list' }).click();
	await expect(page).toHaveURL(/what=waiting/);
	const list = page.getByRole('region', { name: 'On the print list' });
	const mine = list.getByRole('listitem').filter({ hasText: 'PL Slate' });
	await page.goto('/admin/labels?what=waiting&more=500');
	await expect(mine).toHaveCount(2);
	await expect(mine.first()).toContainText('new');
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.setViewportSize({ width: 320, height: 800 });
		await page.emulateMedia({ colorScheme });
		await axe(page, `print list ${colorScheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/list-320-${colorScheme}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.emulateMedia({ colorScheme: null });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/list.png`, fullPage: true });

	// One is taken off: its page puts it back on, as a label to print again.
	await mine.first().getByRole('button', { name: /^Take off/ }).click();
	await expect(page.getByText('Taken off the print list.')).toBeVisible();
	await expect(mine).toHaveCount(1);
	const code = (await mine.first().locator('.code').textContent())!;
	await page.goto('/admin/items?q=PL Slate');
	const other = page.locator('a[href^="/admin/items/"]').filter({ hasNotText: code }).filter({ hasText: /^[A-Z0-9]{6}$/ }).first();
	await other.click();
	await expect(page).toHaveURL(/\/admin\/items\/\d+/);
	await page.getByRole('link', { name: 'Print its label' }).click();
	await page.getByRole('button', { name: 'Print later: put on the print list' }).click();
	await expect(page.getByText('1 label is on the print list now.')).toBeVisible();
	await page.goto('/admin/labels?what=waiting&more=500');
	await expect(mine).toHaveCount(2);
	await expect(mine.filter({ hasText: 'print again' })).toHaveCount(1);

	const pdf = await page.request.get('/admin/labels.pdf?format=sheet30&what=waiting');
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	await page.reload();
	await expect(mine).toHaveCount(0);
	await expect(page.getByText('Every label is printed')).toBeVisible();
	await page.getByRole('button', { name: /^Print them again/ }).first().click();
	await expect(page.getByText(/on the print list again/)).toBeVisible();
	await page.goto('/admin/labels?what=waiting&more=500');
	await expect(mine).toHaveCount(2);
});

test('without JavaScript the list is emptied only when the box is ticked', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false }), page = await context.newPage();
	await signIn(page);
	await page.goto('/admin/labels?what=waiting');
	await page.getByLabel(/^All \d+ are printed already/).check();
	await page.getByRole('button', { name: 'Empty the print list' }).click();
	await expect(page.getByText(/taken off the print list/)).toBeVisible();
	await context.close();
});
