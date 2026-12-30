// Home as each person arranges it, and the left bar: add, move, resize and remove a widget, notes and shortcuts, the Home
// everybody starts from, the same without JavaScript; Find with Ctrl K, the guides, your account, and the menu on a phone.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, signIn, uninstall, workerPage } from './helpers';

const tools = (page: Page, title: string) => page.getByRole('group', { name: `Arrange ${title}`, exact: true });
const order = (page: Page) => page.locator('[data-widget]').evaluateAll((all) => all.map((e) => e.querySelector('[role="group"]')?.getAttribute('aria-label')?.replace('Arrange ', '')));

test('a widget is added, made wider, moved and taken off, and only this person sees it', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Good (morning|afternoon|evening)/);
	await page.getByRole('link', { name: 'Edit Home' }).click();
	await expect(page).toHaveURL(/edit=1/);
	await page.getByRole('link', { name: 'Add a widget' }).click();
	const box = page.getByRole('dialog', { name: 'Add a widget' });
	await box.getByLabel('Search the widgets').fill('gear in num');
	await expect(box.getByRole('group', { name: 'Add it as: Gear in numbers' })).toBeVisible();
	await expect(box.getByRole('group', { name: 'Add it as: Latest activity' })).toHaveCount(0);
	await axe(page, 'Add a widget');
	await box.getByRole('group', { name: 'Add it as: Gear in numbers' }).getByRole('button', { name: 'Half' }).click();
	await expect(box.getByRole('group', { name: 'Width: Gear in numbers' })).toBeVisible();
	await box.getByRole('link', { name: 'Done' }).click();
	await expect(tools(page, 'Gear in numbers')).toBeVisible();
	const before = await order(page), last = before.length - 1;
	expect(before[last]).toBe('Gear in numbers');
	await tools(page, 'Gear in numbers').getByRole('button', { name: 'Move Gear in numbers earlier' }).click();
	await expect.poll(() => order(page)).toEqual([...before.slice(0, last - 1), 'Gear in numbers', before[last - 1]]);
	await tools(page, 'Gear in numbers').getByRole('button', { name: 'Whole' }).click();
	await expect(page.locator('.place.full', { has: tools(page, 'Gear in numbers') })).toHaveCount(1);
	await axe(page, 'arranging Home');

	// Dragged by its handle over the one before it. On a tall screen: with a day's work on it, the one before is long.
	await page.setViewportSize({ width: 1280, height: 2400 });
	const was = (await order(page)).indexOf('Gear in numbers');
	await tools(page, 'Gear in numbers').evaluate((el) => el.scrollIntoView({ block: 'center' }));
	const grip = (await tools(page, 'Gear in numbers').locator('.grip').boundingBox())!, first = (await tools(page, (await order(page))[was - 1]!).boundingBox())!;
	await page.mouse.move(grip.x + 8, grip.y + 8);
	await page.mouse.down();
	await page.mouse.move(first.x + 60, first.y + 40, { steps: 12 });
	const saved = page.waitForResponse((r) => r.request().method() === 'POST');
	await page.mouse.up();
	await expect.poll(async () => (await order(page)).indexOf('Gear in numbers')).toBeLessThan(was);
	await saved;
	await page.setViewportSize({ width: 1280, height: 720 });
	const now = await order(page);
	await page.reload();
	expect(await order(page)).toEqual(now);
	const worker = await workerPage(browser, page);
	await worker.goto('/admin');
	await expect(worker.getByRole('heading', { name: 'Gear in numbers' })).toHaveCount(0);
	await worker.context().close();

	await page.goto('/admin?edit=1');
	await tools(page, 'Gear in numbers').getByRole('button', { name: 'Remove Gear in numbers' }).click();
	await expect(tools(page, 'Gear in numbers')).toHaveCount(0);
	await page.goto('/admin?edit=1');
	await page.locator('summary, button', { hasText: /^Reset/ }).first().click();
	await page.getByRole('dialog').getByRole('button', { name: /^Reset/ }).click();
	await expect(page.locator('summary, button', { hasText: /^Reset/ })).toHaveCount(0);
});

