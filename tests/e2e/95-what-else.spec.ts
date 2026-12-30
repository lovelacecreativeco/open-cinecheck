// A new booking that is refused because the gear isn't free is no dead end, in a browser: it says when it is free for as
// long, what is like it, and (with the Waitlist) puts the person on the list with everything filled in. "When is it free?"
// asks before anything is refused. At phone width, light and dark, and with JavaScript off.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

const CAM = 'Else test camera', LIKE = 'Else test spare camera';
const wall = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/else-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/else-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}
async function newModel(page: Page, name: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.locator('input#category').fill('Else cameras');
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	return Number(/models\/(\d+)/.exec(page.url())![1]);
}

test('gear that isn’t free: later, something like it, or the waitlist', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	const cam = await newModel(page, CAM);
	await newModel(page, LIKE);
	const at = (days: number) => { const d = new Date(Date.now() + days * 86_400_000); d.setHours(11, 0, 0, 0); return d; };
	const address = `/admin/bookings/new?pickup=${wall(at(3))}&return=${wall(at(4))}&m_${cam}=1`;
	const who = () => page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.goto(address);
	await who();
	// Two tabs open on the same last camera: the second is refused, not sent to a dead end.
	const second = await (await browser.newContext({ storageState: await page.context().storageState(), javaScriptEnabled: false })).newPage();
	await second.goto(address);
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);

	await second.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await second.getByRole('button', { name: 'Book it' }).click();
	const box = second.getByRole('region', { name: 'What would work' });
	await expect(box).toContainText(`1 × ${CAM}`);
	await expect(box).toContainText('Free for as long from');
	await expect(box.getByRole('link', { name: LIKE })).toBeVisible();
	await expect(box.getByRole('link', { name: /waitlist/ })).toHaveCount(0);
	// The later dates are filled in, with the gear still chosen.
	await box.getByRole('listitem').getByRole('link').first().click();
	await expect(second.locator(`#m_${cam}`)).toHaveValue('1');
	await expect(second.locator(`#m_${cam}`)).toHaveAttribute('max', '1');

	// Asked before anything is refused, and with the Waitlist: one press more.
	await install(page, 'Waitlist');
	await page.goto(address);
	await who();
	await page.getByRole('button', { name: `When is it free? ${CAM}` }).click();
	const else_ = page.getByRole('region', { name: 'What would work' });
	await expect(else_).toContainText('Free for as long from');
	await expect(page.getByLabel('Student', { exact: true })).toHaveValue(/\d+/);
	await both(page, 'what would work');
	await else_.getByRole('link', { name: `Put Ada Park on the waitlist for 1 × ${CAM}` }).click();
	await expect(page.getByLabel('Pick-up')).toHaveValue(wall(at(3)));
	await expect(page.locator('select[name="gear"]')).toHaveValue(`m${cam}`);
	await page.getByRole('button', { name: 'Add to the waitlist' }).click();
	await expect(page.getByText('Added. It is checked about once a minute.')).toBeVisible();
	await expect(page.getByRole('row', { name: new RegExp(`Ada Park.*1 × ${CAM}`) })).toContainText('Waiting');
	await both(page, 'the waitlist');
	await uninstall(page, 'Waitlist');
});
