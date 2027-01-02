// Long lists load in chunks: the first rows, then "Show 25 more", with the ticks kept and the keyboard on the first new
// row; how many at a time is a choice kept on the device; and all of it works without JavaScript. On a phone.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('a long list on a phone: more rows on a press, ticks kept, and a size that is remembered', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill('Longlist cable');
	await page.locator('#category').fill('Long lists');
	await page.getByLabel('How many').fill('90');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	// The figures at the top are of all ninety, though the list shows the first ones.
	await expect(page.locator('.fact-grid')).toContainText(/In service\s*90/);
	await expect(page.getByRole('region', { name: 'Items of this model' }).locator('tbody tr')).toHaveCount(25);

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/items?q=Longlist');
	const rows = page.locator('main .table-wrap tbody tr');
	const foot = page.getByRole('navigation', { name: 'More items' });
	await expect(rows).toHaveCount(25);
	await expect(foot).toContainText('25 of 90 shown');
	await page.waitForLoadState('networkidle');
	await rows.nth(1).getByRole('checkbox').check();
	await rows.nth(3).getByRole('checkbox').check();
	await expect(page.getByRole('group', { name: 'With the ticked items' }).getByText('2 ticked')).toBeVisible();
	const second = await rows.nth(1).innerText();
	await foot.getByRole('link', { name: 'Show 25 more' }).click();
	await expect(rows).toHaveCount(50);
	expect(await rows.nth(1).innerText()).toBe(second);
	await expect(rows.nth(1).getByRole('checkbox')).toBeChecked();
	await expect(page.getByRole('group', { name: 'With the ticked items' }).getByText('2 ticked')).toBeVisible();
	// The keyboard goes on from the first new row, and the page has not jumped to the top.
	await expect.poll(() => rows.nth(25).evaluate((r) => r.contains(document.activeElement))).toBe(true);
	expect(await page.evaluate(() => scrollY)).toBeGreaterThan(600);
	await foot.getByRole('link', { name: 'Show all 90' }).click();
	await expect(rows).toHaveCount(90);
	await expect(foot).toContainText('All 90 shown');
	expect(new Set(await rows.locator('a.code').allInnerTexts()).size).toBe(90);

	// Ten at a time, here and on every list, and the search stays.
	await foot.getByRole('button', { name: '10 at a time' }).click();
	await expect(rows).toHaveCount(10);
	expect(page.url()).toContain('q=Longlist');
	expect(page.url()).not.toContain('more=');
	await expect(foot.getByRole('button', { name: '10 at a time' })).toHaveAttribute('aria-pressed', 'true');
	await page.goto('/admin/models?q=');
	expect(await page.locator('main .table-wrap tbody tr').count()).toBeLessThanOrEqual(15);

	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		for (const path of ['/admin/items?q=Longlist', '/admin/models', '/admin/borrowers', '/admin/bookings?show=all', '/admin/kits', '/admin']) {
			await page.goto(path);
			await axe(page, `${path} ${scheme}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(321);
		}
	}
	await page.emulateMedia({ colorScheme: 'light' });

	// Without JavaScript: the same links and buttons, plain.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), viewport: { width: 390, height: 844 } });
	const p = await plain.newPage();
	await p.goto('/admin/items?q=Longlist');
	await expect(p.locator('main .table-wrap tbody tr')).toHaveCount(10);
	await p.getByRole('link', { name: 'Show 10 more' }).click();
	await expect(p).toHaveURL(/more=20#more-10$/);
	await expect(p.locator('main .table-wrap tbody tr')).toHaveCount(20);
	await p.getByRole('button', { name: '25 at a time' }).click();
	await expect(p.locator('main .table-wrap tbody tr')).toHaveCount(25);
	await plain.close();
});

test('on a phone the whole row opens the record, and what else is in it still works', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/borrowers');
	const row = page.locator('main .table-wrap tbody tr').first();
	const box = (await row.boundingBox())!;
	// Its tick is above the row's own press.
	await row.getByRole('checkbox').check();
	await expect(row.getByRole('checkbox')).toBeChecked();
	await expect(page).toHaveURL(/\/borrowers$/);
	await page.mouse.click(box.x + box.width * 0.6, (await row.boundingBox())!.y + 12);
	await expect(page).toHaveURL(/\/borrowers\/\d+$/);
});
