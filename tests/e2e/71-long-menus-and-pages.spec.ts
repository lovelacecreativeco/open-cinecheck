// A menu past 40 choices has a box that narrows it, keeps what was chosen and still works whole without JavaScript; a
// calendar shows one day at a time; many labs are a line each, and their rules one lab at a time. On a phone.
import { expect, test } from '@playwright/test';
import { axe, install, ready } from './helpers';

test('typing narrows a long menu, keeps the choice made, and picks the only match', async ({ page, browser }) => {
	await ready(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/settings/general');
	await page.waitForLoadState('networkidle');
	const zone = page.locator('select[name="time_zone"]');
	const find = page.getByRole('searchbox', { name: 'Find in time zones' });
	const was = await zone.inputValue();
	const all = await zone.locator('option').count();
	expect(all).toBeGreaterThan(40);
	await find.fill('argentina');
	const few = await zone.locator('option').count();
	expect(few).toBeGreaterThan(2);
	expect(few).toBeLessThan(30);
	// Looking changes nothing until something is picked.
	expect(await zone.inputValue()).toBe(was);
	await find.fill('america honolulu');
	await expect(page.getByText('Nothing matches “america honolulu”.')).toBeVisible();
	expect(await zone.inputValue()).toBe(was);
	await find.fill('honolulu');
	await expect(page.getByText('One match: chosen.')).toBeVisible();
	await expect(zone).toHaveValue('Pacific/Honolulu');
	// Emptying the box brings the whole menu back, with the choice still made.
	await find.fill('');
	await expect(zone.locator('option')).toHaveCount(all);
	await expect(zone).toHaveValue('Pacific/Honolulu');
	await axe(page, 'a long menu');

	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const bare = await plain.newPage();
	await bare.goto('/admin/settings/general');
	await expect(bare.locator('select[name="time_zone"] option')).toHaveCount(all);
	await expect(bare.locator('select[name="time_zone"]')).toHaveValue(was);
	await expect(bare.locator('input[aria-label="Find in time zones"]')).toBeHidden();
	await plain.close();
});

test('a choice saved twice stays the choice shown', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/kits/models');
	await page.locator('main tbody tr a[href^="/admin/kits/models/"]').first().click();
	await page.waitForLoadState('networkidle');
	const main = page.locator('#main-model');
	const fold = page.locator('details:has(#main-model):not([open]) > summary').first();
	if (await fold.count()) await fold.click();
	const pick = await main.locator('option').nth(1).getAttribute('value');
	await main.selectOption(pick!);
	for (let i = 0; i < 2; i++) {
		await page.locator('form:has(#main-model) button').first().click();
		await page.waitForLoadState('networkidle');
		await expect(main).toHaveValue(pick!);
	}
});

test('the calendar shows a day at a time, and the whole week starts short', async ({ page }) => {
	await ready(page);
	await install(page, 'Calendar');
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/p/calendar');
	const days = page.getByRole('navigation', { name: 'Which days' });
	const dayNames = page.getByRole('heading', { level: 2, name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), / });
	await expect(dayNames).toHaveCount(7);
	await expect(days.getByRole('link')).toHaveCount(8);
	await days.getByRole('link').nth(3).click();
	await expect(page).toHaveURL(/day=\d{4}-\d\d-\d\d/);
	await expect(dayNames).toHaveCount(1);
	await expect(days.getByRole('link').nth(3)).toHaveAttribute('aria-current', /true|page/);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await axe(page, 'one day of the calendar');
	// A made-up day is the whole week, not an empty page.
	await page.goto('/admin/p/calendar?day=2001-01-01');
	await expect(dayNames).toHaveCount(7);
});

test('many labs are a line each, and their rules one lab at a time', async ({ page }) => {
	await ready(page);
	await install(page, 'Lab check in and out');
	await page.goto('/admin/p/lab-checkin/manage');
	const add = page.locator('form', { has: page.getByRole('button', { name: 'Add the lab' }) });
	for (let i = 1; i <= 8; i++) {
		await add.getByLabel('Name', { exact: true }).fill(`Long lab ${i}`);
		await add.getByRole('button', { name: 'Add the lab' }).click();
		await expect(page.getByText(`Long lab ${i}`).first()).toBeAttached();
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/p/lab-checkin');
	const labs = page.getByRole('table', { name: 'Labs' });
	await expect(labs.getByRole('row').filter({ hasText: 'Long lab 8' })).toBeVisible();
	await expect(page.getByText('Nobody.')).toBeVisible();
	await axe(page, 'many labs');
	await page.goto('/admin/p/lab-checkin/manage');
	await page.getByLabel('Lab', { exact: true }).selectOption({ label: 'Long lab 5' });
	await page.getByRole('button', { name: 'Show its rules' }).click();
	await expect(page.getByRole('heading', { name: 'Long lab 5: its rules' })).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
