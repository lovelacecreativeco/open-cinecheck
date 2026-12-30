// A switched-off invoice link says so in words, and back links are a whole
// target on a phone.
import { test, expect } from '@playwright/test';
import { axe, ready } from './helpers';

test('an invoice link while Pricing is uninstalled says it is switched off and who to ask', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	const on = (await page.getByRole('button', { name: 'Uninstall Pricing and invoices' }).count()) > 0;
	if (on) {
		await page.getByRole('button', { name: 'Uninstall Pricing and invoices' }).click();
		// With invoices on record it asks first.
		const sure = page.getByRole('button', { name: 'Uninstall anyway' });
		await expect(sure.or(page.getByRole('button', { name: 'Install Pricing and invoices', exact: true })).first()).toBeVisible();
		if (await sure.isVisible()) await sure.click();
		await expect(page.getByRole('button', { name: 'Install Pricing and invoices', exact: true })).toBeVisible();
	}
	const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	const visitor = await ctx.newPage();
	await visitor.setViewportSize({ width: 320, height: 568 });
	const r = await visitor.goto('/pub/pricing/invoice/0123456789abcdef0123456789abcdef0123456789abcdef');
	expect(r?.status()).toBe(503);
	await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('This page is switched off');
	await expect(visitor.getByText(/switched off right now\. Ask .+ about it\./)).toBeVisible();
	await expect(visitor.getByRole('link', { name: 'Go to Home' })).toHaveCount(0);
	await axe(visitor, 'switched-off link');
	// A plugin that doesn't exist is still a plain 404.
	expect((await visitor.goto('/pub/no-such-plugin/x/y'))?.status()).toBe(404);
	await ctx.close();
	if (on) {
		await page.goto('/admin/settings/plugins');
		await page.getByRole('button', { name: 'Install Pricing and invoices', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Uninstall Pricing and invoices' })).toBeVisible();
	}
});

test('back links and crumbs are 44 px tall on a phone', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 320, height: 568 });
	await page.goto('/admin/settings/plugins/webhooks');
	const back = page.locator('.crumbs a, main > p.back:first-child a, .back a').first();
	await expect(back).toBeVisible();
	expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
