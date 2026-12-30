// Small things for every day at the counter: finding a booking, looking a label up without checking it in, taking gear
// over from another booking in one press, the camera in a browser that can't read labels itself, service that is due
// said at the scan, and the emails on a booking's and a person's page.
import QRCode from 'qrcode';
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });
const p = (n: number) => String(n).padStart(2, '0');
const inHours = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
async function book(page: Page, who: string, gear: string, n = 1) {
	await borrowerNamed(page, who);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: `${who} (Video 1)` });
	await page.getByLabel('Pickup').fill(inHours(0));
	await page.getByLabel('Return').fill(inHours(20));
	await page.getByLabel(gear, { exact: true }).fill(String(n));
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	return Number(/bookings\/(\d+)/.exec(page.url())![1]);
}
const small = async (page: Page) => {
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.setViewportSize({ width: 1280, height: 800 });
};
const checkOut = async (page: Page, id: number, code: string) => {
	await page.goto(`/admin/bookings/${id}`);
	await page.locator('#code').fill(code);
	await page.locator('#code').press('Enter');
};
let code = '', ann = 0, bo = 0;

test('take gear over from another booking in one press', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nED Prism,Every day gear,2\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	ann = await book(page, 'Ann Still', 'ED Prism');
	bo = await book(page, 'Bo Next', 'ED Prism');
	await page.goto('/admin/items?q=ED+Prism');
	code = (await page.locator('.code, .mono').filter({ hasText: /^[A-Z0-9]{6}$/ }).first().innerText()).trim();
	await checkOut(page, ann, code);
	await expect(page.locator('.scan-answer').first()).toContainText('is out');
	await checkOut(page, bo, code);
	const over = page.getByRole('button', { name: `Check it in from #${ann} and check it out here` });
	await expect(over).toBeVisible();
	await axe(page, 'gear still out on another booking');
	await small(page);
	await over.click();
	await expect(page.locator('.scan-answer').first()).toContainText(`Checked in from #${ann}.`);
	await page.goto(`/admin/bookings/${ann}`);
	await expect(page.locator('.pill', { hasText: 'Returned' }).first()).toBeVisible();
});

test('find a checkout by person, number or gear, and see who is overdue', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/bookings');
	await page.getByLabel('Find a checkout').fill('prism bo');
	await page.getByRole('button', { name: 'Search' }).click();
	await expect(page.getByRole('link', { name: 'Bo Next' }).or(page.getByText('Bo Next')).first()).toBeVisible();
	await expect(page.getByText('Ann Still')).toHaveCount(0);
	await axe(page, 'a search of the bookings');
	await small(page);
	await page.getByLabel('Find a checkout').fill(`#${ann}`);
	await page.getByRole('button', { name: 'Search' }).click();
	await expect(page.getByText('Ann Still').first()).toBeVisible();
	await page.getByRole('link', { name: 'Clear' }).click();
	await page.goto('/admin/bookings?show=overdue');
	await expect(page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: /Overdue/ })).toHaveAttribute('aria-current', /page|true/);
	await page.goto('/admin/bookings?q=nothing-like-this');
	await expect(page.getByText('No match')).toBeVisible();
});

test('Just look it up opens what was scanned and checks nothing in', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/scan');
	await page.locator('main').getByRole('link', { name: 'Just look it up' }).click();
	await expect(page.getByText('Nothing is checked in.')).toBeVisible();
	await axe(page, 'Scan, looking up');
	await small(page);
	await page.locator('#code').fill(code);
	await page.locator('#code').press('Enter');
	await expect(page).toHaveURL(/\/items\/\d+/);
	await page.goto(`/admin/bookings/${bo}`);
	await expect(page.locator('.pill', { hasText: /^Out$/ }).first()).toBeVisible();
	await page.goto('/admin/scan?look=1');
	await page.locator('#code').fill('NOTHING1');
	await page.locator('#code').press('Enter');
	await expect(page.locator('.scan-answer').first()).toContainText('Not found');
});

test('the camera reads our label in a browser that can’t read labels itself', async ({ page }) => {
	const { modules } = QRCode.create(code, { errorCorrectionLevel: 'M' });
	await page.addInitScript(({ size, dots }) => {
		delete (window as unknown as Record<string, unknown>).BarcodeDetector;
		Object.defineProperty(navigator, 'mediaDevices', { value: { enumerateDevices: async () => [{ kind: 'videoinput' }], getUserMedia: async () => {
			// A label held up a little crooked, on a table that isn't white.
			const c = document.createElement('canvas'), d = c.getContext('2d')!;
			c.width = 1280; c.height = 720;
			let t = 0;
			setInterval(() => {
				t += 0.02;
				d.setTransform(1, 0, 0, 1, 0, 0); d.fillStyle = '#7a6a55'; d.fillRect(0, 0, 1280, 720);
				d.translate(640 + 20 * Math.sin(t), 360); d.rotate(0.3); d.fillStyle = '#eee'; d.fillRect(-170, -170, 340, 340);
				d.fillStyle = '#222'; const m = 280 / size;
				for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (dots[y * size + x]) d.fillRect(-140 + x * m, -140 + y * m, m + 0.5, m + 0.5);
			}, 40);
			return c.captureStream();
		} } });
	}, { size: modules.size, dots: Array.from(modules.data) });
	await ready(page);
	await page.goto('/admin/scan?look=1');
	await page.getByRole('button', { name: 'Use camera' }).click();
	await expect(page).toHaveURL(/\/items\/\d+/, { timeout: 15_000 });
	await expect(page.getByText(code).first()).toBeVisible();
});

test('service that is due is on Today and said at the scan', async ({ page }) => {
	await ready(page);
	await install(page, 'Maintenance flags');
	await page.goto('/admin/p/maintenance/service');
	await page.getByText('Set a service interval').click();
	await page.locator('select[name=model]').selectOption({ label: 'ED Prism' }).catch(async () => { await page.getByLabel('Model', { exact: true }).fill('ED Prism'); await page.keyboard.press('Enter'); });
	await page.getByLabel('Every this many checkouts').fill('1');
	await page.getByRole('button', { name: 'Save the interval' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.goto('/admin');
	await expect(page.getByText('Due for service').first()).toBeVisible();
	await page.goto('/admin/scan');
	await page.locator('#code').fill(code);
	await page.locator('#code').press('Enter');
	await expect(page.locator('.scan-note').first()).toContainText('service due');
	await axe(page, 'a scan with a note');
	await small(page);
	await uninstall(page, 'Maintenance flags');
});

test('a booking says what was done on it, and the morning list shows the day', async ({ page }) => {
	await ready(page);
	await page.goto(`/admin/bookings/${bo}`);
	await page.getByRole('link', { name: 'Everything done on this checkout' }).click();
	await expect(page).toHaveURL(/activity\?kind=all&booking=/);
	await expect(page.getByText('Bo Next').first()).toBeVisible();
	await install(page, 'Morning list');
	await page.goto('/admin/p/morning-list');
	await expect(page.getByRole('heading', { level: 1, name: 'Morning list' })).toBeVisible();
	await axe(page, 'Morning list');
	await small(page);
	await uninstall(page, 'Morning list');
});
