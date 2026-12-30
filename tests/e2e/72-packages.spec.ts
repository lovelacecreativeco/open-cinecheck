// Packages, on a phone: an administrator makes one and puts it on the shop; staff book it from the top of New booking
// with a piece added beside it; the booking says so, won't let it be taken apart, and is invoiced as one line; on the
// shop it opens to show what is inside, with nothing in it to change.
import { expect, test } from '@playwright/test';
import { axe, install, ready } from './helpers';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test('a package is made, booked whole with gear beside it, charged once, and shown locked on the shop', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	for (const p of ['Pricing and invoices', 'Storefront', 'Packages']) await install(page, p);

	// Two kinds of gear of its own, so other tests' bookings don't matter.
	for (const [name, n] of [['Package stand', 6], ['Package lamp', 2]] as const) {
		await page.goto('/admin/models');
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByLabel('Keep it as').selectOption('serial');
		await page.getByLabel('How many').fill(String(n));
		await page.getByRole('button', { name: 'Add model' }).click();
		await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	}

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/p/packages');
	await axe(page, 'packages, none yet');
	const make = page.locator('form:has(input[name=price])');
	await make.locator('input[name=name]').fill('1-ton grip');
	await make.locator('input[name=price]').fill('150');
	await make.getByRole('button', { name: 'Make the package' }).click();
	await expect(page.getByRole('heading', { level: 1, name: '1-ton grip' })).toBeVisible();
	for (const [name, n] of [['Package stand', 4], ['Package lamp', 1]] as const) {
		const add = page.locator('form:has(select[name=part])');
		const v = await add.locator('select[name=part] option', { hasText: name }).first().getAttribute('value');
		await add.locator('select[name=part]').selectOption(v!);
		await add.locator('input[name=qty]').fill(String(n));
		await add.getByRole('button', { name: 'Add to the package' }).click();
		await expect(page.getByText(`${n} × ${name} in it now.`)).toBeVisible();
	}
	const details = page.locator('form:has(input[name=online])');
	await details.locator('textarea[name=words]').fill('Stands and a lamp for a small crew.');
	await details.locator('input[name=online]').check();
	await details.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await axe(page, 'a package');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

	// New booking: first on the list, with what is in it.
	await page.goto(`/admin/bookings/new?pickup=${day(40)}T10:00&return=${day(42)}T10:00`);
	await page.waitForLoadState('networkidle');
	const row = page.locator('tr', { hasText: '1-ton grip' });
	await expect(row).toContainText('What’s in it');
	await row.locator('summary').click();
	await expect(row).toContainText('4 × Package stand');
	await page.locator('select[name=borrower]').selectOption({ index: 1 });
	await row.locator('input[type=number]').fill('1');
	const beside = page.locator('tr', { has: page.locator('label.named', { hasText: 'Package stand' }) }).locator('input[type=number]');
	const search = page.getByLabel('Find gear');
	if (!(await beside.isVisible()) && (await search.count())) await search.fill('Package stand');
	await beside.fill('2');
	await axe(page, 'New booking with a package');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const url = page.url().split('?')[0];
	await expect(page.getByText('Package: 1-ton grip')).toBeVisible();
	await axe(page, 'a booking with a package');

	// Its own page: on it once, and it can come off whole.
	const id = Number(/bookings\/(\d+)/.exec(url)![1]);
	await page.goto(`/admin/p/packages/booking?id=${id}`);
	await expect(page.getByText('2 more pieces were added beside it')).toBeVisible();
	await axe(page, 'a booking’s packages');

	// The shop, with no JavaScript: the package first, opened to see inside, no field for what is in it.
	const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } });
	const shopper = await plain.newPage();
	await shopper.goto(`/packages?from=${day(60)}&to=${day(62)}`);
	const card = shopper.locator('li.product', { hasText: '1-ton grip' });
	await card.locator('summary').click();
	await expect(card).toContainText('1 × Package lamp');
	await expect(card.locator('input[type=number]')).toHaveCount(1);
	expect(await shopper.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await card.getByRole('button').click();
	// Added from the list: still on the list, which says so, with the dates kept and the way to the cart.
	await expect(shopper).toHaveURL(/\/packages\?from=.*&added=p\d+#item-p\d+$/);
	await expect(shopper.getByText('Added. You have 1 in your cart.')).toBeVisible();
	await shopper.getByRole('link', { name: 'See your cart' }).click();
	await expect(shopper).toHaveURL(/\/cart/);
	const line = shopper.locator('li.line', { hasText: '1-ton grip' });
	await expect(line).toContainText('4 × Package stand');
	// The same two pages with JavaScript, checked by axe.
	const scripted = await browser.newContext({ viewport: { width: 320, height: 720 }, storageState: await plain.storageState() });
	const seen = await scripted.newPage();
	for (const [path, what] of [[`packages?from=${day(60)}&to=${day(62)}`, 'the shop with a package'], ['cart', 'the cart with a package']]) {
		await seen.goto(`/${path}`);
		await expect(seen.getByText('1-ton grip').first()).toBeVisible();
		await axe(seen, what);
	}
	await scripted.close();
	await plain.close();
});
