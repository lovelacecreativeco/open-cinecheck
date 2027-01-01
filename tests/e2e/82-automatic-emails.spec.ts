// Email when the mail server is down, and the switch and words of each automatic email: what an administrator sees
// and presses, and what arrives.
import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:net';
import { axe, install, signIn } from './helpers';

const mails: string[] = [];
let smtp: Server | null = null, port = 0;
/** A mail server that keeps what it is sent, on the same port each time. */
const up = () => new Promise<void>((ok) => {
	smtp = createServer((c) => {
		let data = false, msg = '';
		c.on('error', () => {});
		c.write('220 catcher\r\n');
		c.on('data', (d) => {
			for (const line of d.toString('utf8').split('\r\n')) {
				if (data) { if (line === '.') { data = false; mails.push(msg); msg = ''; c.write('250 queued\r\n'); } else msg += `${line}\n`; continue; }
				if (!line) continue;
				const cmd = line.slice(0, 4).toUpperCase();
				if (cmd === 'DATA') { data = true; c.write('354 go\r\n'); } else if (cmd === 'QUIT') c.end('221 bye\r\n'); else c.write('250 OK\r\n');
			}
		});
	});
	smtp.listen(port, '127.0.0.1', () => { port = (smtp!.address() as { port: number }).port; ok(); });
});
const down = () => new Promise<void>((ok) => (smtp ? smtp.close(() => { smtp = null; ok(); }) : ok()));
test.afterAll(down);

test('an email that can’t go waits, says so, and goes when the server is back; one can be stopped', async ({ page }) => {
	await up();
	await signIn(page);
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(port));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Gear Room <gear@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await install(page, 'Reminders');
	await page.goto('/admin/borrowers?q=Ada%20Park');
	// The one in Video 1: a class list may have brought in a second Ada Park.
	await page.getByRole('row').filter({ hasText: 'Video 1' }).getByRole('link', { name: 'Ada Park', exact: true }).click();
	await page.getByLabel(/^Email \(optional\)$/).fill('ada@example.com');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('ada@example.com').first()).toBeVisible();

	// "A booking was made" is off to start; turned on, it goes when a booking is made.
	await page.goto('/admin/settings/email');
	await page.getByRole('link', { name: 'Open automatic emails' }).click();
	await axe(page, 'automatic emails');
	await page.setViewportSize({ width: 320, height: 800 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await axe(page, 'automatic emails on a phone');
	await page.setViewportSize({ width: 1280, height: 800 });
	const made = page.locator('#core-booking_made');
	await made.getByRole('button', { name: /^Turn on/ }).click();
	await expect(made.getByText('On', { exact: true })).toBeVisible();
	await expect(page.getByText(/” is on\.$/)).toBeVisible();

	await down();
	const local = (h: number) => new Date(Date.now() + h * 3600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	const book = async (from: number) => {
		await page.goto('/admin/bookings/new');
		await page.getByLabel(/^(Student|Borrower|Customer)$/).selectOption({ label: 'Ada Park (Video 1)' });
		await page.getByLabel('Pickup').fill(local(from));
		await page.getByLabel('Return').fill(local(from + 24));
		await page.locator('input[type=number]').first().fill('1');
		await page.getByRole('button', { name: 'Book it', exact: true }).click();
		await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
		return page.url().match(/\/bookings\/(\d+)/)![1];
	};
	const one = await book(24 * 20), two = await book(24 * 40);
	const line = (n: string) => page.locator('.sent li').filter({ hasText: new RegExp(`#${n}\\b`) });
	// The whole list: Reminders may have a page of its own waiting, about gear earlier tests left due.
	const ALL = '/admin/settings/email?more-emails=500';
	// Tried within a second or two of being written; or at the next minute, when two about gear an earlier test left due
	// were tried first: two in a row that find nobody there, and the rest wait.
	test.setTimeout(600_000);
	await expect.poll(async () => { await page.goto(ALL); return line(two).innerText(); }, { timeout: 150_000 }).toMatch(/Waiting[\s\S]*Nothing answered[\s\S]*Tried 1 time, next/);
	await expect(line(one)).toContainText('Waiting');
	await axe(page, 'email settings with email waiting');
	await page.setViewportSize({ width: 320, height: 800 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await page.setViewportSize({ width: 1280, height: 800 });

	await line(two).getByRole('button', { name: /^Don’t send/ }).click();
	await expect(page.getByText('It won’t be sent.')).toBeVisible();
	await expect(line(two)).toContainText('Stopped');
	await page.goto('/admin/settings/status');
	await expect(page.getByText(/\d+ (email is|emails are) waiting since/)).toBeVisible();

	// On a slow computer it was tried a second time by now, and the next try is five minutes after that.
	await up();
	// Told apart by the booking: Reminders may write to Ada today too, about gear an earlier test left due.
	const about = (n: string) => mails.filter((m) => m.includes(`#${n}`));
	await expect.poll(() => about(one).length, { timeout: 390_000 }).toBe(1);
	expect(about(one)[0]).toContain('To: ada@example.com');
	expect(about(two)).toEqual([]);
	// It is written down a moment after the other server has it.
	await expect.poll(async () => { await page.goto(ALL); return line(one).innerText(); }, { timeout: 60_000 }).toContain('Sent');
	// The one that was stopped can still be sent by hand.
	await line(two).getByRole('button', { name: /^Send again/ }).click();
	await expect(page.getByText('It goes out within a minute.')).toBeVisible();
	await expect.poll(() => about(two).length, { timeout: 15_000 }).toBe(1);
});

test('an email turned off sends nothing; its words can be changed and put back', async ({ page }) => {
	if (!smtp) await up();
	await signIn(page);
	await page.goto('/admin/settings/email/automatic/core.booking_made');
	await axe(page, 'one automatic email');
	const ours = await page.getByLabel('Subject').inputValue();
	await page.getByLabel('Subject').fill('Yours: {{nonsense}}');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/\{\{nonsense\}\} isn’t a placeholder/)).toBeVisible();
	await expect(page.getByLabel('Subject')).toHaveValue('Yours: {{nonsense}}');
	await page.getByLabel('Subject').fill('It is yours');
	await page.getByLabel('Send this email').uncheck();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await expect(page.getByLabel('Send this email')).not.toBeChecked();
	await page.goto('/admin/settings/email/automatic');
	await expect(page.locator('#core-booking_made')).toContainText('Your words');
	await expect(page.locator('#core-booking_made').getByText('Off', { exact: true })).toBeVisible();
	await page.locator('#core-booking_made').getByRole('link').click();
	await page.getByRole('button', { name: 'Go back to our words' }).click();
	await expect(page.getByLabel('Subject')).toHaveValue(ours);
	await expect(page.getByLabel('Send this email')).not.toBeChecked();
});
