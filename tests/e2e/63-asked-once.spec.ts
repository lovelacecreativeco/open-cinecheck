// A student already here is never added twice by a class roster, an answer on the import page is never lost, and a
// refused undo is answered on the Scan page.
import { expect, test } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

test('a roster asks before it adds somebody of the same name', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Wren Okafor');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await expect(page).toHaveURL(/borrower=\d+/);
	await install(page, 'Class rosters');
	await page.goto('/admin/p/rosters');
	await page.getByLabel('Roster file (CSV)').setInputFiles({ name: 'class.csv', mimeType: 'text/csv', buffer: Buffer.from('Class,Student name,Student email,Student ID\nEditing 1,Wren Okafor,wren@example.edu,700321\nEditing 1,Tam Birch,tam@example.edu,700322\n') });
	await page.getByRole('button', { name: 'Check the roster' }).click();
	await expect(page.getByText('Wren Okafor is already here. The same person?')).toBeVisible();
	const who = page.getByLabel(/^Wren Okafor \(line 2\)/);
	await expect(who.locator('option:checked')).toHaveText(/^Same person: Wren Okafor, no email yet/);
	await axe(page, 'roster asks');
	await page.setViewportSize({ width: 320, height: 800 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByRole('button', { name: 'Import 2 rows' }).click();
	await expect(page.getByRole('status').filter({ hasText: /1 person added/ })).toBeVisible();
	await page.goto('/admin/borrowers?q=Wren');
	await expect(page.getByRole('link', { name: 'Wren Okafor' })).toHaveCount(1);
	await uninstall(page, 'Class rosters');
});

test('the import page: a count after a name is asked about, and the same list is known the second time', async ({ page }) => {
	await ready(page);
	const check = async (text: string) => {
		await page.goto('/admin/sheets?sheet=items');
		await page.getByLabel('Paste your gear list').fill(text);
		await page.getByRole('button', { name: 'Check it' }).click();
	};
	await check('2 Asked clamps\n');
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('2 items added')).toBeVisible();
	const list = 'GRIP\nELECTRIC\nAsked clamp 6\n3 Asked sandbags\n2 Asked flag\n1 Asked flags\n';
	await check(list);
	await expect(page.getByLabel('Asked clamp 6 is 6 of Asked clamps')).toBeChecked();
	await page.getByLabel('Asked flags is Asked flag').uncheck();
	await page.getByLabel(/^Asked sandbags/).check();
	await axe(page, 'questions');
	await expect(page.getByLabel(/^GRIP/)).toBeChecked();
	// Worked out again, every answer stays.
	await page.getByRole('button', { name: /^See the numbers/ }).click();
	await expect(page.getByLabel('Asked flags is Asked flag')).not.toBeChecked();
	await expect(page.getByLabel(/^Asked sandbags/)).toBeChecked();
	await expect(page.getByText('“Asked clamp 6” now counts as 6 of “Asked clamps”')).toBeVisible();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText(/9 items and 3 counted pieces added/).first()).toBeVisible();
	await check(list);
	await expect(page.getByText('This file is in already')).toBeVisible();
});

test('sign in says where to get help with a forgotten password', async ({ page, context }) => {
	await context.clearCookies();
	await page.goto('/admin/signin');
	await expect(page.getByText(/^Forgot your password\?/)).toBeVisible();
	await axe(page, 'sign in');
});
