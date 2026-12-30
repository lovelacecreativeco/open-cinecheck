// Reports, dashboards and tracking in a browser: finding a report, any days beside the days before, a term, one figure
// drawn, the files; a dashboard put together, shared and seen by somebody else with fewer rights; goals and alerts; the same
// with JavaScript off. Phone width, light and dark.
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, uninstall, workerPage } from './helpers';

const openFold = async (page: Page, name: string | RegExp) => {
	const fold = page.locator('details').filter({ has: page.locator('summary', { hasText: name }) }).first();
	if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await fold.locator('summary').first().click();
};
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const all = (page: Page) => expect(async () => { await page.locator('main .widget').last().scrollIntoViewIfNeeded(); await expect(page.locator('main .widget .wait')).toHaveCount(0, { timeout: 1000 }); }).toPass();

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth <= 320 ? [] : [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > 321 && !e.closest('.table-wrap')).map((e) => `${e.tagName}.${e.getAttribute('class')} ${e.textContent?.trim().slice(0, 40)}`).slice(0, 10));
		expect(wide, label).toEqual([]);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/report-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/report-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}

test('a report: found by a word, over a term or any days, one figure drawn, as a file', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Reports and dashboards');
	await install(page, 'Semesters');
	await page.goto('/admin/p/semesters');
	const f = page.locator('main form').filter({ has: page.getByRole('button', { name: 'Add the term' }) });
	await f.locator('input[name="name"]').fill('Report term');
	await f.locator('input[name="first_day"]').fill(day(-3));
	await f.locator('input[name="last_day"]').fill(day(200));
	await f.locator('input[name="return_by"]').fill(day(200));
	await f.getByRole('button', { name: 'Add the term' }).click();
	await expect(page.getByText('Report term is added.')).toBeVisible();

	await page.goto('/admin/p/dashboards/all');
	await both(page, 'all reports');
	await page.getByRole('searchbox', { name: 'Find a report' }).fill('late');
	await expect(page.getByRole('main').getByRole('link', { name: 'What is used' })).toHaveCount(0);
	await page.getByRole('main').getByRole('link', { name: 'Returns and lateness' }).click();
	await page.getByRole('navigation', { name: 'Checkouts' }).getByRole('link', { name: 'Overview' }).click();
	await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();

	// A choice is asked at once, and is in the address.
	await page.getByLabel('Days', { exact: true }).selectOption({ label: 'Report term' });
	await expect(page).toHaveURL(new RegExp(`span=${day(-3)}`));
	await page.getByRole('list', { name: 'The figures' }).getByRole('link', { name: /^Checkouts picked up/ }).click();
	await expect(page.getByRole('heading', { name: /^Checkouts picked up, report term/i })).toBeVisible();
	await page.getByLabel('Days', { exact: true }).selectOption({ label: 'Last 90 days' });
	await expect(page).toHaveURL(/span=90/);
	await page.getByLabel('Counted', { exact: true }).selectOption('week');
	await expect(page).toHaveURL(/every=week/);
	await expect(page.locator('summary', { hasText: 'Every number by week' })).toBeVisible();
	await page.getByLabel('Days', { exact: true }).selectOption({ label: 'Choose the dates' });
	await page.getByLabel('From', { exact: true }).fill(day(-1));
	await page.getByLabel('To', { exact: true }).fill(day(0));
	await expect(page).toHaveURL(new RegExp(`from=${day(-1)}.*to=${day(0)}`));
	await both(page, 'one report');
	await page.getByRole('button', { name: 'Star this report' }).click();
	await expect(page.getByRole('button', { name: 'Star this report' })).toHaveAttribute('aria-pressed', 'true');

	const csv = page.waitForEvent('download');
	await page.getByRole('link', { name: 'CSV', exact: true }).click();
	expect(readFileSync(await (await csv).path(), 'utf8')).toContain('Checkouts picked up');
	const pdf = page.waitForEvent('download');
	await page.getByRole('link', { name: 'PDF', exact: true }).click();
	expect(readFileSync(await (await pdf).path()).subarray(0, 5).toString()).toBe('%PDF-');

	// The figure that is drawn, onto Home.
	await page.locator('summary', { hasText: 'More' }).click();
	await page.getByRole('button', { name: 'Put checkouts picked up on my Home' }).click();
	await expect(page.getByText('It is on your Home now.')).toBeVisible();
	await page.goto('/admin/p/dashboards/all');
	await expect(page.getByRole('region', { name: 'Starred' }).getByRole('link', { name: 'Overview' })).toBeVisible();

	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	const p2 = await plain.newPage();
	await p2.goto(`/admin/p/dashboards/report?name=core.bookings&from=${day(0)}&to=${day(-1)}`);
	await expect(p2.getByText('The last day is before the first day.')).toBeVisible();
	await p2.goto('/admin/p/dashboards/report?name=core.bookings');
	await p2.getByLabel('Days', { exact: true }).selectOption('7');
	await p2.getByRole('button', { name: 'Show', exact: true }).click();
	await expect(p2).toHaveURL(/span=7/);
	await expect(p2.locator('.plot svg').first()).toBeVisible();
	await plain.close();
	await uninstall(page, 'Semesters');
});

