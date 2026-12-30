// A check on any sheet works without JavaScript, uninstalling a plugin with
// live things asks first, and a roster's first and last names make a borrower's name.
import { test, expect } from '@playwright/test';
import { ready } from './helpers';

test('a Models file checked with JavaScript off shows its answer', async ({ page, browser }) => {
	await ready(page);
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const p = await ctx.newPage();
	await p.goto('/admin/sheets?sheet=models');
	await p.getByLabel('CSV file').setInputFiles({ name: 'models.csv', mimeType: 'text/csv', buffer: Buffer.from('name,category\nR8 no-script slider,Grip\n') });
	await p.getByRole('button', { name: 'Check it' }).click();
	await expect(p.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(p.getByText('Adds 1 model')).toBeVisible();
	await expect(p).toHaveURL(/sheet=models/);
	// Borrowers too, with a roster's First Name and Last Name read as the name.
	await p.goto('/admin/sheets?sheet=borrowers');
	await p.getByLabel('CSV file').setInputFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from('First Name,Last Name,Email\nRonan,Eight,ronan.eight@example.org\n') });
	await p.getByRole('button', { name: 'Check it' }).click();
	await expect(p.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(p.getByText('First Name + Last Name as name')).toBeVisible();
	await ctx.close();
});

test('uninstalling Webhooks with an endpoint asks first, and Keep it keeps it', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	if (!(await page.getByRole('button', { name: 'Uninstall Webhooks' }).count())) await page.getByRole('button', { name: 'Install Webhooks' }).click();
	await page.goto('/admin/p/webhooks');
	if (await page.getByText('No endpoints yet').count()) {
		const box = page.getByLabel('Address to post to');
		if (!(await box.isVisible())) await page.getByText('Add an endpoint', { exact: true }).click();
		await box.fill('https://hooks.example.org/r8');
		await page.getByRole('button', { name: 'Add the endpoint' }).click();
	}
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Webhooks' }).click();
	const ask = page.locator('#plugin-webhooks');
	await expect(ask.getByText('Uninstall Webhooks?')).toBeVisible();
	await expect(ask.getByText(/endpoints? stops? getting events/)).toBeVisible();
	await ask.getByRole('link', { name: 'Keep it' }).click();
	await expect(page.getByRole('button', { name: 'Uninstall Webhooks' })).toBeVisible();
	await page.goto('/admin/settings/plugins/webhooks');
	await expect(page.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeVisible();
});
