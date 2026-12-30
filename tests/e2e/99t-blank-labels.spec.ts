// Blank labels: made, printed, scanned onto new items and a new kit, and said to be blank until then.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('labels printed ahead go on new gear, with and without JavaScript', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/labels');
	await page.getByLabel('How many', { exact: true }).fill('4');
	await page.getByRole('button', { name: 'Make blank labels' }).click();
	await expect(page).toHaveURL(/\?blank=/);
	await expect(page.getByText('4 blank labels are made. Print them below.')).toBeVisible();
	await expect(page.getByRole('heading', { name: '4 labels: blank, for new gear' })).toBeVisible();
	await axe(page, 'a sheet of blank labels');
	const pdf = await page.request.get(`/admin/labels.pdf?blank=${new URL(page.url()).searchParams.get('blank')}`);
	expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
	const svg = await (await page.request.get(`/admin/labels/sample.svg?blank=${new URL(page.url()).searchParams.get('blank')}`)).text();
	const code = /font-weight="700"[^>]*>([A-Z0-9]{6})</.exec(svg)?.[1] ?? /([A-Z0-9]{6})<\/text>/.exec(svg)![1];

	await page.goto('/admin/models?q=Tripod');
	await page.getByRole('link', { name: 'Tripod', exact: true }).first().click();
	const model = page.url();
	const box = page.getByLabel('Or blank labels that are on them already');
	await box.fill(`${code}\nABC123`);
	await page.getByRole('button', { name: 'Add items' }).click();
	await expect(page.getByText('ABC123 isn’t one of your blank labels', { exact: false }).first()).toBeVisible();
	await expect(box).toHaveValue(`${code}\nABC123`);
	await box.fill(code);
	await page.getByRole('button', { name: 'Add items' }).click();
	await expect(page.locator('main').getByRole('link', { name: code }).first()).toBeVisible();

	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto('/admin/labels');
	expect(await plain.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
	await expect(plain.getByText('3 not on anything yet')).toBeVisible();
	await plain.goto(model);
	expect(await plain.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
	await plain.goto('/admin/labels');
	await plain.getByRole('button', { name: /^Throw away/ }).click();
	await expect(plain.getByText('3 blank labels thrown away.', { exact: false })).toBeVisible();
	await ctx.close();
});