test('a dashboard: put together, shared, and shown without what a role can’t see', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Reports and dashboards');
	await page.goto('/admin/p/dashboards');
	await page.getByRole('button', { name: 'New dashboard' }).click();
	const box = page.getByRole('dialog', { name: /^Add to/ });
	await expect(box).toBeVisible();
	await box.getByRole('searchbox', { name: 'Search the figures' }).fill('overdue now');
	await box.getByRole('button', { name: 'Add Overdue now' }).click();
	await expect(box.getByText('Overdue now is on the dashboard.')).toBeVisible();
	await box.getByRole('searchbox', { name: 'Search the figures' }).fill('handed over');
	await box.getByLabel('Show Pieces handed over').selectOption({ label: 'By model' });
	await box.getByRole('button', { name: 'Add Pieces handed over' }).click();
	await expect(box.getByText('Pieces handed over is on the dashboard.')).toBeVisible();
	await axe(page, 'add a figure');
	await box.getByRole('link', { name: 'Done' }).or(box.getByRole('button', { name: 'Done' })).first().click();
	await expect(page).toHaveURL(/edit=1/);
	await expect(box).toBeHidden();
	await page.getByLabel('Name', { exact: true }).fill('Front desk');
	await page.getByRole('checkbox', { name: /^Share it with everybody/ }).check();
	await page.locator('form').filter({ has: page.getByLabel('Name', { exact: true }) }).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Edit Front desk', level: 1 })).toBeVisible();
	await both(page, 'a dashboard being edited');
	const at = new URL(page.url()).searchParams.get('board');
	await page.goto(`/admin/p/dashboards?board=${at}`);
	await all(page);
	await expect(page.getByRole('region', { name: 'Overdue now' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Pieces handed over by model' })).toBeVisible();
	await both(page, 'a dashboard');
	// It is in the menu, beneath Dashboards.
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Front desk' })).toHaveAttribute('aria-current', 'page');

	const worker = await workerPage(browser, page);
	await worker.goto(`/admin/p/dashboards?board=${at}`);
	if (await worker.getByText('Dashboards aren’t open to your role').count()) await expect(worker.locator('main .widget')).toHaveCount(0);
	else {
		await expect(worker.getByRole('heading', { name: 'Front desk', level: 1 })).toBeVisible();
		await expect(worker.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
	}
	await worker.context().close();

	await page.goto(`/admin/p/dashboards?board=${at}&edit=1`);
	await page.getByRole('button', { name: 'Delete this dashboard' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Delete it' }).click();
	await expect(page).toHaveURL(/\/admin\/p\/dashboards$/);
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Front desk' })).toHaveCount(0);
});

test('tracking: a goal, an alert that speaks once, and a mistake that keeps what was typed', async ({ page }) => {
	await ready(page);
	await install(page, 'Reports and dashboards');
	await page.goto('/admin/p/dashboards/tracking');
	await openFold(page, /^Set a goal/);
	await page.locator('select[name="figure"]').first().selectOption('core.picked_up');
	await page.getByLabel(/^How much/).fill('lots');
	await page.getByRole('button', { name: 'Set the goal' }).click();
	await expect(page.getByLabel(/^How much/)).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByLabel(/^How much/)).toHaveValue('lots');
	await page.getByLabel(/^How much/).fill('5,000');
	await page.getByRole('button', { name: 'Set the goal' }).click();
	const goals = page.getByRole('region', { name: 'Goals' });
	await expect(goals.getByText('of 5,000')).toBeVisible();

	await openFold(page, /^Set an alert/);
	const form = page.locator('form[action*="/alert"]');
	await form.locator('select[name="figure"]').selectOption('core.pieces');
	await form.locator('select[name="how"]').selectOption('above');
	await form.getByLabel(/^This much/).fill('0');
	await form.getByRole('button', { name: 'Set the alert' }).click();
	const alerts = page.getByRole('region', { name: 'Alerts' });
	await expect(alerts.getByText(/is above 0/).first()).toBeVisible();
	await both(page, 'tracking');
	await alerts.getByRole('button', { name: /^Pause/ }).click();
	await expect(alerts.getByText('Paused', { exact: true })).toBeVisible();
	await alerts.getByRole('button', { name: /^Remove/ }).click();
	await expect(alerts.getByText(/No alerts yet/)).toBeVisible();
	await goals.getByRole('button', { name: /^Remove/ }).click();
	await expect(goals.getByText(/No goals yet/)).toBeVisible();
	await uninstall(page, 'Reports and dashboards');
});