test('pointing at an area shows its pages, so any page is one press away', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin');
	const bar = page.getByRole('navigation', { name: 'Areas' }), menu = page.getByRole('navigation', { name: 'Main' });
	const wide = await page.locator('main').evaluate((e) => e.getBoundingClientRect().left);
	await expect(menu).toBeHidden();
	await bar.getByRole('link', { name: /^Resources/ }).hover();
	await expect(menu.getByRole('link', { name: 'Labels', exact: true })).toBeVisible();
	expect(await page.locator('main').evaluate((e) => e.getBoundingClientRect().left)).toBe(wide);
	await axe(page, 'an area pointed at');
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await bar.getByRole('link', { name: /^Operations/ }).hover();
	await menu.getByRole('link', { name: 'Who has what', exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/who/);
	// Beside a page it takes the menu's place, and gives it back.
	await bar.getByRole('link', { name: /^Settings/ }).hover();
	await expect(menu.getByRole('link', { name: 'Plugins', exact: true })).toBeVisible();
	await expect(menu.getByRole('link', { name: 'Who has what', exact: true })).toBeHidden();
	await page.locator('main h1').first().hover();
	await expect(menu.getByRole('link', { name: 'Who has what', exact: true })).toBeVisible();
	await expect(menu.getByRole('link', { name: 'Plugins', exact: true })).toBeHidden();
});

test('shortcuts are chosen, and a view of a widget stays chosen', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin?edit=shortcuts');
	const box = page.getByRole('dialog', { name: 'Choose your shortcuts' });
	await box.getByRole('button', { name: 'Add Guides' }).click();
	await expect(box.getByRole('button', { name: 'Remove Guides' })).toBeVisible();
	// Moved up and down by the handle: dragged, with the keys, and by a press on it and then on the place it should have.
	const names = () => box.locator('[data-href] .name').evaluateAll((all) => all.map((e) => e.firstChild!.textContent!.trim()));
	const handle = (name: string) => box.getByRole('button', { name: new RegExp(`^Move ${name}, number`) });
	const kept = async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(700); await page.reload(); return names(); };
	const was = await names(), n = was.length;
	expect(was[n - 1]).toBe('Guides');
	await expect(box.getByRole('button', { name: /earlier|later/ })).toHaveCount(0);
	await handle('Guides').scrollIntoViewIfNeeded();
	const from = (await handle('Guides').boundingBox())!, to = (await handle(was[1]).boundingBox())!;
	await page.mouse.move(from.x + 10, from.y + 10);
	await page.mouse.down();
	await page.mouse.move(to.x + 10, to.y + 2, { steps: 15 });
	await expect(handle('Guides')).toHaveAccessibleName(`Move Guides, number 2 of ${n}`);
	await page.mouse.up();
	const dragged = [was[0], 'Guides', ...was.slice(1, n - 1)];
	expect(await names()).toEqual(dragged);
	expect(await kept()).toEqual(dragged);
	await handle('Guides').focus();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(handle('Guides')).toBeFocused();
	const down = [was[0], was[1], was[2], 'Guides', ...was.slice(3, n - 1)];
	expect(await kept()).toEqual(down);
	await handle('Guides').click();
	await expect(handle('Guides')).toHaveAttribute('aria-pressed', 'true');
	await handle(was[0]).click();
	expect(await kept()).toEqual(['Guides', ...was.slice(0, n - 1)]);
	await box.getByRole('button', { name: `Remove ${was[1]}`, exact: true }).click();
	await expect(box.getByRole('button', { name: `Add ${was[1]}`, exact: true })).toBeVisible();
	await box.getByRole('searchbox', { name: 'Find a page to add' }).fill('overdue');
	await expect(box.getByRole('button', { name: /^Add .*: Overdue$/ })).toBeVisible();
	await expect(box.getByRole('button', { name: `Add ${was[1]}`, exact: true })).toHaveCount(0);
	await box.getByRole('searchbox', { name: 'Find a page to add' }).fill('');
	await axe(page, 'Choose your shortcuts');
	await page.goto('/admin');
	const mine = page.getByRole('region', { name: 'Shortcuts' });
	await expect(mine.getByRole('link', { name: was[1], exact: true })).toHaveCount(0);
	await mine.getByRole('link', { name: 'Guides' }).click();
	await expect(page).toHaveURL(/\/admin\/learn$/);
	await page.goto('/admin');
	await page.getByRole('region', { name: /^Picking up today/ }).getByRole('combobox').selectOption({ label: 'Next 7 days' });
	await expect(page.getByRole('region', { name: /^Picking up in the next 7 days/ })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('region', { name: /^Picking up in the next 7 days/ })).toBeVisible();
	await page.goto('/admin?edit=shortcuts');
	await page.getByRole('button', { name: 'Back to the usual ones' }).click();
	await expect(page.getByRole('dialog').getByRole('button', { name: `Remove ${was[1]}`, exact: true })).toBeVisible();
	await page.goto('/admin');
	await page.getByRole('region', { name: /^Picking up in the next/ }).getByRole('combobox').selectOption({ label: 'Today' });
	await expect(page.getByRole('region', { name: /^Picking up today/ })).toBeVisible();
});

