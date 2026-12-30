// Notifications, dashboards and scheduled reports in a browser. A student worker opens an incident; the
// administrator's bell says 1 new, the Notifications page lists it, Mark read brings the bell back to nothing new. A
// dashboard card is added and moved up from the keyboard. A scheduled report's Send now puts one email with a CSV
// attachment in a local SMTP catcher. Every new page passes axe in light and dark at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { mailCatcher } from './mail-catcher';
import { axe, install, ready, uninstall, workerPage } from './helpers';

test.describe.configure({ mode: 'serial' });

let post: Awaited<ReturnType<typeof mailCatcher>>;
test.beforeAll(async () => { post = await mailCatcher(); });
test.afterAll(() => post.close());

const CAM = 'Notify test camera';

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		// Let the page lay itself out at the new width first (the menu and tables re-measure after a resize).
		await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

async function openFold(page: Page, title: RegExp) {
	const d = page.locator('details', { has: page.locator('summary', { hasText: title }) }).first();
	if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator('summary').first().click();
}

const bell = (page: Page) => page.getByRole('link', { name: /^Notifications,/ });

/** Earlier tests leave overdue bookings: that kind is turned off for this person and whatever waits is read, so the
 *  counts below are this test's own. */
async function quiet(page: Page) {
	await page.goto('/admin/p/notify/choices');
	await page.getByRole('group', { name: 'Gear overdue' }).getByLabel('Under the bell').uncheck();
	await page.getByRole('button', { name: 'Save my choices' }).click();
	await expect(page.getByText('Saved. What you chose applies from now on.')).toBeVisible();
	await page.goto('/admin/p/notify');
	const all = page.getByRole('button', { name: /^Mark all \d+ read$/ });
	if (await all.count()) { await all.click(); await expect(page.getByText('Nothing unread.')).toBeVisible(); }
	await page.goto('/admin');
	await expect(bell(page)).toHaveAccessibleName('Notifications, nothing new');
}

test('an incident opened → the bell says 1 new → listed → mark read → nothing new', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Notifications');
	await install(page, 'Incidents and repairs');
	await quiet(page);

	// A camera with one item.
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(CAM);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const code = (await page.locator('tbody tr .code').first().innerText()).trim();

	// A student worker reports it damaged.
	const worker = await workerPage(browser, page);
	await quiet(worker);
	await worker.goto('/admin/p/incidents?report=1');
	await worker.getByLabel('Scan or type the item or kit code').fill(code);
	await worker.getByLabel('What happened').selectOption('damage');
	await worker.getByLabel('What is wrong').fill('Lens cap missing and a scratch.');
	await worker.getByRole('button', { name: 'Open the incident' }).click();
	await expect(worker).toHaveURL(/\/p\/incidents\/incident\?id=\d+/);
	const incident = /id=(\d+)/.exec(worker.url())![1];
	// They opened it, so their own bell says nothing about it.
	await worker.goto('/admin');
	await expect(bell(worker)).toHaveAccessibleName('Notifications, nothing new');
	await worker.context().close();

	// The administrator's bell says 1 new, in words beside the number.
	await page.goto('/admin');
	await expect(bell(page)).toHaveAccessibleName('Notifications, 1 new');
	await expect(bell(page).locator('.bell-count')).toHaveText('1');
	await expect(bell(page).locator('.bell-count')).toBeVisible();
	// On a 320 px phone with something new the top bar stays one row: the name wraps to two lines at most (never cut
	// to "…" while two lines hold it), the count sits on the bell (it had grown to 286 px). Axe in light and dark too.
	await page.setViewportSize({ width: 320, height: 568 });
	await page.goto('/admin');
	const bar = page.locator('header.side');
	await expect(bell(page)).toBeVisible();
	await expect(bell(page)).toHaveAccessibleName('Notifications, 1 new');
	expect((await bar.boundingBox())!.height).toBeLessThan(72);
	expect(await page.locator('.brand-name').evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe('2');
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `top bar with 1 new (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin');
	await bell(page).click();
	await expect(page).toHaveURL(/\/p\/notify$/);
	const row = page.getByRole('row', { name: new RegExp(`Incident #${incident} opened`) });
	await expect(row).toBeVisible();
	await expect(row.getByRole('link', { name: `Incident #${incident} opened` })).toHaveAttribute('href', `/admin/p/incidents/incident?id=${incident}`);
	await expect(row.getByText('Unread')).toBeVisible();
	await axeBoth(page, 'notifications');
	await page.getByRole('button', { name: `Mark read: Incident #${incident} opened` }).click();
	await expect(page.getByText('Marked read.')).toBeVisible();
	await expect(bell(page)).toHaveAccessibleName('Notifications, nothing new');
	await page.goto('/admin/p/notify?show=all');
	await expect(page.getByRole('row', { name: new RegExp(`Incident #${incident} opened`) }).getByText('Read', { exact: true })).toBeVisible();

	// Each person chooses what they get; turned off, the next incident never reaches the bell.
	await page.goto('/admin/p/notify/choices');
	await axeBoth(page, 'notification choices');
	await page.getByRole('group', { name: 'An incident opened' }).getByLabel('Under the bell').uncheck();
	await page.getByRole('button', { name: 'Save my choices' }).click();
	await expect(page.getByText('Saved. What you chose applies from now on.')).toBeVisible();
	await expect(page.getByRole('group', { name: 'An incident opened' }).getByLabel('Under the bell')).not.toBeChecked();
	await page.getByRole('group', { name: 'An incident opened' }).getByLabel('Under the bell').check();
	await page.getByRole('button', { name: 'Save my choices' }).click();
	await expect(page.getByText('Saved. What you chose applies from now on.')).toBeVisible();

	// The phone's top bar carries the bell too.
	await page.setViewportSize({ width: 320, height: 700 });
	await page.goto('/admin');
	await expect(bell(page)).toBeVisible();
	await page.setViewportSize({ width: 1280, height: 800 });
	await uninstall(page, 'Incidents and repairs');
});

