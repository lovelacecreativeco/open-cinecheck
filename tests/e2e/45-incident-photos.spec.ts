// Damage photos in a browser: a light goes out and comes back damaged; from the booking, staff report it with words
// and two photos at once. The incident shows both as a grid, each opening the full picture (staff only), one is
// removed, and the booking's notice counts the photos. Signed out, a photo's address is refused. The returned page and
// the incident with photos pass axe in light and dark at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

const LIGHT = 'Photo test light';

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('damage reported on a returned booking with two photos → seen on the incident → counted on the booking', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Incidents and repairs');

	// A light with one item goes out with a borrower and comes back.
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(LIGHT);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const code = (await page.locator('tbody tr .code').first().innerText()).trim();
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Photo Tester');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await page.getByLabel(LIGHT, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/[?#].*$/, '');
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText(/Everything booked is out|is out/).first()).toBeVisible();
	await page.goto('/admin/checkin');
	await page.getByLabel('Scan an item coming back').fill(code);
	await page.getByLabel('Scan an item coming back').press('Enter');
	await expect(page.getByText(`${LIGHT} (${code}) is back`).first()).toBeVisible();

	// From the booking: report the damage with words and two photos in one go.
	await page.goto(booking);
	await page.getByRole('link', { name: 'Report damage on returned gear' }).click();
	await expect(page).toHaveURL(/\/p\/incidents\/returned\?booking=\d+/);
	const form = page.locator('form#returned-photos');
	await expect(form.getByLabel(/^Photos of the damage/)).toHaveAttribute('multiple', '');
	await expect(form.getByText(/up to 6 at a time, each up to 10 MB, all together under 25 MB/)).toBeVisible();
	await axeBoth(page, 'returned gear with the photo form');
	// A file that isn't a picture is refused on the field, in words, and nothing is opened.
	await form.getByLabel(/^What is wrong/).fill('Barn door bent, lens cracked.');
	await form.getByLabel(/^Photos of the damage/).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('this is not a picture') });
	await form.getByRole('button', { name: 'Open the incident' }).click();
	await expect(page.locator('form#returned-photos .field-error')).toContainText('Upload JPEG, PNG or WebP photos.');
	await expect(page).toHaveURL(/\/p\/incidents\/returned\?booking=\d+/);
	await form.getByLabel(/^What is wrong/).fill('Barn door bent, lens cracked.');
	await form.getByLabel(/^Photos of the damage/).setInputFiles(['tests/fixtures/damage-1.png', 'tests/fixtures/damage-2.jpg']);
	await form.getByLabel(/^Caption/).fill('Bent barn door');
	await form.getByRole('button', { name: 'Open the incident' }).click();
	await expect(page).toHaveURL(/\/p\/incidents\/incident\?id=\d+&opened=1/);
	const incidentId = /id=(\d+)/.exec(page.url())![1];
	const incident = page.url().replace(/&opened=1$/, '');

	// The incident shows both photos as a grid of thumbnails, each linking to the full picture.
	const grid = page.getByRole('list', { name: `Photos of incident #${incidentId}` });
	await expect(grid.locator('img')).toHaveCount(2);
	await expect(grid.locator('img').first()).toHaveAttribute('alt', 'Bent barn door');
	await expect(grid.locator('img').first()).toHaveAttribute('width', '160');
	await expect(grid.locator('img').first()).toHaveAttribute('height', '120');
	expect(await grid.locator('img').evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth === 160))).toBe(true);
	const href = (await grid.locator('a').first().getAttribute('href'))!;
	expect(href).toMatch(/^\/admin\/p\/incidents\/files\/photo\?id=\d+$/);
	const full = await page.request.get(href);
	expect(full.status()).toBe(200);
	expect(full.headers()['content-type']).toBe('image/png');
	expect(full.headers()['cache-control']).toBe('private, max-age=3600');
	await axeBoth(page, 'incident with photos');

	// Signed out, the same address is refused.
	const stranger = await browser.newContext();
	const out = await stranger.request.get(href, { maxRedirects: 0 });
	expect([302, 303, 401, 403]).toContain(out.status());
	expect(out.headers()['content-type'] ?? '').not.toMatch(/^image\//);
	await stranger.close();

	// Remove one (its uploader may), then add it back later from the incident page.
	await page.getByRole('button', { name: 'Remove Bent barn door' }).first().click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByText('Photo removed.')).toBeVisible();
	await expect(grid.locator('img')).toHaveCount(1);
	await page.locator('form#photos-add').getByLabel(/^Photos/).setInputFiles('tests/fixtures/damage-1.png');
	await page.locator('form#photos-add').getByRole('button', { name: 'Add the photos' }).click();
	await expect(page.getByText('1 photo added.')).toBeVisible();
	await expect(grid.locator('img')).toHaveCount(2);
	await expect(grid.locator('img').nth(1)).toHaveAttribute('alt', `Photo 2 of incident #${incidentId}`);

	// The booking's notice says how many photos.
	await page.goto(booking);
	await expect(page.getByText(`Incident #${incidentId}: damage, open — 2 photos`)).toBeVisible();

	// Resolved, so the light is back in service before the next file.
	await page.goto(incident);
	await page.getByLabel('New status').selectOption('resolved');
	await page.getByRole('button', { name: 'Change the status' }).click();
	await expect(page.getByText(new RegExp(`Incident #${incidentId} is resolved`))).toBeVisible();
	await uninstall(page, 'Incidents and repairs');
});