test('without JavaScript every step is a button, on a narrow phone too', async ({ page, browser }) => {
	await signIn(page);
	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 640 }, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto('/admin?edit=add&q=note');
	await plain.getByRole('group', { name: 'Add it as: Note' }).getByRole('button', { name: 'Half' }).click();
	await plain.goto('/admin?edit=1');
	await expect(tools(plain, 'Note')).toBeVisible();
	await plain.getByLabel('Your note').fill('Lens 4 is sticky');
	await plain.locator('[data-widget]', { has: tools(plain, 'Note') }).getByRole('button', { name: /^(Save|Keep)/ }).click();
	await plain.goto('/admin?edit=shortcuts');
	await plain.getByRole('button', { name: /^Move .+ down$/ }).first().click();
	await expect(plain.getByRole('button', { name: /^Move .+ down$/ }).first()).toBeVisible();
	await plain.goto('/admin');
	await expect(plain.getByText('Lens 4 is sticky')).toBeVisible();
	await page.setViewportSize({ width: 320, height: 640 });
	await page.goto('/admin');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await axe(page, 'Home at 320 px');
	await page.goto('/admin?edit=1');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await tools(page, 'Note').getByRole('button', { name: 'Remove Note' }).click();
	await expect(tools(page, 'Note')).toHaveCount(0);
	await ctx.close();
});

test('the left bar: areas by name, Find with Ctrl K, the guides and your account', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/bookings');
	const bar = page.getByRole('navigation', { name: 'Areas' });
	for (const name of ['Home', 'Operations', 'Resources', 'Education', 'Settings', 'Account']) await expect(bar.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
	await expect(bar.getByRole('link', { name: /^Operations/ })).toHaveAttribute('aria-current', 'true');
	await page.keyboard.press('Control+k');
	const find = page.getByRole('dialog', { name: 'Find' });
	await find.getByRole('searchbox').or(find.getByRole('combobox')).first().fill('label');
	await expect(find.getByRole('link', { name: /^Labels/ }).first()).toBeVisible();
	await axe(page, 'Find');
	await page.keyboard.press('Escape');
	await expect(find).toHaveCount(0);
	await bar.getByRole('link', { name: /^Education/ }).click();
	await page.getByLabel('Search the guides').fill('late gear');
	await page.getByRole('button', { name: 'Search', exact: true }).click();
	await page.getByRole('main').getByRole('link', { name: /Late gear/ }).first().click();
	await expect(page).toHaveURL(/\/admin\/learn\/counter#late-gear$/);
	await axe(page, 'a guide');
	await bar.getByRole('link', { name: /^Account/ }).click();
	await expect(page).toHaveURL(/\/admin\/me$/);
	await page.getByLabel('Name', { exact: true }).fill('Sam Rivera');
	await page.getByRole('button', { name: 'Save name' }).click();
	await expect(page.getByRole('main').getByRole('status').first()).toBeVisible();
	await page.getByLabel(/current password/i).fill('not it at all');
	await page.getByLabel(/new password/i).fill('another long password');
	await page.getByRole('button', { name: 'Change password' }).click();
	await expect(page.getByText('That isn’t your current password.')).toBeVisible();
	await axe(page, 'your account');
});

test('the bar opens to show its names, and stays that way; what is beneath a page folds out and is kept', async ({ page, browser }) => {
	await signIn(page);
	await page.goto('/admin/bookings');
	const bar = page.getByRole('navigation', { name: 'Areas' }), menu = page.getByRole('navigation', { name: 'Main' });
	const width = () => bar.evaluate((e) => e.getBoundingClientRect().width);
	expect(await width()).toBeLessThan(80);
	await bar.getByRole('button', { name: 'Show the names' }).click();
	await expect(bar.getByRole('button', { name: 'Icons only' })).toBeVisible();
	await page.reload();
	expect(await width()).toBeGreaterThan(120);
	await bar.getByRole('button', { name: 'Icons only' }).click();
	await expect(bar.getByRole('button', { name: 'Show the names' })).toBeVisible();

	// The page somebody is on is open, and the view on screen is lit.
	await menu.getByRole('link', { name: 'Overdue', exact: true }).click();
	await expect(page).toHaveURL(/show=overdue$/);
	await expect(menu.locator('[aria-current=page]')).toHaveText('Overdue');
	await expect(menu.getByRole('link', { name: 'Just look it up' })).toBeHidden();
	const scan = menu.locator('summary[aria-label="Under Scan"]');
	await scan.focus();
	await page.keyboard.press('Enter');
	await expect(menu.getByRole('link', { name: 'Just look it up' })).toBeVisible();
	await menu.locator('summary[aria-label^="Under"]').first().click();
	await expect(menu.getByRole('link', { name: 'Overdue', exact: true })).toBeHidden();
	await axe(page, 'the menu with things folded');
	await page.goto('/admin/models');
	await page.goto('/admin/bookings?show=overdue');
	await expect(menu.getByRole('link', { name: 'Just look it up' })).toBeVisible();
	await expect(menu.getByRole('link', { name: 'Overdue', exact: true })).toBeHidden();
	await expect(menu.locator('[aria-current=page]')).toHaveCount(1);

	// A plugin's page beneath one of the program's comes with the plugin and goes with it.
	await page.goto('/admin/labels');
	await expect(menu.getByRole('link', { name: 'Label stocks' })).toHaveCount(0);
	await install(page, 'Label stocks');
	await expect(menu.getByRole('link', { name: 'Label stocks New' })).toBeVisible();
	await page.goto('/admin/labels');
	await menu.getByRole('link', { name: 'Label stocks' }).click();
	await expect(menu.locator('[aria-current=page]')).toHaveText('Label stocks');
	await uninstall(page, 'Label stocks');
	await page.goto('/admin/labels');
	await expect(menu.getByRole('link', { name: 'Label stocks' })).toHaveCount(0);

	// Without JavaScript it folds all the same.
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto('/admin/bookings?show=out');
	await plain.locator('.is-area summary[aria-label="Under Scan"]').click();
	await expect(plain.getByRole('link', { name: 'Just look it up' })).toBeHidden();
	await ctx.close();
});

test('with the arrow keys an area’s pages open beside it, and the way back too', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto('/admin/bookings');
	const rail = page.getByRole('navigation', { name: 'Areas' }), area = rail.getByRole('link', { name: /^Resources/ });
	await area.focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('.is-area a[href]').first()).toBeFocused();
	await expect(page.locator('.is-area').getByRole('link', { name: 'Labels', exact: true })).toBeVisible();
	await page.keyboard.press('ArrowLeft');
	await expect(area).toBeFocused();
	await expect(page.locator('.is-area').getByRole('link', { name: 'Labels', exact: true })).toHaveCount(0);
});

