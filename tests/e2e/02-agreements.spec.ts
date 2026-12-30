// The two agreement plugins, in the browser: a refused scan waits, the borrower signs at the counter, the waiting
// gear goes out in one press, a change of gear makes the signature stale, and both sign pages pass axe.
import { expect, test, type Page } from '@playwright/test';
import { axe, signIn } from './helpers';

async function importRows(page: Page, rows: string) {
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${rows}\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
}
async function codesOf(page: Page, model: string): Promise<string[]> {
	await page.goto(`/admin/items?q=${encodeURIComponent(model)}`);
	return (await page.locator('tbody a.code').allInnerTexts()).map((t) => t.trim());
}
async function switchPlugin(page: Page, name: string, on: boolean) {
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: `${on ? 'Install' : 'Uninstall'} ${name}`, exact: true }).click();
	await expect(page.getByText(`${name} is ${on ? 'installed' : 'uninstalled'}.`)).toBeVisible();
}
async function book(page: Page, who: string, model: string, qty: number): Promise<string> {
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: who });
	await page.getByLabel(model, { exact: true }).fill(String(qty));
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return /\/bookings\/(\d+)/.exec(page.url())![1];
}
async function scan(page: Page, code: string) {
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
}

test('checkout agreement: waits, signs at the counter, goes out, and goes stale when the gear changes', async ({ page, browser }) => {
	await signIn(page);
	await importRows(page, 'AG Light,Lights,3');
	const codes = await codesOf(page, 'AG Light');
	expect(codes.length).toBe(3);
	await switchPlugin(page, 'Checkout agreement', true);

	const id = await book(page, 'Ada Park (Video 1)', 'AG Light', 1);
	await expect(page.getByText('Checkout agreement not signed')).toBeVisible();
	// The moment: refused, waiting, with a Sign the checkout agreement button beside the refusal.
	await scan(page, codes[0]);
	const answer = page.locator('[data-result="waiting"]');
	await expect(answer).toContainText('hasn’t signed the checkout agreement yet');
	await expect(page.getByRole('heading', { name: 'Waiting to go out' })).toBeVisible();
	await expect(page.locator('.held-list')).toContainText(codes[0]);
	// Each waiting label says what it waits for; nothing is ready yet, so the button waits too.
	await expect(page.locator('.held-list')).toContainText('Waits: Ada Park hasn’t signed the checkout agreement yet.');
	await expect(page.getByRole('button', { name: 'Check out the waiting item' })).toBeDisabled();
	// The answer's Sign the checkout agreement button keeps its own colors (it was black on black), light and dark.
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		const [fg, bg] = await answer.getByRole('link', { name: 'Sign the checkout agreement' }).evaluate((a) => [getComputedStyle(a).color, getComputedStyle(a).backgroundColor]);
		expect(fg, `${scheme}: text on ${bg}`).not.toBe(bg);
	}
	await page.emulateMedia({ colorScheme: null });
	await axe(page, 'checkout page with a held scan');
	await answer.getByRole('link', { name: 'Sign the checkout agreement' }).click();

	await expect(page).toHaveURL(new RegExp(`/admin/p/checkout-agreement/sign\\?booking=${id}`));
	await axe(page, 'checkout sign page');
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await expect(page.locator('#agree-progress')).toContainText('3 of 3 sections agreed');
	await page.getByLabel('Type your full name').fill('ada park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await expect(page.getByText('You’re signing with the name you typed.')).toBeVisible();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();

	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${id}\\?signed=checkout-agreement`));
	await expect(page.getByText('Signed.')).toBeVisible();
	await expect(page.locator('.held-list')).toContainText('Ready to go out.');
	await page.getByRole('button', { name: 'Check out the waiting item' }).click();
	await expect(page.getByText('1 item checked out.')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Waiting to go out' })).toHaveCount(0);

	// Add a second light: the signature is now for an earlier list, so the next scan waits again.
	await page.getByText('Change the number').first().click();
	await page.getByLabel('How many of AG Light').fill('2');
	await page.getByRole('button', { name: 'Save' }).first().click();
	await expect(page.getByText('Updated.')).toBeVisible();
	await expect(page.getByText('Signed for an earlier list of gear')).toBeVisible();
	await scan(page, codes[1]);
	await expect(page.locator('[data-result="waiting"]')).toContainText('signed for an earlier list of gear');

	// Sign again with JavaScript off: the plain form works (tick box for "I can't draw").
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const nojs = await ctx.newPage();
	await nojs.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	await expect(nojs.getByText('The list changed since you signed.')).toBeVisible();
	for (const box of await nojs.locator('.section-agree input').all()) await box.check();
	await nojs.getByLabel('Type your full name').fill('Ada Park');
	await nojs.getByLabel(/I can’t draw a signature/).check();
	await nojs.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(nojs).toHaveURL(new RegExp(`/admin/bookings/${id}\\?signed=`));
	await ctx.close();

	await page.goto(`/admin/bookings/${id}`);
	await page.getByRole('button', { name: 'Check out the waiting item' }).click();
	await expect(page.getByText('1 item checked out.')).toBeVisible();

	// The record keeps both signatures; the older one says it was for an earlier list.
	await page.goto(`/admin/p/checkout-agreement/record?booking=${id}`);
	await expect(page.locator('.record-card')).toHaveCount(2);
	await expect(page.getByText('Covers what is on it now')).toBeVisible();
	await expect(page.getByText('For an earlier list of gear')).toBeVisible();
	await axe(page, 'checkout record');
	await switchPlugin(page, 'Checkout agreement', false);
});

test('checkout sign page passes axe in dark mode at 320 px, with a drawn signature', async ({ page }) => {
	await signIn(page);
	await importRows(page, 'DK Light,Lights,1');
	await switchPlugin(page, 'Checkout agreement', true);
	const id = await book(page, 'Ada Park (Video 1)', 'DK Light', 1);
	await page.setViewportSize({ width: 320, height: 720 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await axe(page, 'checkout sign dark 320');
	// Draw a stroke on the pad: the post carries a PNG under the strict CSP.
	const pad = page.locator('canvas#drawing');
	await pad.scrollIntoViewIfNeeded();
	const r = (await pad.boundingBox())!;
	await page.mouse.move(r.x + 20, r.y + 40);
	await page.mouse.down();
	await page.mouse.move(r.x + 120, r.y + 90, { steps: 8 });
	await page.mouse.move(r.x + 200, r.y + 50, { steps: 8 });
	await page.mouse.up();
	await expect(page.getByText('Signature captured.')).toBeVisible();
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${id}\\?signed=`));
	await page.goto(`/admin/p/checkout-agreement/record?booking=${id}`);
	const img = page.locator('img.drawn');
	await expect(img).toBeVisible();
	expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 800 });
	await switchPlugin(page, 'Checkout agreement', false);
});

