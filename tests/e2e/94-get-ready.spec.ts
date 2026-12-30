// Gear got ready before its pickup, in a browser: set aside by its label, by hand and by number, said on Today and
// the item's page, refused for somebody else until they say so, then handed over in one press. Checked at phone width in
// light and dark, and once with JavaScript off.
import { test, expect, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

const CAM = 'Ready test camera', BAGS = 'Ready test sandbag';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/ready-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/ready-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}

async function newModel(page: Page, name: string, kept: 'serial' | 'bulk', count: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('Keep it as').selectOption(kept);
	await page.getByLabel('How many').fill(count);
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
}
/** Books for Ada, in local time from now, and gives the booking's address. */
async function book(page: Page, from: Date, to: Date, lines: Array<[string, number]>) {
	const wall = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	await page.goto(`/admin/bookings/new?pickup=${wall(from)}&return=${wall(to)}`);
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	for (const [name, n] of lines) await page.getByLabel(name, { exact: false }).last().fill(String(n));
	await page.getByRole('button', { name: /^(Make the checkout|Book it|Reserve)/ }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}

test('set aside, said everywhere, not taken by mistake, and handed over in one press', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await newModel(page, CAM, 'serial', '3');
	const codes = (await page.locator('tbody tr .code').allInnerTexts()).map((c) => c.trim());
	expect(codes).toHaveLength(3);
	await newModel(page, BAGS, 'bulk', '20');
	const H = 3_600_000, later = await book(page, new Date(Date.now() + 72 * H), new Date(Date.now() + 96 * H), [[CAM, 2], [BAGS, 6]]);
	const no = /\d+$/.exec(later)![0];

	// Before its day the scan box sets aside; nothing goes out.
	await page.goto(later);
	const box = page.getByLabel('Scan what you take off the shelf');
	await box.fill(codes[0]);
	await box.press('Enter');
	await expect(page.getByText('1 of 8 ready.').first()).toBeVisible();
	const list = page.getByRole('region', { name: /^Set aside: 1 of 8/ });
	await expect(list).toContainText(codes[0]);
	await expect(page.getByRole('region', { name: 'Items handed over' })).not.toContainText(codes[0]);

	// The next by hand from its line, with no label; the counted ones by number, with JavaScript off.
	await page.getByText(/^No label to scan\? Set one aside/).first().click();
	await page.getByRole('button', { name: `Set aside ${codes[1]}, ${CAM}` }).click();
	await expect(page.getByRole('region', { name: /^Set aside: 2 of 8/ })).toBeVisible();
	await both(page, 'half ready');
	const plain = await (await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })).newPage();
	await plain.goto(later);
	const counted = plain.getByRole('region', { name: /^Counted/ });
	await counted.getByLabel('Set aside').fill('6');
	await counted.getByRole('button', { name: 'Set aside' }).click();
	await expect(plain.getByRole('region', { name: 'Everything is ready' })).toContainText(`6 × ${BAGS}`);
	// Taken off and put back, still with JavaScript off.
	await plain.getByRole('button', { name: `Remove ${codes[1]} from the list` }).click();
	await expect(plain.getByText('Taken off the list. It stays on the checkout')).toBeVisible();
	await plain.getByLabel('Scan what you take off the shelf').fill(codes[1]);
	await plain.getByRole('button', { name: 'Set aside', exact: true }).first().click();
	await expect(plain.getByRole('region', { name: 'Everything is ready' })).toContainText(codes[1]);
	await plain.context().close();

	// The item's page and the scan page say whose it is.
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(codes[0]);
	await page.getByLabel('Scan a label').press('Enter');
	await expect(page.getByText(`It is set aside for checkout #${no}, for Ada Park`).or(page.getByText(`It is set aside for booking #${no}, for Ada Park`)).first()).toBeVisible();
	await page.getByRole('link', { name: `Open ${codes[0]}` }).first().click();
	await expect(page.locator('.whereabouts')).toContainText('Set aside for Ada Park');

	// Somebody else today: refused with whose it is, then taken in one press.
	const today = await book(page, new Date(Date.now() - 5 * 60_000), new Date(Date.now() + 24 * H), [[CAM, 1]]);
	await page.goto(today);
	await page.getByLabel('Scan an item or kit label').fill(codes[0]);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText(/is set aside for .+ #\d+, for Ada Park/).first()).toBeVisible();
	await both(page, 'refused, set aside');
	await page.getByRole('button', { name: `Take it from #${no} and check it out here` }).first().click();
	await expect(page.getByText(new RegExp(`#${no} needs another one set aside`)).first()).toBeVisible();
	await page.goto(later);
	await expect(page.getByRole('region', { name: 'Set aside: 7 of 8' })).toBeVisible();
	await box.fill(codes[2]);
	await box.press('Enter');
	await expect(page.getByRole('region', { name: 'Everything is ready' })).toBeVisible();

	// They come early: the pickup moves to now and it all goes out.
	await both(page, 'all ready');
	await page.getByRole('button', { name: 'They’re here early: hand over all 8 now' }).click();
	await expect(page.getByText('8 items checked out.')).toBeVisible();
	await expect(page.getByRole('region', { name: 'Items handed over' })).toContainText(codes[2]);
	await expect(page.getByRole('region', { name: 'Everything is ready' })).toHaveCount(0);

	// On the pickup day the scan box checks out; getting it ready first is a link away, and Today says how far it is.
	const soon = await book(page, new Date(Date.now() - 5 * 60_000), new Date(Date.now() + 20 * H), [[BAGS, 3]]);
	await page.goto(soon);
	await page.getByRole('link', { name: 'They aren’t here yet? Get it ready first' }).click();
	await page.getByRole('region', { name: /^Counted/ }).getByLabel('Set aside').fill('2');
	await page.getByRole('region', { name: /^Counted/ }).getByRole('button', { name: 'Set aside' }).click();
	await expect(page.getByRole('region', { name: 'Set aside: 2 of 3' })).toBeVisible();
	await page.goto('/admin?more-pickups=200');
	const row = page.getByRole('region', { name: /^Picking up today/ }).getByRole('listitem').filter({ hasText: `#${/\d+$/.exec(soon)![0]} ` });
	await expect(row).toContainText('2 of 3 ready');
	await both(page, 'today');
	await page.goto(soon);
	await page.getByRole('button', { name: 'Hand over the 2 ready' }).click();
	await expect(page.getByText('2 items checked out.')).toBeVisible();
});
