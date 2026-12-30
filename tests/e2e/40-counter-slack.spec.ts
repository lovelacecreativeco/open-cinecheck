// Counter screen and Slack alerts in a browser. Slack: the test button refuses without an address, then a pasted
// hooks.slack.com address (SLACK_API_URL points it at a stand-in here) takes a test message and the booking made
// below. Counter screen: a booking for Ada Park picked up today is counted and named, the screen locks as a kiosk
// (menu hidden; it updates every minute, with a meta refresh for a browser without JavaScript) and unlocks with the password. Every new page passes axe in light and
// dark at 320 px without scrolling sideways. Both are uninstalled at the end.
import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { ADMIN, axe, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

const PORT = Number(process.env.E2E_STUB_PORT);
const HOOK = 'https://hooks.slack.com/services/T000E2E/B000E2E/counterslack1';
const got: Array<{ path: string; text: string }> = [];
let srv: Server;
test.beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			try {
				got.push({ path: req.url ?? '', text: String(JSON.parse(b).text ?? '') });
			} catch {
				got.push({ path: req.url ?? '', text: '' });
			}
			res.writeHead(200);
			res.end('ok');
		});
	});
	await new Promise<void>((ok) => srv.listen(PORT, '127.0.0.1', () => ok()));
});
test.afterAll(async () => new Promise<void>((ok) => srv.close(() => ok())));

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

const LIGHT = 'Counter screen light';
let bookingId = '';

test('Slack alerts: refused without an address, then a test message reaches the stand-in', async ({ page }) => {
	await ready(page);
	await install(page, 'Slack alerts');
	await page.goto('/admin/p/slack');
	await expect(page.getByRole('heading', { level: 1, name: 'Slack alerts' })).toBeVisible();
	await expect(page.getByText('No Slack address yet')).toBeVisible();
	await page.getByRole('button', { name: 'Send a test message' }).click();
	await expect(page.getByText(/Add the Slack webhook address under Settings → Plugins → Slack alerts first\./).first()).toBeVisible();
	expect(got).toHaveLength(0);
	await axeBoth(page, 'Slack alerts, no address');

	// An address that isn't Slack's is refused when it is tried.
	await page.goto('/admin/settings/plugins/slack');
	await page.locator('#plugin-slack').getByLabel('Slack webhook address', { exact: true }).fill('https://example.org/services/T/B/x');
	await page.getByRole('button', { name: 'Save Slack alerts settings' }).click();
	await expect(page.getByText('Slack alerts: settings saved.')).toBeVisible();
	await page.goto('/admin/p/slack');
	await expect(page.getByText('The webhook address won’t work')).toBeVisible();
	await page.getByRole('button', { name: 'Send a test message' }).click();
	await expect(page.getByText(/isn’t a Slack webhook address/).first()).toBeVisible();
	expect(got).toHaveLength(0);

	await page.goto('/admin/settings/plugins/slack');
	await page.locator('#plugin-slack').getByLabel('Slack webhook address', { exact: true }).fill(HOOK);
	await page.getByRole('button', { name: 'Save Slack alerts settings' }).click();
	await expect(page.getByText('Slack alerts: settings saved.')).toBeVisible();
	await page.goto('/admin/p/slack');
	await expect(page.getByText('No Slack address yet')).toHaveCount(0);
	await page.getByRole('button', { name: 'Send a test message' }).click();
	await expect(page.getByText('Sent. Look for it in the channel.')).toBeVisible();
	expect(got).toEqual([{ path: '/slack/services/T000E2E/B000E2E/counterslack1', text: expect.stringMatching(/^A test message from .+: Slack alerts post to this channel\.$/) }]);
	await expect(page.getByRole('cell', { name: 'Sent', exact: true }).first()).toBeVisible();
	await axeBoth(page, 'Slack alerts, a message sent');
});

