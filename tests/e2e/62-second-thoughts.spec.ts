// Putting right what was just done at the counter: a label scanned back by mistake, a pickup that moves, a checkout
// that stays open for the gear still to go out, and finding who has a piece without scanning it back in.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

const local = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

test('second thoughts at the counter', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('3 Thought tripod\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('3 items added')).toBeVisible();

	// The same thing written another way is asked about.
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('LIGHTS\n2 thought tripods\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Is “thought tripods” your “Thought tripod”?' })).toBeVisible();
	await axe(page, 'same thing');
	await expect(page.getByText(/Adds 2 items/)).toBeVisible();
	await page.getByRole('button', { name: /^See the numbers/ }).click();
	// Both ticks count.
	await expect(page.getByText('“thought tripods” now counts as “Thought tripod”')).toBeVisible();
	await expect(page.getByRole('heading', { name: /your “Thought tripod”/ })).toHaveCount(0);
	await expect(page.getByText(/Adds 2 items/)).toBeVisible();

	// A pickup moves later, then the gear is handed over now.
	await page.goto(`/admin/bookings/new?pickup=${local(24)}&return=${local(72)}`);
	await page.locator('#borrower').selectOption((await page.locator('#borrower option', { hasText: 'Ada Park' }).first().getAttribute('value'))!);
	await page.getByRole('spinbutton', { name: /^Thought tripod/ }).fill('9');
	await expect(page.locator('.book-bar')).toContainText('Thought tripod: only 3 free.');
	await page.getByRole('spinbutton', { name: /^Thought tripod/ }).fill('3');
	await expect(page.locator('.book-bar')).not.toContainText('only');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/\?.*/, '');
	await page.locator('#pickup-at summary').first().click();
	await page.getByLabel('Pickup', { exact: true }).fill(local(48));
	await page.locator('#pickup-at').getByRole('button', { name: 'Change it' }).click();
	await expect(page.getByText(/Pickup time changed\./)).toBeVisible();
	await axe(page, 'pickup moved');
	await page.getByRole('button', { name: 'Hand it over now' }).click();
	await page.getByText(/No label to scan\? Hand one over \(3 on the shelf\)/).click();
	await page.locator('.hand-list button').first().click();
	const code = (await page.locator('.handed td.code').first().innerText()).trim().split(/\s/)[0];

	// Who has it: looked up, not checked in.
	await page.goto('/admin/who');
	await axe(page, 'who has what');
	await page.getByLabel('Who has this one?').fill(code);
	await page.getByRole('button', { name: 'Search' }).click();
	await expect(page.locator('tbody tr')).toHaveCount(1);
	await expect(page.locator('tbody tr')).toContainText('Ada Park');
	await page.goto(`/admin/items?q=${code}`);
	await expect(page.getByText('Ada Park').first()).toBeVisible();

	// Whatever columns the program added, who has it can be read.
	for (const width of [1200, 1280, 1440, 1600]) {
		await page.setViewportSize({ width, height: 800 });
		expect((await page.locator('tbody a', { hasText: 'Ada Park' }).first().boundingBox())!.width, `who has it at ${width} px`).toBeGreaterThan(50);
	}
	await page.setViewportSize({ width: 1280, height: 720 });

	// Scanned back by mistake: one press says so, and it is out again.
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(code);
	await page.keyboard.press('Enter');
	await expect(page.getByText(/It stays open: 2 booked pieces are still to go out/)).toBeVisible();
	await page.goto('/admin/scan');
	await axe(page, 'scan');
	await page.getByRole('button', { name: new RegExp(`^Not back\\? Undo.*${code}`) }).click();
	await expect(page.getByText(new RegExp(`Thought tripod \\(${code}\\) is still out with Ada Park`))).toBeVisible();

	// Really back: the checkout waits for the other two, and is closed when nobody is coming for them. They can be booked again.
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(code);
	await page.keyboard.press('Enter');
	await expect(page.getByText(/It stays open: 2 booked pieces are still to go out/)).toBeVisible();
	await page.goto(booking);
	await expect(page.getByText('Part is back')).toBeVisible();
	await expect(page.getByText('2 still to go out')).toBeVisible();
	await expect(page.locator('#cancel')).toHaveCount(0);
	await axe(page, 'waiting for the rest');
	await page.locator('#close summary').first().click();
	await page.locator('#close').getByRole('button').click();
	await expect(page.getByText('Closed. Everything that went out is back.')).toBeVisible();
	await expect(page.getByText(/2 × Thought tripod/).first()).toBeVisible();
	await axe(page, 'closed with gear that stayed');
	await page.setViewportSize({ width: 320, height: 800 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	await page.getByRole('link', { name: 'Still to come? Book them again' }).click();
	await expect(page.getByRole('spinbutton', { name: /^Thought tripod/ })).toHaveValue('2');
});
