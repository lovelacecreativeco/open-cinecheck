// The shop: looking for gear by words and by what it is, a cart that slides in over the page, and the number free kept back.
import { expect, test, type Page } from '@playwright/test';
import { axe, emptyShop, install, onShop, ownGear, ready, uninstall } from './helpers';

const DATES = (() => {
	const d = new Date(Date.now() + 75 * 86_400_000);
	while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
	const day = (n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
	return `from=${day(0)}&to=${day(1)}`;
})();
const LAMPS = ['Kelp lamp', 'Coral lamp'] as const;
const things = (p: Page) => p.getByRole('main').locator('li.product');
const wide = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeAll(async ({ browser }) => {
	const page = await (await browser.newContext()).newPage();
	await ready(page);
	await install(page, 'Storefront');
	// Earlier files leave lamps of their own.
	await emptyShop(page);
	// A field of the program's own, ticked as something customers can filter by.
	await page.goto('/admin/settings/fields');
	await page.getByLabel('Kept on').selectOption('model');
	await page.getByLabel('Name', { exact: true }).fill('Mount');
	await page.getByRole('button', { name: 'Add this field' }).click();
	await expect(page.locator('main')).toContainText('column mount');
	for (const [i, name] of LAMPS.entries()) {
		await ownGear(page, name, 3);
		await onShop(page, name);
		await page.getByLabel('Mount').fill(i ? 'Yoke' : 'Spigot');
		await page.locator('form[action="?/save"]').getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText('Saved.').first()).toBeVisible();
	}
	await page.goto('/admin/settings/plugins/storefront');
	await page.getByRole('group', { name: /^Customers can also filter by/ }).getByLabel('Mount').check();
	await axe(page, 'the shop’s settings');
	await page.getByRole('button', { name: 'Save Storefront settings' }).click();
	await expect(page.getByText('Storefront: settings saved.')).toBeVisible();
	await expect(page.getByRole('group', { name: /^Customers can also filter by/ }).getByLabel('Mount')).toBeChecked();
	await page.context().close();
});
test.afterAll(async ({ browser }) => {
	const page = await (await browser.newContext()).newPage();
	await ready(page);
	await uninstall(page, 'Storefront');
	await page.context().close();
});

test('filters and search narrow the list where it stands, and the address keeps them', async ({ browser }) => {
	const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
	await p.goto(`/gear?${DATES}&q=lamp`);
	await expect(things(p)).toHaveCount(2);
	await p.getByRole('checkbox', { name: /^Spigot/ }).check();
	await expect(things(p)).toHaveCount(1);
	await expect(p).toHaveURL(/f_mount=Spigot/);
	expect(new URL(p.url()).searchParams.get('from')).toBe(new URLSearchParams(DATES).get('from'));
	await axe(p, 'the shop, filtered');
	// The chip takes it off again.
	await p.getByRole('link', { name: /Mount: Spigot/ }).click();
	await expect(things(p)).toHaveCount(2);
	// Typing narrows it, with the cursor still in the box.
	const box = p.getByRole('main').getByRole('searchbox');
	await box.fill('');
	await box.pressSequentially('coral');
	await expect(things(p)).toHaveCount(1);
	await expect(box).toBeFocused();
	await expect(box).toHaveValue('coral');
	await p.context().close();
});