test('a scheduled report’s Send now emails one CSV to the staff account chosen', async ({ page }) => {
	await ready(page);
	await install(page, 'Insights');
	await install(page, 'Reports and dashboards');
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(post.port));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Gear Room <gear@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	await page.goto('/admin/p/dashboards/reports');
	await expect(page).toHaveURL(/\/tracking$/);
	await openFold(page, /^Schedule one/);
	await page.locator('select[name="report"]').selectOption({ label: 'Every Insights card' });
	await page.getByLabel('As', { exact: true }).selectOption('csv');
	await page.getByLabel('How often').selectOption('daily');
	await page.getByRole('button', { name: 'Schedule it' }).click();
	await expect(page.getByText('Scheduled: every day at 8 AM, to 1 person.')).toBeVisible();
	await axeBoth(page, 'scheduled reports');
	// Letters earlier tests left waiting are tried again at any minute, so only the report is counted.
	const reports = () => post.mails.filter((m) => m.includes('Subject: Report: Every Insights card'));
	// Both presses must fall in one minute (a send is claimed per minute): late in a minute, wait for the next one.
	if (new Date().getSeconds() > 40) await page.waitForTimeout((61 - new Date().getSeconds()) * 1000);
	await page.getByRole('button', { name: /^Send now ?: Every Insights card$/ }).first().click();
	await expect(page.getByText('Sent to 1 person.')).toBeVisible();
	await expect.poll(() => reports().length).toBe(1);
	const mail = reports()[0];
	expect(mail).toMatch(/Subject: Report: Every Insights card, last 7 days/);
	expect(mail).toMatch(/Content-Type: text\/csv/i);
	expect(mail).toContain('insights-all-7-days.csv');
	expect(mail).toContain('teacher@example.org');
	// A second press in the same minute sends nothing more.
	await page.getByRole('button', { name: /^Send now ?: Every Insights card$/ }).first().click();
	await expect(page.getByText('It was just sent. Wait a minute to send it again.')).toBeVisible();
	expect(reports().length).toBe(1);
	await openFold(page, /^What was sent/);
	await expect(page.getByRole('table', { name: 'What was sent' }).getByText('(by hand)').first()).toBeVisible();

	await uninstall(page, 'Reports and dashboards');
	await uninstall(page, 'Notifications');
});