test('on a screen nothing can point at, the left bar starts with its names', async ({ browser, page }) => {
	await signIn(page);
	const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 }, storageState: { cookies: (await page.context().cookies()).filter((c) => c.name !== 'cc_bar'), origins: [] } }), tablet = await ctx.newPage();
	await tablet.goto('/admin/bookings');
	await expect(tablet.locator('.shell')).toHaveClass(/\bnames\b/);
	await ctx.close();
});

test('on a phone the menu holds the same areas', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto('/admin/models');
	await page.locator('summary', { hasText: 'Menu' }).click();
	for (const name of ['Operations', 'Resources', 'Settings']) await expect(page.locator('summary.nav-area-name', { hasText: name })).toBeVisible();
	// Nothing is folded, so every page is one more press: whichever area it is in.
	const menu = page.getByRole('navigation', { name: 'Main' });
	for (const name of ['Scan', 'Checkouts', 'Who has what', 'Students', 'Labels', 'Plugins']) await expect(menu.getByRole('link', { name, exact: true })).toBeVisible();
	await axe(page, 'the menu on a phone');
	// An area folds, and stays folded on this device.
	await page.locator('summary.nav-area-name', { hasText: 'Operations' }).click();
	await expect(menu.getByRole('link', { name: 'Who has what', exact: true })).toBeHidden();
	await page.reload();
	await page.locator('summary', { hasText: 'Menu' }).click();
	await expect(menu.getByRole('link', { name: 'Who has what', exact: true })).toBeHidden();
	await page.locator('summary.nav-area-name', { hasText: 'Operations' }).click();
	await page.getByRole('link', { name: 'Labels', exact: true }).first().click();
	await expect(page).toHaveURL(/\/admin\/labels/);
});
