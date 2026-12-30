// Pictures of gear (core): the drawn sample pictures added from the gear list, thumbnails on the gear list and a
// booking's lines, the main picture on a model's page; a picture of our own refused without words, added, made the
// main one and removed; the picture served signed out; axe light and dark at 320 px.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, ready } from './helpers';

async function check(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await axe(page, `${label} ${scheme} 320`);
		await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 900 });
}

test('pictures of gear: samples, thumbnails, our own picture', async ({ page, browser }) => {
	await ready(page);

	await page.goto('/admin/models');
	await check(page, 'gear list with the sample offer');
	await page.getByRole('button', { name: 'Add the sample pictures' }).click();
	await expect(page.getByText(/Added \d+ sample pictures?\./)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add the sample pictures' })).toHaveCount(0);

	// Thumbnails on the gear list, with no words of their own (the name beside them says what it is).
	const camRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Camcorder', exact: true }) });
	await expect(camRow.locator('img.thumb')).toHaveAttribute('alt', '');
	await expect.poll(() => camRow.locator('img.thumb').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
	await check(page, 'gear list with thumbnails');

	// The model's page: its main picture, and its Pictures section.
	await camRow.getByRole('link', { name: 'Camcorder', exact: true }).click();
	const pictureSrc = await page.locator('a.model-picture img').getAttribute('src');
	expect(pictureSrc).toMatch(/^\/pictures\/\d+-[a-f0-9]{16}\.jpg$/);
	await expect(page.locator('a.model-picture img')).toHaveAttribute('alt', 'Camcorder (sample picture, drawn)');
	await check(page, 'model page with a picture');

	// A picture of our own: words required, then added after the sample; made main; the sample removed.
	await page.getByLabel('Picture file').setInputFiles('src/lib/samples/gear/tripod.jpg');
	await expect(page.getByAltText('The one you are adding')).toBeVisible();
	await page.getByLabel('What the picture shows').fill('');
	await page.getByRole('button', { name: 'Add the picture' }).click();
	await expect(page.getByText(/Say what the picture shows/)).toBeVisible();
	await page.getByLabel('What the picture shows').fill('Our camcorder on the shelf');
	await page.getByRole('button', { name: 'Add the picture' }).click();
	await expect(page.getByText('Picture added.')).toBeVisible();
	const grid = page.getByRole('list', { name: 'Pictures of Camcorder' });
	await expect(grid.getByRole('listitem')).toHaveCount(2);
	await page.getByRole('button', { name: 'Make main: picture 2 of Camcorder' }).click();
	await expect(page.getByText('That is the main picture now.')).toBeVisible();
	await expect(grid.getByRole('listitem').first()).toContainText('Main picture. Our camcorder on the shelf');
	await page.getByRole('button', { name: 'Remove picture 2 of Camcorder' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(page.getByText('Picture removed.')).toBeVisible();
	await expect(grid.getByRole('listitem')).toHaveCount(1);
	await expect(grid.getByRole('listitem').first()).toContainText('Main picture. Our camcorder on the shelf');
	await check(page, 'pictures section');

	// The picture is served to anyone (the shop and the kiosk show it signed out); a wrong hash is not.
	const stranger = await browser.newContext();
	const main = await page.locator('a.model-picture img').getAttribute('src');
	expect((await stranger.request.get(new URL(main!, page.url()).toString())).headers()['content-type']).toBe('image/jpeg');
	expect((await stranger.request.get(new URL(main!.replace(/-[a-f0-9]{16}\./, '-0000000000000000.'), page.url()).toString())).status()).toBe(404);
	await stranger.close();

	// A booking's lines carry the thumbnail.
	await borrowerNamed(page, 'Ada Park');
	await page.goto('/admin/bookings/new');
	const sel = page.locator('select[name="borrower"]');
	const ada = (await sel.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'));
	await sel.selectOption({ label: ada! });
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	await expect(page.locator('ul.lines img.line-thumb').first()).toBeVisible();
	// Measured once every thumbnail has loaded and has its size.
	await expect.poll(() => page.locator('ul.lines img.line-thumb').evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).complete))).toBe(true);
	await check(page, 'booking with thumbnails');
});
