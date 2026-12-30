// Starting a checkout by scanning, in the browser.
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

async function bookOne(page: Page, model: string) {
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(model, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}

async function freeCode(page: Page, q: string) {
	await page.goto(`/admin/items?q=${encodeURIComponent(q)}`);
	return (await page.locator('tbody tr').filter({ hasNotText: 'kit' }).locator('a.code').allInnerTexts()).map((c) => c.trim());
}

for (const js of [true, false]) {
	test(`the first label scanned right after Book it goes out (JavaScript ${js ? 'on' : 'off'})`, async ({ browser }) => {
		const ctx = await browser.newContext({ javaScriptEnabled: js });
		const page = await ctx.newPage();
		await signIn(page);
		const codes = await freeCode(page, 'Tripod');
		await bookOne(page, 'Tripod');
		// No click and no reload: a keyboard-wedge scanner types into whatever has the focus.
		const box = page.getByLabel('Scan an item or kit label');
		await expect(box).toBeFocused();
		for (const c of codes) {
			await page.keyboard.type(c + '\n', { delay: 0 });
			const answer = page.locator('[data-result]').first();
			await expect(answer).toBeVisible();
			if ((await answer.getAttribute('data-result')) === 'ok') break;
			if (!js) await expect(page.getByLabel('Scan an item or kit label')).toBeFocused();
		}
		await expect(page.locator('[data-result="ok"]').first()).toContainText('is out');
		await ctx.close();
	});
}

test('Start scanning instead: pick the student, scan a label, it is added and goes out', async ({ page }) => {
	await signIn(page);
	const codes = await freeCode(page, 'Tripod');
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Start scanning instead' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1&build=1/);
	await expect(page.getByLabel('Scan an item or kit label')).toBeFocused();
	for (const c of codes) {
		// Wait for this scan's own answer before deciding, so one item goes out, not two.
		const before = await page.locator('.scan-answer').count();
		await page.keyboard.type(c + '\n', { delay: 0 });
		await expect(page.locator('.scan-answer')).toHaveCount(before + 1);
		if ((await page.locator('[data-result]').first().getAttribute('data-result')) === 'ok') break;
	}
	await expect(page.locator('[data-result="ok"] .verdict')).toContainText('Tripod');
	await page.reload();
	await expect(page.getByText(/1 × Tripod/)).toBeVisible();
});
