// Reminders in a browser, against a local SMTP catcher: a booking picked up in two hours gets one pick-up email,
// pressing Send again sends nothing more, and the wording an admin saved is what arrives. Earlier files leave other
// bookings for Ada (one picked up tomorrow morning is "soon" when this runs in the evening), so mails are counted
// for this booking's number only.
import { expect, test } from '@playwright/test';
import { mailCatcher } from './mail-catcher';
import { axe, install, signIn } from './helpers';

let post: Awaited<ReturnType<typeof mailCatcher>>;
test.beforeAll(async () => { post = await mailCatcher(); });
test.afterAll(() => post.close());

const local = (ms: number) => {
	const d = new Date(Date.now() + ms);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

test('a pick-up reminder arrives once, in the admin’s words', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(post.port));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Gear Room <gear@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	// Ada needs an address for the reminder to go anywhere.
	await page.goto('/admin/borrowers?q=Ada%20Park');
	await page.getByRole('link', { name: 'Ada Park', exact: true }).click();
	await page.getByLabel(/^Email \(optional\)$/).fill('ada@example.com');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('ada@example.com').first()).toBeVisible();

	await install(page, 'Reminders');
	await page.goto('/admin/p/reminders');
	await axe(page, 'reminders');
	await page.getByRole('link', { name: 'Pick-up soon' }).click();
	await axe(page, 'an automatic email');
	await page.getByLabel('Subject').fill('Ready for you, {{borrower}}');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nRM Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Pickup').fill(local(2 * 3600_000));
	await page.getByLabel('Return').fill(local(50 * 3600_000));
	await page.getByLabel('RM Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = page.url().match(/\/bookings\/(\d+)/)![1];
	const ours = () => post.mails.filter((m) => m.includes('Subject: Ready for you, Ada') && m.includes(`Checkout #${id} `));

	const before = post.mails.length;
	await page.goto('/admin/p/reminders');
	await page.getByRole('button', { name: 'Send what’s due now' }).click();
	await expect.poll(() => ours().length, { timeout: 15_000 }).toBe(1);
	const mail = ours()[0];
	expect(mail).toContain('To: ada@example.com');
	await page.getByRole('button', { name: 'Send what’s due now' }).click();
	await expect(page.getByText('Nothing is due right now.')).toBeVisible();
	expect(ours().length).toBe(1);
	expect(post.mails.length).toBeGreaterThan(before);
});
