import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

// The command card and ID cards at the scan box, gear lent only to a group, and what staff see of a reported problem.
const shot = async (page: import('@playwright/test').Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };

test('the command card prints, and its codes work in the scan box', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/scan');
	await page.locator('main').getByRole('link', { name: /Command card/ }).click();
	await expect(page).toHaveURL(/\/admin\/scan\/commands/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Command card');
	expect(await page.getByRole('img', { name: /^QR code/ }).count()).toBeGreaterThanOrEqual(5);
	await axe(page, 'the command card');
	await shot(page, 'commands');
	await page.setViewportSize({ width: 320, height: 700 });
	await axe(page, 'the command card at 320 px');
	await shot(page, 'commands-phone');
	await page.setViewportSize({ width: 1280, height: 900 });

	await page.goto('/admin/scan');
	const box = page.locator('input[name="code"]').first();
	await box.fill('GOLOOKUP');
	await box.press('Enter');
	await expect(page).toHaveURL(/look=1/);
	await page.locator('input[name="code"]').first().fill('GOTODAY');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/admin\/?$/);
});

test('gear lent only to a group says so where it is chosen', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/rules');
	await expect(page.locator('main')).toContainText(/only/i);
	await axe(page, 'the rules, with lending to a group');
	await shot(page, 'rules-lent-only');
});

test('strikes run out and can be shown, both off until chosen', async ({ page }) => {
	await signIn(page);
	await install(page, 'Holds, strikes and no-shows');
	await page.goto('/admin/settings/plugins/holds');
	await expect(page.locator('#ps-holds-show_strikes')).not.toBeChecked();
	await expect(page.locator('#ps-holds-strikes_last')).toHaveValue('0');
	await uninstall(page, 'Holds, strikes and no-shows');
});