test('user agreement: refused until signed on paper, shown on the borrower page, renew date in Settings', async ({ page }) => {
	await signIn(page);
	await importRows(page, 'UA Mic,Audio,1');
	const [code] = await codesOf(page, 'UA Mic');
	await switchPlugin(page, 'User agreement', true);

	const id = await book(page, 'Ada Park (Video 1)', 'UA Mic', 1);
	await scan(page, code);
	await expect(page.locator('[data-result="waiting"]')).toContainText('user agreement yet');

	// The borrower page says so too.
	await page.getByRole('link', { name: /Ada Park’s page|Student’s page|Borrower’s page/ }).first().click();
	await expect(page.getByText(/user agreement isn’t signed|User agreement not signed/)).toBeVisible();

	// Recorded as signed on paper, from the plugin's list.
	await page.goto('/admin/p/user-agreement?q=Ada');
	await axe(page, 'user agreement list');
	const row = page.locator('.people li').filter({ hasText: 'Ada Park' });
	await row.locator('summary', { hasText: 'Signed on paper' }).click();
	await row.getByLabel('Where the paper copy is').fill('Blue binder, front office');
	await row.getByRole('button', { name: 'Record it' }).click();
	await expect(page.getByText('Recorded: Ada Park signed it on paper.')).toBeVisible();

	await page.goto(`/admin/bookings/${id}`);
	await page.getByRole('button', { name: 'Check out the waiting item' }).click();
	await expect(page.getByText('1 item checked out.')).toBeVisible();

	// Settings → User agreement: the renew date is a form, and a bad date is refused.
	await page.goto('/admin/settings/plugins/user-agreement');
	const form = page.locator('form').filter({ has: page.getByLabel('Students sign again every year on') });
	await form.getByLabel('Students sign again every year on').fill('02-30');
	await form.getByRole('button', { name: /Save/ }).click();
	await expect(page.getByText(/choose a month and day/).first()).toBeVisible();
	await switchPlugin(page, 'User agreement', false);
});

test('New booking: find a borrower by typing, with and without JavaScript', async ({ page, browser }) => {
	await signIn(page);
	for (const name of ['Ben Ortiz', 'Cy Lee']) {
		await page.goto('/admin/borrowers/new');
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page).toHaveURL(/\/borrowers\/\d+/);
	}
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Search by name or group').fill('ada');
	await expect(page.getByRole('status').filter({ hasText: 'One match: chosen below.' })).toBeVisible();
	await expect(page.locator('select[name=borrower]')).toHaveValue(/\d+/);
	expect(await page.locator('select[name=borrower] option').count()).toBe(2); // "Choose…" and Ada
	await axe(page, 'new booking with search');

	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const nojs = await ctx.newPage();
	await nojs.goto('/admin/bookings/new');
	await nojs.getByLabel('Tripod', { exact: true }).fill('1');
	await nojs.getByLabel('Search by name or group').fill('ada');
	await nojs.getByLabel('Search by name or group').press('Enter');
	await expect(nojs).toHaveURL(/who=ada/);
	await expect(nojs.getByText('One match: chosen below.')).toBeVisible();
	// The number typed before Find is kept, and Ada is chosen: Book it goes straight through.
	await expect(nojs.getByLabel('Tripod', { exact: true })).toHaveValue('1');
	await nojs.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(nojs).toHaveURL(/\/bookings\/\d+\?created=1/);
	await ctx.close();
});