test('the cart slides in over the gear, and its page is there for who goes to it', async ({ browser }) => {
	for (const [width, colorScheme] of [[1280, 'light'], [320, 'dark']] as const) {
		const p = await (await browser.newContext({ viewport: { width, height: 800 }, colorScheme })).newPage();
		await p.goto(`/gear?${DATES}&q=lamp`);
		const at = p.url(), cart = p.getByRole('dialog', { name: 'Cart' });
		const press = p.getByRole('button', { name: 'Add to cart: Kelp lamp' });
		await press.click();
		await expect(cart.getByText('Added Kelp lamp to your cart.')).toBeFocused();
		expect(p.url()).toBe(at);
		await axe(p, `the cart over the gear, ${width} ${colorScheme}`);
		expect(await wide(p)).toBeLessThanOrEqual(0);
		// Changed there: it stays open, and the page under it follows.
		await cart.getByLabel('How many').fill('2');
		await cart.getByRole('button', { name: /^Update/ }).click();
		await expect(cart.getByText('Kelp lamp: now 2 in your cart.')).toBeVisible();
		await p.keyboard.press('Escape');
		await expect(cart).toHaveCount(0);
		expect(p.url()).toBe(at);
		await expect(press).toBeFocused();
		const link = p.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: /^Cart/ });
		await expect(link).toContainText('2');
		// The menu opens the same drawer, and the browser's Back closes it.
		await link.click();
		await expect(cart.getByRole('heading', { name: 'Kelp lamp' })).toBeVisible();
		await p.goBack();
		await expect(cart).toHaveCount(0);
		await expect(p).toHaveURL(at);
		await p.goto('/cart');
		await expect(p.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
		await link.click();
		await expect(cart).toHaveCount(0);
		// Taking a thing off is a trash can that says what it is, big enough for a finger.
		const bin = p.getByRole('button', { name: 'Remove Kelp lamp' }), size = (await bin.boundingBox())!;
		await expect(bin).toHaveText('');
		expect(Math.abs(size.width - size.height)).toBeLessThan(1);
		expect(size.width).toBeGreaterThanOrEqual(24);
		await axe(p, `the cart page, ${width} ${colorScheme}`);
		await bin.click();
		await expect(p.getByText('Took Kelp lamp out of your cart.')).toBeVisible();
		await p.context().close();
	}
});

test('with the number kept back nobody reads it, and asking for too many is said at the box', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins/storefront');
	await page.getByRole('checkbox', { name: /^Show how many are free/ }).uncheck();
	await page.getByRole('button', { name: 'Save Storefront settings' }).click();
	await expect(page.getByText('Storefront: settings saved.')).toBeVisible();
	for (const javaScriptEnabled of [true, false]) {
		const p = await (await browser.newContext({ javaScriptEnabled, viewport: { width: 390, height: 844 } })).newPage();
		const html = await (await p.goto(`/gear?${DATES}&q=lamp`))!.text();
		expect(html).toContain('Free for these dates');
		expect(html).not.toMatch(/\d+ free for these dates|max="3"|free:3/);
		await p.getByLabel('How many of Kelp lamp').fill('9');
		await p.getByRole('button', { name: 'Add to cart: Kelp lamp' }).click();
		await expect(p.getByRole('alert').filter({ hasText: 'There aren’t that many of Kelp lamp free for these dates.' })).toBeInViewport();
		await expect(p.getByLabel('How many of Kelp lamp')).toHaveValue('9');
		await expect(p.getByText('Ask for fewer, or try other dates.')).toBeVisible();
		if (javaScriptEnabled) await axe(p, 'too many asked for');
		await p.getByLabel('How many of Kelp lamp').fill('3');
		await p.getByRole('button', { name: 'Add to cart: Kelp lamp' }).click();
		if (javaScriptEnabled) await expect(p.getByRole('dialog', { name: 'Cart' })).toBeVisible();
		else await expect(p.getByText('Added. You have 3 in your cart.')).toBeVisible();
		await p.goto('/cart');
		await p.getByLabel('How many').fill('4');
		await p.getByRole('button', { name: /^Update/ }).click();
		await expect(p.getByText(/^\W*Not enough of these are free for your dates/)).toBeVisible();
		await expect(p.getByRole('link', { name: 'Continue to checkout' })).toHaveCount(0);
		await p.context().close();
	}
	await page.getByRole('checkbox', { name: /^Show how many are free/ }).check();
	await page.getByRole('button', { name: 'Save Storefront settings' }).click();
	await expect(page.getByText('Storefront: settings saved.')).toBeVisible();
});

test('without JavaScript the filters are a form, and the cart is a page', async ({ browser }) => {
	const p = await (await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } })).newPage();
	await p.goto(`/gear?${DATES}&q=lamp`);
	await p.locator('summary').filter({ hasText: 'Filter' }).click();
	await p.getByRole('checkbox', { name: /^Yoke/ }).check();
	await p.getByRole('button', { name: /^Show/ }).first().click();
	await expect(things(p)).toHaveCount(1);
	await expect(things(p)).toContainText('Coral lamp');
	expect(await wide(p)).toBeLessThanOrEqual(0);
	await p.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: /^Cart/ }).click();
	await expect(p).toHaveURL(/\/cart/);
	await p.context().close();
});