test('Counter screen: a pickup today is counted and named; locked as a kiosk it stays put', async ({ page }) => {
	await ready(page);
	await install(page, 'Counter screen');
	await page.goto('/admin/p/counter-screen/screen');
	await expect(page.getByRole('heading', { level: 1, name: 'Today at the counter' })).toBeVisible();
	const pickups = page.getByRole('region', { name: 'Picking up today' });
	const before = Number(await pickups.locator('.num').innerText());

	// Gear of its own, booked for Ada Park from now (the form's own times).
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${LIGHT},Lights,1\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(LIGHT, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	bookingId = /\/bookings\/(\d+)/.exec(page.url())![1];

	await page.goto('/admin/p/counter-screen');
	await expect(page.getByRole('heading', { level: 1, name: 'Counter screen' })).toBeVisible();
	await axeBoth(page, 'Counter screen page');
	await page.getByRole('link', { name: 'Open the counter screen' }).click();
	await expect(page).toHaveURL(/\/p\/counter-screen\/screen$/);
	await expect(pickups.locator('.num')).toHaveText(String(before + 1));
	if (before + 1 <= 8) await expect(pickups.getByRole('listitem').filter({ hasText: `#${bookingId}` })).toContainText('Ada Park');
	for (const name of ['Picking up today', 'Due back today', 'Overdue']) await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
	// With JavaScript it updates in place: no live meta refresh (axe's timing rule, and it could fire on the next
	// page). The refresh is there for a browser without JavaScript, inside <noscript>, on a page loaded whole (Svelte
	// leaves a noscript's content out when it draws the page itself, so arriving by a link adds none).
	await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
	await page.reload();
	await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
	expect(await page.locator('head noscript').evaluateAll((els) => els.map((e) => e.textContent ?? '').join(' '))).toMatch(/http-equiv="refresh" content="60"/);
	await axeBoth(page, 'Counter screen, unlocked');

	await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
	await expect(page).toHaveURL(/\/p\/counter-screen\/screen$/);
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(/\/p\/counter-screen\/screen$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Today at the counter' })).toBeVisible();
	await axeBoth(page, 'Counter screen, locked');
	// On a wall screen it spans the whole screen, the type is sized from the screen (no cap, so 4K reads as large as
	// 1080p) and the page is one screen tall, even with every panel full: three names and "and N more" (filled in
	// here by copying a row, since the sample has fewer).
	for (const [width, height] of [[1920, 1080], [3840, 2160]]) {
		await page.setViewportSize({ width, height });
		expect(await page.evaluate(() => document.documentElement.scrollHeight), `${width}: as it is, one screen tall`).toBeLessThanOrEqual(height);
		await page.evaluate(() => {
			for (const panel of document.querySelectorAll('.panel-big')) {
				const row = document.querySelector('.names li');
				let list = panel.querySelector('.names');
				if (!list && row) { panel.querySelector('.none')?.remove(); list = document.createElement('ol'); list.className = row.parentElement!.className; panel.append(list); }
				list?.classList.remove('mid', 'full');
				// Short names: a long one makes its panel step down a size.
				while (list && list.children.length) list.lastElementChild!.remove();
				while (list && row && list.children.length < 3) list.append(row.cloneNode(true));
				if (!panel.querySelector('.more')) { const more = document.createElement('p'); more.className = 'more ' + [...(document.querySelector('.names li')?.parentElement?.classList ?? [])].filter((c) => c.startsWith('svelte-')).join(' '); more.textContent = 'and 12 more'; panel.append(more); }
			}
		});
		const m = await page.evaluate(() => ({
			tall: document.documentElement.scrollHeight,
			wide: document.querySelector('.panels')!.getBoundingClientRect().width,
			name: parseFloat(getComputedStyle(document.querySelector('.who')!).fontSize),
			time: parseFloat(getComputedStyle(document.querySelector('.what')!).fontSize)
		}));
		await page.screenshot({ path: `test-results/counter-screen-locked-${width}.png` });
		expect(m.tall, `${width}: one screen tall`).toBeLessThanOrEqual(height);
		expect(m.wide, `${width}: spans the screen`).toBeGreaterThan(width * 0.9);
		expect(m.name, `${width}: names about 3.5vw`).toBeGreaterThanOrEqual(width * 0.034);
		expect(m.time, `${width}: times about 2.5vw`).toBeGreaterThanOrEqual(width * 0.024);
		await page.reload();
	}
	// A busy day: eight names a panel (the most a locked screen lists) still fit one screen, a size smaller with the
	// time beside each name, and still read across the room.
	for (const [width, height] of [[1920, 1080], [3840, 2160]]) {
		await page.setViewportSize({ width, height });
		await page.evaluate(() => {
			for (const panel of document.querySelectorAll('.panel-big')) {
				const row = document.querySelector('.names li');
				let list = panel.querySelector('.names');
				if (!list && row) { panel.querySelector('.none')?.remove(); list = document.createElement('ol'); list.className = row.parentElement!.className; panel.append(list); }
				list?.classList.add('full');
				while (list && row && list.children.length < 8) list.append(row.cloneNode(true));
				if (!panel.querySelector('.more')) { const more = document.createElement('p'); more.className = 'more ' + [...(document.querySelector('.names li')?.parentElement?.classList ?? [])].filter((c) => c.startsWith('svelte-')).join(' '); more.textContent = 'and 12 more'; panel.append(more); }
			}
		});
		const m = await page.evaluate(() => ({
			tall: document.documentElement.scrollHeight,
			rows: Math.min(...[...document.querySelectorAll('.names')].map((l) => l.children.length)),
			name: parseFloat(getComputedStyle(document.querySelector('.names.full .who')!).fontSize)
		}));
		await page.screenshot({ path: `test-results/counter-screen-locked-${width}-eight.png` });
		expect(m.rows).toBe(8);
		expect(m.tall, `${width}: eight names, one screen tall`).toBeLessThanOrEqual(height);
		expect(m.name, `${width}: names about 1.8vw`).toBeGreaterThanOrEqual(width * 0.0175);
		await page.reload();
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page).toHaveURL(/\/p\/counter-screen\?unlocked=1$/);
});

test('Slack alerts: the booking made above is posted with a link; both uninstalled', async ({ page }) => {
	await ready(page);
	expect(bookingId).not.toBe('');
	await page.goto('/admin/p/slack');
	await page.getByRole('button', { name: 'Send what’s waiting now' }).click();
	await expect(page.getByText(/^\d+ sent/).first()).toBeVisible();
	const posted = got.find((g) => g.text.includes(`#${bookingId}:`));
	expect(posted?.text).toMatch(new RegExp(`^New \\w+ #${bookingId}: picks up .+ <http://localhost:\\d+/admin/bookings/${bookingId}\\|Open it>$`));
	expect(posted?.text).not.toContain('Ada');
	await uninstall(page, 'Slack alerts');
	await uninstall(page, 'Counter screen');
	expect((await page.goto('/admin/p/slack'))?.status()).toBe(404);
	expect((await page.goto('/admin/p/counter-screen/screen'))?.status()).toBe(404);
});
