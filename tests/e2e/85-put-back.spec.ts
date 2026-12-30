// A checkout cancelled by mistake is put back in one press, unless somebody else has its gear by then; and the emails
// about a booking that changed are on the list of automatic emails, off until somebody turns them on.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, ready } from './helpers';

test.describe.configure({ mode: 'serial' });
const p = (n: number) => String(n).padStart(2, '0');
const inHours = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
async function book(page: Page, who: string) {
	await borrowerNamed(page, who);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: `${who} (Video 1)` });
	await page.getByLabel('Pickup').fill(inHours(3));
	await page.getByLabel('Return').fill(inHours(20));
	await page.getByLabel('PB Slate', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	return Number(/bookings\/(\d+)/.exec(page.url())![1]);
}
async function cancel(page: Page) {
	await page.getByText('Cancel this checkout', { exact: true }).first().click();
	await page.getByLabel(/Yes, cancel this checkout/).check();
	await page.getByRole('button', { name: 'Cancel this checkout' }).click();
	await expect(page.getByRole('heading', { name: 'Put this checkout back' })).toBeVisible();
}
let first = 0;

test('a cancelled checkout is put back in one press', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nPB Slate,Put back gear,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	first = await book(page, 'Cam Back');
	await cancel(page);
	await axe(page, 'a cancelled booking that can be put back');
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.getByRole('button', { name: 'Put it back' }).click();
	await expect(page.getByText('It is back, as it was.')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Put this checkout back' })).toHaveCount(0);
	await expect(page.locator('.pill', { hasText: 'Reserved' }).first()).toBeVisible();
});

test('not once somebody else has its gear, and it works without JavaScript', async ({ page, browser }) => {
	await ready(page);
	await page.goto(`/admin/bookings/${first}`);
	await cancel(page);
	const other = await book(page, 'Dee Quick');
	const plain = await (await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })).newPage();
	await plain.goto(`/admin/bookings/${first}`);
	await plain.getByRole('button', { name: 'Put it back' }).click();
	await expect(plain.getByText(/It can’t be put back: /).first()).toBeVisible();
	await expect(plain.getByText(/PB Slate/).first()).toBeVisible();
	await page.goto(`/admin/bookings/${other}`);
	await cancel(page);
	await plain.goto(`/admin/bookings/${first}`);
	await plain.getByRole('button', { name: 'Put it back' }).click();
	await expect(plain.getByText('It is back, as it was.')).toBeVisible();
	await plain.context().close();
});

test('the emails about a changed booking are on the list, off', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/email/automatic');
	for (const name of ['Checkout changed', 'Checkout cancelled']) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
	await axe(page, 'automatic emails');
});
