// Shift notes and Group email in a browser: a note left from a booking is counted on Today and said on the booking until
// it is ticked; a message to a group is looked over, with everyone it goes to, before it goes.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });
const small = async (page: Page) => {
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.setViewportSize({ width: 1280, height: 800 });
};
const p = (n: number) => String(n).padStart(2, '0');
const inHours = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

test('a shift note from a booking, on Today and on the booking until somebody does it', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nShift Lamp,Shift gear,2\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await borrowerNamed(page, 'Nell Note', 'Shift 1');
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Nell Note (Shift 1)' });
	await page.getByLabel('Pickup').fill(inHours(1));
	await page.getByLabel('Return').fill(inHours(20));
	await page.getByLabel('Shift Lamp', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url();

	await install(page, 'Shift notes');
	await page.goto(booking);
	await page.getByRole('link', { name: 'Leave a shift note' }).click();
	await page.getByLabel('What they need to know').fill('She is bringing the signed form');
	await page.getByLabel('It stays up until').selectOption({ label: 'Someone ticks it done' });
	await page.getByRole('button', { name: 'Leave the note' }).click();
	await expect(page.getByText('It is up. Whoever is next sees it on Home.')).toBeVisible();
	await page.goto('/admin/p/shift-notes');
	await page.getByLabel('What they need to know').fill('The loading door sticks');
	await page.getByRole('button', { name: 'Leave the note' }).click();
	await expect(page.getByRole('row', { name: /The loading door sticks/ })).toContainText('Nobody yet');
	await axe(page, 'shift notes');
	await small(page);
	await page.goto('/admin');
	await expect(page.getByRole('link', { name: /shift note for you/ }).first()).toBeVisible();
	await page.goto(booking);
	await expect(page.getByText('She is bringing the signed form')).toBeVisible();
	await page.goto('/admin/p/shift-notes');
	await page.getByRole('button', { name: /^Done: She is bringing/ }).click();
	await expect(page.getByText('Done. It is off everyone’s list.')).toBeVisible();
	await page.goto(booking);
	await expect(page.getByText('She is bringing the signed form')).toHaveCount(0);
	await uninstall(page, 'Shift notes');
});

test('two notes about one booking both stand on its page', async ({ page }) => {
	await ready(page);
	await install(page, 'Shift notes');
	await page.goto('/admin/bookings?q=Nell');
	await page.getByRole('link', { name: /#\d+/ }).first().click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url();
	await page.getByRole('link', { name: 'Leave a shift note' }).click();
	for (const text of ['First of two', 'Second of two']) {
		await page.getByLabel('What they need to know').fill(text);
		await page.getByRole('button', { name: 'Leave the note' }).click();
		await expect(page.getByRole('row', { name: new RegExp(text) })).toBeVisible();
	}
	await page.goto(booking);
	await expect(page.getByText('First of two')).toBeVisible();
	await expect(page.getByText('Second of two')).toBeVisible();
	await uninstall(page, 'Shift notes');
});

test('a message to a group, looked over before it goes', async ({ page }) => {
	await ready(page);
	await borrowerNamed(page, 'Moe Mail', 'Shift 1');
	await page.goto('/admin/borrowers?q=Moe%20Mail');
	await page.getByRole('link', { name: 'Moe Mail', exact: true }).click();
	await page.getByLabel(/^Email \(optional\)$/).fill('moe@example.com');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('moe@example.com').first()).toBeVisible();
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill('9');
	await page.getByLabel('From').fill('Gear Room <gear@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	await install(page, 'Group email');
	await page.goto('/admin/p/group-email');
	await expect(page.getByLabel('The class or group')).toBeHidden();
	await page.getByLabel('Everyone who').selectOption({ label: 'Is in a class or group' });
	await page.getByLabel('The class or group').selectOption('Shift 1');
	await page.getByLabel('Subject').fill('Closed on Friday');
	await page.getByLabel('Message').fill('Hi {name}, the room is closed on Friday.');
	await axe(page, 'group email');
	await small(page);
	await page.getByRole('button', { name: 'Look it over' }).click();
	await expect(page.getByText('Goes to 1 person')).toBeVisible();
	await expect(page.getByText('Hi Moe Mail, the room is closed on Friday.')).toBeVisible();
	await expect(page.getByRole('row', { name: /Nell Note/ })).toContainText('No email address');
	await axe(page, 'a message to look over');
	await small(page);
	await page.getByRole('button', { name: 'Send it to 1 person' }).click();
	await expect(page.getByText('On its way to 1 person.')).toBeVisible();
	await page.goto('/admin/p/group-email');
	await expect(page.getByRole('row', { name: /Closed on Friday/ })).toContainText(/Going out|Sent/);
	await uninstall(page, 'Group email');
	await page.goto('/admin/settings/email');
	await page.getByLabel('Don’t send email').check();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
});
