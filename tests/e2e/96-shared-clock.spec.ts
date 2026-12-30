// The shared clock at a counter, in a browser: a person chooses a PIN and gets a number, an administrator locks the
// screen, and they clock in and out by number, with their name large. Also with JavaScript off. Then a shift nobody
// clocked out of, and every time card in one PDF. Phone width, light and dark.
import { test, expect, type Page } from '@playwright/test';
import { ADMIN, axe, install, ready } from './helpers';

const NAME = 'Sam Rivera';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/clock-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/clock-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}

test('a number and a PIN at the shared clock: in, out, by name, on a locked screen', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Time tracking');
	await page.goto('/admin/p/time-tracking');
	await page.getByText('The shared clock', { exact: true }).click();
	await page.getByLabel('A PIN').fill('1234');
	await page.getByLabel('The same PIN again').fill('1234');
	await page.getByRole('button', { name: 'Get my number' }).click();
	await expect(page.getByText(/too easy to guess/).first()).toBeVisible();
	await page.getByLabel('A PIN').fill('2580');
	await page.getByLabel('The same PIN again').fill('2580');
	await page.getByRole('button', { name: 'Get my number' }).click();
	const said = page.getByRole('status').filter({ hasText: 'Type it with your PIN' });
	await expect(said).toBeVisible();
	const number = /\d+/.exec(await said.innerText())![0];
	await both(page, 'own page');

	await page.goto('/admin/p/time-tracking/clock');
	await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
	await expect(page.getByRole('heading', { name: 'Clock in or out' })).toBeVisible();
	await both(page, 'screen');
	const go = async (p: Page, pin: string) => {
		await p.getByLabel('Your number').fill(number);
		await p.getByLabel('Your PIN').fill(pin);
		await p.getByRole('button', { name: 'Clock in or out' }).click();
	};
	await go(page, '7306');
	await expect(page.getByText(/don’t go together/)).toBeVisible();
	await expect(page.getByLabel('Your number')).toHaveValue(number);
	await expect(page.getByLabel('Your PIN')).toHaveValue('');
	await go(page, '2580');
	const done = page.getByRole('status').filter({ hasText: NAME });
	await expect(done).toContainText(/Clocked in at \d/);
	await both(page, 'clocked in');
	// The next person finds an empty screen, with the first box ready to type in.
	await expect(done).toHaveCount(0, { timeout: 12_000 });
	await expect(page.getByLabel('Your number')).toHaveValue('');
	await expect(page.getByLabel('Your number')).toBeFocused();
	await go(page, '2580');
	await expect(page.getByText(/a moment ago. Nothing changed/)).toBeVisible();
	// The lock holds: no other page opens.
	await page.goto('/admin/p/time-tracking/hours');
	await expect(page).toHaveURL(/time-tracking\/clock/);
	await page.waitForTimeout(61_000);

	// The same screen without JavaScript.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	const p2 = await plain.newPage();
	await p2.goto('/admin/p/time-tracking/clock');
	await go(p2, '2580');
	await expect(p2.getByText(/Clocked out after/)).toBeVisible();
	await plain.close();

	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: 'Unlock' }).click();
	await page.goto('/admin/p/time-tracking/hours');
	await page.locator('summary', { hasText: 'The shared clock' }).click();
	await expect(page.getByRole('table', { name: 'Numbers' }).getByRole('row', { name: new RegExp(`${NAME} ${number} Set`) })).toBeVisible();
	await both(page, 'hours');
	await page.getByRole('button', { name: `Clear the PIN: ${NAME}` }).click();
	await expect(page.getByText(/The PIN is cleared/).first()).toBeVisible();
	await page.goto('/admin/p/time-tracking/clock');
	await go(page, '2580');
	await expect(page.getByText(/don’t go together/)).toBeVisible();
});
