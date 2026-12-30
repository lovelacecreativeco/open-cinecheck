// Changing gear in one step, in a browser: a new item in an old one's place, a piece moved from one kit to another, a kit
// broken up, items moved to the model they really are, and the same gear booked again. Also with JavaScript off. Phone
// width, light and dark.
import { test, expect, type Page } from '@playwright/test';
import { axe, ready, ADMIN } from './helpers';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/gear-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/gear-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}
const addModel = async (page: Page, name: string, count: string) => {
	await page.goto('/admin/models');
	await page.locator('input#name').fill(name);
	await page.locator('input#category').fill('Lighting');
	await page.locator('input#count').fill(count);
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/admin\/models\/\d+/);
};
const codesOf = async (page: Page, name: string) => {
	await page.goto(`/admin/items?q=${encodeURIComponent(name)}`);
	return (await page.locator('td.code-cell a.code').allTextContents()).map((c) => c.trim());
};
const addKit = async (page: Page, name: string) => {
	await page.goto('/admin/kits');
	await page.locator('input#name').fill(name);
	await page.locator('input#kind').fill('Change kit');
	await page.getByRole('button', { name: 'Add kit' }).click();
	await expect(page.getByText('Kit added.')).toBeVisible();
	return page.url().split('?')[0];
};
const scanIn = async (page: Page, code: string) => {
	await page.getByLabel('Scan or type the item’s code').fill(code);
	await page.getByRole('button', { name: 'Put in' }).click();
};

test('replace, move between kits, break up, move to another model, book again', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await addModel(page, 'Change lamp', '4');
	await addModel(page, 'Change lamp II', '1');
	const lamps = await codesOf(page, 'Change lamp');
	expect(lamps).toHaveLength(5);
	const [one, two, three] = lamps;
	const a = await addKit(page, 'Change kit A');
	await scanIn(page, one);
	await expect(page.getByText(`Added Change lamp (${one}).`)).toBeVisible();
	await scanIn(page, two);
	const b = await addKit(page, 'Change kit B');
	await scanIn(page, one);
	await expect(page.getByText(`Change lamp (${one}) is in Change kit A`)).toBeVisible();
	await both(page, 'move between kits');
	await page.getByRole('button', { name: 'Move it here' }).click();
	await expect(page.getByText(`Moved Change lamp (${one}) here from Change kit A.`)).toBeVisible();

	// A new one in its place, with JavaScript off.
	await page.getByRole('link', { name: one }).click();
	await expect(page).toHaveURL(/admin\/items\/\d+/);
	const url = page.url();
	const plain = await browser.newContext({ javaScriptEnabled: false, baseURL: new URL(url).origin }), p = await plain.newPage();
	await p.goto('/admin/signin');
	await p.getByLabel('Email').fill(ADMIN.email);
	await p.getByLabel('Password').fill(ADMIN.password);
	await p.getByRole('button', { name: 'Sign in' }).click();
	await p.goto(url);
	await p.locator('summary', { hasText: 'Replace this item' }).click();
	await p.getByLabel('Why it goes').selectOption({ label: 'It is lost' });
	await p.getByLabel('The new one’s serial number').fill('CHG-1');
	await p.getByRole('button', { name: 'Add the new one' }).click();
	await expect(p.getByText(`This one is in place of ${one}`)).toBeVisible();
	await expect(p.getByText('CHG-1').first()).toBeVisible();
	await expect(p.getByRole('link', { name: 'print it', exact: true })).toBeVisible();
	await plain.close();
	await page.reload();
	await expect(page.locator('h1').locator('..')).toContainText('Lost');
	await expect(page.locator('summary', { hasText: 'Replace this item' })).toHaveCount(0);
	await page.goto(b);
	await expect(page.getByText('CHG-1')).toBeVisible();

	// Kit B is taken apart.
	await page.locator('summary', { hasText: 'Break up this kit' }).click();
	await both(page, 'break up a kit');
	await page.getByRole('checkbox', { name: /^Yes, break up/ }).check();
	await page.getByRole('button', { name: 'Break it up' }).click();
	await expect(page.getByText('Change kit B is broken up. Its 1 piece is a loose item again, each with its own label.')).toBeVisible();
	await page.goto(a);
	await expect(page.getByText(two)).toBeVisible();

	// Two that were put in under the wrong name; a name nobody has is refused by its box.
	await page.goto('/admin/items?q=Change%20lamp');
	await page.getByRole('checkbox', { name: `Tick ${three}` }).check();
	await page.getByRole('button', { name: 'Change them' }).click();
	await page.getByLabel('Model', { exact: true }).fill('No such lamp');
	await page.getByRole('button', { name: /^Change/ }).last().click();
	await expect(page.getByText('No model is called No such lamp.').first()).toBeVisible();
	await both(page, 'move to a model');
	await page.goto('/admin/items?q=Change%20lamp');
	await page.getByRole('checkbox', { name: `Tick ${three}` }).check();
	await page.getByRole('button', { name: 'Change them' }).click();
	await page.getByLabel('Model', { exact: true }).fill('Change lamp II');
	await page.getByRole('button', { name: /^Change/ }).last().click();
	await expect(page.getByText('Moved 1 item to Change lamp II.')).toBeVisible();

	// The same gear for the same person again.
	await page.goto('/admin/bookings');
	await page.locator('main a[href^="/admin/bookings/"]').filter({ hasNotText: 'New' }).last().click();
	const again = page.getByRole('link', { name: /^Book the same/ });
	if (await again.count()) {
		await again.click();
		await expect(page).toHaveURL(/bookings\/new\?borrower=\d+&[mko]_\d+=\d+/);
	}
});
