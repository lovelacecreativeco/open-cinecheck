// "Is it free next week?": two weeks on a model's page, with who holds it, and the way to it from an item.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('a model says what is free each day and who has it, and links to a booking with it', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill('Dolly track');
	await page.getByLabel(/^How many/).fill('2');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page.getByText('Model added.')).toBeVisible();
	const model = page.url().split('?')[0];
	const days = page.getByRole('list', { name: 'Free on each day' }).getByRole('listitem');
	await expect(days).toHaveCount(14);
	await expect(page.getByText('2 free on every one of these days.')).toBeVisible();
	await expect(page.getByText(/Nobody has Dolly track or has booked it/)).toBeVisible();
	// A booking of one for three days from the day after tomorrow.
	const id = model.split('/').pop();
	const day = (n: number, t: string) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${t}`; };
	await page.goto(`/admin/bookings/new?m_${id}=1&pickup=${day(2, '09:00')}&return=${day(4, '16:00')}`);
	await expect(page.locator(`[name="m_${id}"]`)).toHaveValue('1');
	await page.goto(model);
	await page.getByRole('link', { name: 'Next two weeks' }).click();
	await expect(page.getByRole('link', { name: 'Two weeks before' })).toBeVisible();
	await expect(days).toHaveCount(14);
	await axe(page, 'when a model is free');
	await page.getByRole('link', { name: 'Two weeks before' }).click();
	await expect(page.getByRole('link', { name: 'Two weeks before' })).toHaveCount(0);
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.goto(model);
	await page.locator('main a[href^="/admin/items/"]').first().click();
	await page.getByRole('link', { name: 'When one is free' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/models/${id}#free-h$`));
});
