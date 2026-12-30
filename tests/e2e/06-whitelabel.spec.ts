// White label: a program's word for what it lends shows in the menu, page titles and messages.
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('calling it Props changes the menu, the catalog title and New booking, and back again', async ({ page }) => {
	await signIn(page);
	const setWord = async (w: string) => {
		await page.goto('/admin/settings/general');
		await page.getByLabel('What you lend, as one word for all of it').fill(w);
		await page.getByRole('button', { name: 'Save words' }).click();
		await expect(page.getByText('Saved.')).toBeVisible();
	};
	await setWord('Props');
	// The catalog's menu (the area menu beside the rail shows the current area's pages).
	await page.goto('/admin/models');
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Props', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: 'Props' })).toBeVisible();
	await page.goto('/admin/import');
	await expect(page.getByRole('heading', { level: 1, name: 'Short props list' })).toBeVisible();
	await setWord('Gear');
	await page.goto('/admin/models');
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Gear', exact: true })).toBeVisible();
});

test('the agreement’s wording is edited as formatted text, and bold shows on the sign page', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Install Checkout agreement' }).click();
	await expect(page.getByText('Checkout agreement is installed.')).toBeVisible();
	await page.goto('/admin/p/checkout-agreement');
	await page.locator('summary', { hasText: 'Change the wording' }).click();
	const ed = page.getByRole('textbox', { name: 'Sections' });
	await expect(ed).toBeVisible();
	await expect(ed.locator('h3').first()).toHaveText('Taking care of the gear');
	// A new section at the end, its heading made with the toolbar, a bold word with the keyboard.
	await ed.locator('p').last().click();
	// The caret to the end of the last paragraph (End only reaches the end of the line it's on, and the paragraph wraps).
	await ed.evaluate((el) => { const p = el.querySelectorAll('p'); const r = document.createRange(); r.selectNodeContents(p[p.length - 1]); r.collapse(false); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); });
	await page.keyboard.press('Enter');
	await page.keyboard.type('Returning keys');
	await page.getByRole('button', { name: 'Section heading' }).click();
	await page.keyboard.press('Enter');
	await page.keyboard.type('Keys come back ');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type('the same day');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type('.');
	await page.getByRole('button', { name: /^Save as version/ }).click();
	await expect(page.getByText(/Saved as version \d+/)).toBeVisible();
	await page.locator('summary', { hasText: /^Read it as \w+ see it$/ }).click();
	await expect(page.getByRole('heading', { name: 'Returning keys' })).toBeVisible();
	await expect(page.locator('.preview strong', { hasText: 'the same day' })).toBeVisible();
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Checkout agreement' }).click();
	await expect(page.getByText('Checkout agreement is uninstalled.')).toBeVisible();
});
