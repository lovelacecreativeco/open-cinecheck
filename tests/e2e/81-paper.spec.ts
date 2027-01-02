// Lists and papers in a browser: how gear is grouped is chosen once and read back from the PDFs, the pull, checkout and
// still-out lists come and go with the gear, and an agreement signed by hand is recorded and lets the gear out.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';
import { pdfText } from '../helpers/pdf-text';

/** What a PDF at this address says, as one text; it must be a PDF. */
async function paper(page: Page, href: string): Promise<string> {
	const answer = await page.request.get(href);
	expect(answer.headers()['content-type'], href).toBe('application/pdf');
	return (await pdfText(await answer.body())).flat().join(' ');
}

const lists = (page: Page) => page.locator('section, .card', { has: page.getByRole('heading', { name: 'Lists to print' }) }).last();
const listed = async (page: Page, name: string) => paper(page, (await lists(page).getByRole('link', { name }).getAttribute('href'))!);

/** The plugins this file turns on are off again after it: the files that follow don't expect a signature. */
test.afterAll(async ({ browser }) => {
	const page = await browser.newPage();
	await ready(page);
	await uninstall(page, 'Checkout agreement');
	await page.close();
});

test('gear in groups on each list, and an agreement signed on paper', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nPaper Zoom,Paper Lenses,1\nPaper Boom,Paper Audio,1\nPaper Adapter,Paper Lenses,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	const code = async (name: string) => {
		await page.goto(`/admin/items?q=${encodeURIComponent(name)}`);
		return (await page.locator('tbody a.code').first().innerText()).trim();
	};
	const zoom = await code('Paper Zoom'), boom = await code('Paper Boom');

	await page.goto('/admin/settings/documents');
	await page.getByLabel('Group by').selectOption({ label: 'Category' });
	await page.locator('form[action="?/lists"]').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Lists and new papers use it.')).toBeVisible();
	await axe(page, 'documents, saved');

	await install(page, 'Checkout agreement');
	// An earlier file asks staff to sign off too; here the borrower's signature is all it waits for.
	await page.goto('/admin/settings/plugins/checkout-agreement');
	const agreement = page.locator('#plugin-checkout-agreement');
	await agreement.getByLabel('Staff sign off before anything goes out').uncheck();
	await agreement.getByRole('button', { name: 'Save Checkout agreement settings' }).click();
	await expect(agreement.getByText('Saved.')).toBeVisible();
	await page.goto('/admin/bookings/new');
	await page.locator('select[name="borrower"]').selectOption({ index: 1 });
	for (const g of ['Paper Zoom', 'Paper Boom', 'Paper Adapter']) await page.getByLabel(g, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/\?.*$/, ''), id = booking.split('/').pop();

	// Only the pull list is any use yet, and it stands above the scan box; its groups are A to Z, and so is the gear in each.
	const first = page.locator('.lists-first').getByRole('link');
	await expect(first).toHaveText([/^Pull list/]);
	expect((await first.boundingBox())!.y).toBeLessThan((await page.getByLabel('Scan an item or kit label').boundingBox())!.y);
	await expect(page.getByRole('heading', { name: 'Lists to print' })).toHaveCount(0);
	const pull = await paper(page, (await first.getAttribute('href'))!);
	const order = ['Paper Audio', 'Paper Boom', 'Paper Lenses', 'Paper Adapter', 'Paper Zoom'].map((w) => pull.indexOf(w));
	expect(order).toEqual([...order].sort((a, b) => a - b));
	expect(order[0]).toBeGreaterThan(-1);

	// Today has it beside the pickup, and everybody's in one file; a paper opens in a tab of its own.
	// (All of today's pickups: the first ten are shown, and a whole run makes more.)
	await page.goto('/admin?more-pickups=200');
	const row = page.getByRole('link', { name: new RegExp(`^Pull list for #${id} `) });
	await expect(row).toHaveAttribute('target', '_blank');
	expect(await paper(page, (await row.getAttribute('href'))!)).toContain('Paper Zoom');
	expect(await paper(page, '/admin/paper/pull.pdf')).toContain('Paper Zoom');
	// The button for everybody's is there when there is more than one to print.
	const pickups = await page.getByRole('region', { name: /^Picking up today/ }).getByRole('link', { name: /^Pull list for #/ }).count();
	await expect(page.getByRole('link', { name: /^Pull lists for today’s pickups/ })).toHaveCount(pickups > 1 ? 1 : 0);
	await axe(page, 'today, with lists to print');

	// A list that isn't there: the app's own page with a way back, still a 404, and the words for anything but a browser.
	const none = await page.goto('/admin/bookings/999999/list.pdf?kind=pull');
	expect(none!.status()).toBe(404);
	await expect(page.getByText('There is no such list.')).toBeVisible();
	await axe(page, 'a list that isn’t there');
	const bare = await page.request.get('/admin/bookings/999999/list.pdf?kind=pull', { headers: { accept: '*/*' } });
	expect(bare.status()).toBe(404);
	expect(await bare.text()).not.toContain('Go to Home');
	await page.getByRole('link', { name: /^Back to / }).click();
	await expect(page).toHaveURL(/\/admin\/bookings$/);
	await page.goto(booking);

	// The scan waits for a signature; the paper has the gear, and recording it takes saying where it is.
	const scan = page.getByLabel('Scan an item or kit label');
	await scan.fill(zoom);
	await scan.press('Enter');
	await expect(page.locator('[data-result]').first()).toContainText('Waiting to go out');
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	await page.getByRole('link', { name: 'Sign on paper instead' }).click();
	await expect(page.getByRole('heading', { name: 'Sign on paper', level: 1 })).toBeVisible();
	await axe(page, 'sign on paper');
	const blank = await paper(page, (await page.getByRole('link', { name: /^Agreement to sign/ }).getAttribute('href'))!);
	for (const w of ['Paper Zoom', 'Paper Boom', 'Initials']) expect(blank).toContain(w);
	expect(blank).toContain((await page.locator('strong.code').innerText()).trim());
	await page.getByLabel('Where the paper copy is').fill('  ');
	await page.getByRole('button', { name: 'Record it as signed on paper' }).click();
	await expect(page.getByText('Say where the paper copy is, so someone can find it.').first()).toBeVisible();
	await expect(page.getByLabel('Where the paper copy is')).toHaveAttribute('aria-invalid', 'true');
	await axe(page, 'sign on paper, refused');
	await page.getByLabel('Where the paper copy is').fill('Blue binder, fall');
	await page.getByRole('button', { name: 'Record it as signed on paper' }).click();
	await expect(page.getByText('Signed on paper').first()).toBeVisible();

	// Now it goes out: the checkout list has what went, the pull list what is left.
	for (const c of [zoom, boom]) {
		await page.goto(booking);
		await page.getByLabel('Scan an item or kit label').fill(c);
		await page.getByLabel('Scan an item or kit label').press('Enter');
		await expect(page.locator('[data-result="ok"]').first()).toBeVisible();
	}
	await page.goto(booking);
	// What is still to get ready stays above the scan box; what went out is in its card.
	await expect(first).toHaveText([/^Pull list/]);
	await expect(lists(page).getByRole('link')).toHaveText([/^Checkout list/, /^Still out/]);
	const out = await listed(page, 'Checkout list');
	for (const w of [zoom, boom, 'Received by']) expect(out).toContain(w);
	expect(out).not.toContain('Paper Adapter');
	expect(await paper(page, (await first.getAttribute('href'))!)).not.toContain('Paper Zoom');

	// One back: the still-out list names only the other, and the checkout list still has both.
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(boom);
	await page.getByLabel('Scan a label').press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toBeVisible();
	await page.goto(booking);
	const due = await listed(page, 'Still out');
	expect(due).toContain(zoom);
	expect(due).not.toContain(boom);
	expect(await listed(page, 'Checkout list')).toContain(boom);
	await axe(page, 'a booking with its lists');

	// Nothing said about how gear is grouped: the count on Settings opens the list of just those, to fill in.
	await page.goto('/admin/models?missing=group');
	await expect(page.getByText(/Only the models with no category/)).toBeVisible();
	await expect(page.getByRole('link', { name: 'Paper Zoom' })).toHaveCount(0);
	await axe(page, 'models with no category');
	await page.goto('/admin/items?missing=group');
	await expect(page.getByText(/Only the items with no category/)).toBeVisible();
	await axe(page, 'items with no category');

	// Phone width, light and dark: nothing wider than the screen.
	await page.setViewportSize({ width: 320, height: 720 });
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		for (const at of [booking, `/admin/p/checkout-agreement/paper?booking=${id}`, '/admin/settings/documents', '/admin/settings/locations']) {
			await page.goto(at);
			expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBeLessThanOrEqual(320);
			await axe(page, `${at} at 320 px, ${colorScheme}`);
		}
	}
	// In a column too narrow for a row each piece is a few lines, and its dates stay whole.
	await page.setViewportSize({ width: 1100, height: 800 });
	await page.goto(booking);
	expect(await page.locator('.handed-in').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(zoom);
	await page.getByLabel('Scan a label').press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toBeVisible();
});
