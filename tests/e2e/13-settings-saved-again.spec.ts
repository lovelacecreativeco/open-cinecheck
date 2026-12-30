// Saving a settings form again and again keeps its ticks and choices.
import { test, expect } from '@playwright/test';
import { ready } from './helpers';

test('Email settings saved three times keep Send with, and leave the booking email as it was', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/email');
	const via = await page.locator('input[name="via"]:checked').getAttribute('value');
	expect(via).toBeTruthy();
	const made = page.locator('#core-booking_made');
	await page.goto('/admin/settings/email/automatic');
	await made.getByRole('button', { name: /^Turn on/ }).click();
	await expect(made.getByText('On', { exact: true })).toBeVisible();
	await page.goto('/admin/settings/email');
	for (let i = 0; i < 3; i++) {
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText('Saved.')).toBeVisible();
		await expect(page.locator(`#via-${via!.replace(':', '\\:')}`)).toBeChecked();
	}
	await page.reload();
	await expect(page.locator('input[name="via"]:checked')).toHaveAttribute('value', via!);
	await page.goto('/admin/settings/email/automatic');
	await expect(made.getByText('On', { exact: true })).toBeVisible();
	// Put it back as it was.
	await made.getByRole('button', { name: /^Turn off/ }).click();
	await expect(made.getByText('Off', { exact: true })).toBeVisible();
});

test('Pricing settings saved three times keep the weekends rule', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	if (!(await page.getByRole('button', { name: 'Uninstall Pricing and invoices' }).count())) await page.getByRole('button', { name: 'Install Pricing and invoices' }).click();
	await page.goto('/admin/settings/plugins/pricing');
	const box = page.locator('#ps-pricing-weekends');
	const open = async () => {
		await expect(box).toBeVisible();
	};
	await open();
	const was = await box.isChecked();
	await box.setChecked(!was);
	for (let i = 0; i < 3; i++) {
		const save = page.getByRole('button', { name: 'Save Pricing and invoices settings' });
		await save.click();
		await expect(save).toBeEnabled();
		await expect(box).toBeChecked({ checked: !was });
	}
	await page.reload();
	await open();
	await expect(box).toBeChecked({ checked: !was });
	await box.setChecked(was);
	const save = page.getByRole('button', { name: 'Save Pricing and invoices settings' });
	await save.click();
	await expect(save).toBeEnabled();
	await page.reload();
	await open();
	await expect(box).toBeChecked({ checked: was });
});
