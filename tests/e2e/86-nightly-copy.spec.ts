// The nightly copy on Settings → Backup: turned on, one made by hand, downloaded, and off again. SQLite only.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test.skip(!!process.env.E2E_PG, 'Postgres is copied outside the program');

test('turn the nightly copy on, make one now and download it', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/backups');
	await expect(page.getByText('No copies yet.')).toBeVisible();
	await page.getByLabel('Make a copy every night').check();
	await page.getByLabel('At', { exact: true }).selectOption({ label: '2 AM' });
	await page.getByLabel('Copies to keep').fill('5');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved. The next copy is made by itself.')).toBeVisible();
	await page.getByRole('button', { name: 'Make a copy now' }).click();
	await expect(page.getByText('The copy is made, opened and checked.')).toBeVisible();
	const link = page.getByRole('link', { name: /^Download the copy of/ }).first(), href = (await link.getAttribute('href'))!;
	const got = await page.request.get(href);
	expect(got.status()).toBe(200);
	expect((await got.body()).subarray(0, 15).toString()).toBe('SQLite format 3');
	expect((await page.request.get('/admin/settings/backup?copy=../gear.db')).status()).toBe(404);
	await axe(page, 'nightly copies');
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	// Nobody signed out gets one.
	const out = await browser.newContext({ baseURL: new URL(page.url()).origin });
	const no = await out.request.get(href, { maxRedirects: 0 });
	expect(no.status()).not.toBe(200);
	await out.close();
	await page.reload();
	await expect(page.getByLabel('Make a copy every night')).toBeChecked();
	await expect(page.getByLabel('Copies to keep')).toHaveValue('5');
	await page.getByLabel('Make a copy every night').uncheck();
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved. No copies are made at night.')).toBeVisible();
});
