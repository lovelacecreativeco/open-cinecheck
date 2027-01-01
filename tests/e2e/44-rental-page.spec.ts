// A booking's page when nobody has labels yet, and when something not on it is scanned: each line lists the free
// pieces with their codes and hands one over in a press (through the same scan, every check included), with and
// without JavaScript; a scan of gear not on the booking offers "Add … and check it out", and Enter in the scan box
// never presses that offer. Past four plugin links the side column keeps two buttons and lists the rest as plain
// links under More, and doesn't repeat the invoice its notice already shows. And the page that asks before a rental sample is removed, on a program without one (the
// sample itself is made and removed in tests/unit/rental-sample.test.ts: setup runs once per database).
import { expect, test, type Page } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

async function importRows(page: Page, rows: string) {
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${rows}\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
}

/** Book `qty` of `model` for Ada Park from now to tomorrow 3 PM (the form's own times). Returns the booking's address. */
async function book(page: Page, model: string, qty = 1) {
	await page.goto('/admin/bookings/new');
	const sel = page.locator('select[name="borrower"]');
	const ada = (await sel.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'));
	await sel.selectOption({ label: ada! });
	await page.getByLabel(model, { exact: true }).fill(String(qty));
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}

const codesOf = async (page: Page, q: string) => {
	await page.goto(`/admin/items?q=${encodeURIComponent(q)}`);
	return (await page.locator('tbody a.code').allInnerTexts()).map((c) => c.trim());
};

test('each line hands over a free piece without a scan, through the same checks as a scan', async ({ page }) => {
	await signIn(page);
	await importRows(page, 'R44 Recorder,Audio,2\nR44 Boom pole,Audio,1\nR44 Slate,Grip,1\nR44 Clapper,Grip,1');
	const recorders = await codesOf(page, 'R44 Recorder');
	expect(recorders).toHaveLength(2);
	const url = await book(page, 'R44 Recorder', 2);
	await page.goto(url);
	await expect(page.getByText(/No labels yet\? Each line under “On this \w+” lists the free ones to hand over\./)).toBeVisible();
	const fold = page.locator('details.hand');
	await expect(fold.locator('summary')).toHaveText('No label to scan? Hand one over (2 on the shelf)');
	await fold.locator('summary').click();
	for (const c of recorders) await expect(fold.getByRole('button', { name: `Hand over ${c}, R44 Recorder` })).toBeVisible();
	await axe(page, 'booking with the hand-over list open');
	await fold.getByRole('button', { name: `Hand over ${recorders[0]}, R44 Recorder` }).click();
	await expect(page.locator('.hand-said')).toContainText(`R44 Recorder (${recorders[0]}) is out`);
	await expect(page.getByRole('cell', { name: recorders[0] }).first()).toBeVisible();
	// The one handed over leaves the list; the other is still offered.
	await expect(fold.getByRole('button', { name: `Hand over ${recorders[0]}, R44 Recorder` })).toHaveCount(0);
	await expect(fold.locator('summary')).toHaveText('No label to scan? Hand one over (1 on the shelf)');
	// At phone width, dark: nothing wider than the screen, and axe is happy.
	await page.setViewportSize({ width: 320, height: 800 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect(fold).toHaveAttribute('open', '');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await axe(page, 'hand-over list at 320 px, dark');
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.emulateMedia({ colorScheme: 'light' });

	// Without JavaScript: the fold opens and the press posts the page.
	const ctx = await page.context().browser()!.newContext({ javaScriptEnabled: false });
	const plain = await ctx.newPage();
	await signIn(plain);
	await plain.goto(url);
	await plain.locator('details.hand summary').click();
	await plain.getByRole('button', { name: `Hand over ${recorders[1]}, R44 Recorder` }).click();
	await expect(plain.locator('.hand-said')).toContainText(`R44 Recorder (${recorders[1]}) is out`);
	await expect(plain.getByText('All out').first()).toBeVisible();
	// Everything booked is out: no list any more.
	await expect(plain.locator('details.hand')).toHaveCount(0);
	await ctx.close();
});

test('scanning gear not on the booking offers to add it and check it out; Enter never presses the offer', async ({ page }) => {
	await signIn(page);
	const [pole] = await codesOf(page, 'R44 Boom pole');
	const [slate] = await codesOf(page, 'R44 Slate');
	// The recorders are out on the first booking: book a slate, then scan the boom pole that isn't on it.
	const url = await book(page, 'R44 Slate', 1);
	await page.goto(url);
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(pole);
	await box.press('Enter');
	const refused = page.locator('[data-result="refused"]').first();
	await expect(refused).toContainText('R44 Boom pole isn’t on this');
	await expect(refused).not.toContainText('Add it to the');
	const offer = page.getByRole('button', { name: 'Add R44 Boom pole and check it out' });
	await expect(offer).toBeVisible();
	await axe(page, 'a refusal with the add offer');
	// Enter in the box scans what was typed, not the offer.
	await box.fill(slate);
	await box.press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toContainText(`R44 Slate (${slate}) is out`);
	await expect(page.getByText('1 × R44 Boom pole')).toHaveCount(0);
	// Scan the pole again and take the offer: added and out in one press.
	await box.fill(pole);
	await box.press('Enter');
	await page.getByRole('button', { name: 'Add R44 Boom pole and check it out' }).click();
	await expect(page.locator('[data-result="ok"]').first()).toContainText(`R44 Boom pole (${pole}) is out`);
	await page.reload();
	await expect(page.getByText('1 × R44 Boom pole')).toBeVisible();
	await expect(page.getByRole('cell', { name: pole }).first()).toBeVisible();

	// Without JavaScript the offer is a plain post too. Check the pole in first, then scan it on a new booking.
	await page.goto('/admin/checkin');
	const back = page.locator('input[name="code"]').first();
	await back.fill(pole);
	await back.press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toBeVisible();
	const url2 = await book(page, 'R44 Clapper', 1);
	const ctx = await page.context().browser()!.newContext({ javaScriptEnabled: false });
	const plain = await ctx.newPage();
	await signIn(plain);
	await plain.goto(url2);
	await plain.getByLabel('Scan an item or kit label').fill(pole);
	await plain.getByRole('button', { name: 'Check out', exact: true }).click();
	await plain.getByRole('button', { name: 'Add R44 Boom pole and check it out' }).click();
	await expect(plain.locator('[data-result="ok"]').first()).toContainText(`R44 Boom pole (${pole}) is out`);
	await ctx.close();
});

test('the plugin links are one quiet list, however many there are, and don’t repeat the open invoice', async ({ page }) => {
	await signIn(page);
	await install(page, 'Pricing and invoices');
	await importRows(page, 'R44 Fog machine,Effects,1');
	// A price on it, so the invoice can be issued.
	await page.goto('/admin/models?q=R44%20Fog%20machine');
	await page.getByRole('link', { name: 'R44 Fog machine' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('20.00');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$20.00').first()).toBeVisible();
	const url = await book(page, 'R44 Fog machine', 1);
	await page.goto(url);
	const more = page.getByRole('region', { name: /^More for this/ });
	// Pricing's most used come first (earlier specs may leave more plugins installed, such as Projects, which add their own).
	const moreLinks = more.getByRole('list').getByRole('link');
	await expect(moreLinks.first()).toHaveText('Make an invoice');
	await expect(more.locator('.btn')).toHaveCount(0);
	const listed = await moreLinks.allTextContents();
	for (const want of ['Make a quote', 'Make a contract', 'Bill in parts', 'Delivery note (PDF, opens in a new tab)']) expect(listed.map((t) => t.trim())).toContain(want);
	await axe(page, 'booking with more than four plugin links');
	// Make the invoice and issue it: its notice shows it, and the links don't say it again.
	await more.getByRole('link', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByText(/Issued as INV-/)).toBeVisible();
	await page.goto(url);
	await expect(page.getByText(/^Invoice INV-\S+: \$[\d.,]+ owed$/).first()).toBeVisible();
	await expect(page.getByRole('link', { name: /^Invoice INV-/ })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Open the invoice' })).toBeVisible();
	await uninstall(page, 'Pricing and invoices');
});

test('the page that asks before removing a sample says when there is none, and is for administrators', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/sample');
	await expect(page.getByRole('heading', { name: 'Remove the sample' })).toBeVisible();
	await expect(page.getByText('There is no sample to remove')).toBeVisible();
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	await axe(page, 'remove the sample, none here');
});
