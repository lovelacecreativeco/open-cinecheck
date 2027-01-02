// Numbers over time are charts: drawn without JavaScript, read out by the arrow keys, their numbers in a fold and a CSV.
// And a booking with a lot of gear never fills another list: the first few, how many more, and a link to it.
import { expect, test } from '@playwright/test';
import { DAY_END, DAY_START } from '../../src/plugins/staffing/schedule';
import { pdfText } from '../helpers/pdf-text';
import { axe, borrowerNamed, install, pluginGear, ready } from './helpers';

test('how busy it gets, and a dashboard, are charts with their numbers and a CSV', async ({ page, browser }) => {
	await ready(page);
	for (const n of ['Staffing schedule', 'Reports and dashboards']) await install(page, n);
	await page.setViewportSize({ width: 390, height: 844 });
	// The page opens without its numbers; they are asked for one after another, never two at once.
	let open = 0, most = 0, asked = 0;
	const chart = page.getByRole('region', { name: 'Checkouts picked up', exact: true }).filter({ has: page.locator('.plot') });
	await page.route('**/p/dashboards/files/widget.json**', async (r) => { asked++; most = Math.max(most, ++open); await new Promise((ok) => setTimeout(ok, 400)); open--; await r.continue(); });
	await page.goto('/admin/p/dashboards');
	await expect(page.locator('main .widget .wait').first()).toBeVisible();
	expect(await page.locator('main .plot').count()).toBe(0);
	const widgets = await page.locator('main .widget').count();
	await expect(async () => { await page.locator('main .widget').last().scrollIntoViewIfNeeded(); await expect(page.locator('main .widget .wait')).toHaveCount(0, { timeout: 1000 }); }).toPass();
	await expect(chart).toBeVisible();
	expect([asked, most]).toEqual([widgets, 1]);
	// One that fails says so, and a press tries again.
	await page.unroute('**/p/dashboards/files/widget.json**');
	const over = /widget\.json.*key=over\.core--picked_up/;
	await page.route(over, (r) => r.abort());
	await page.goto('/admin/p/dashboards?span=7');
	await expect(page.getByText('This didn’t load.')).toBeVisible();
	await page.unroute(over);
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(chart).toBeVisible();
	await page.goto('/admin/p/dashboards');
	await expect(chart).toBeVisible();
	await expect(chart.getByRole('img')).toHaveAttribute('aria-label', /Most: .+: \d+/);
	// The arrow keys read each point: the first press the highest, then its neighbors; Escape puts it away.
	const plot = chart.locator('.plot');
	await expect(plot).toHaveAttribute('tabindex', '0');
	await plot.focus();
	await page.keyboard.press('ArrowRight');
	await expect(chart.locator('.tip')).toContainText(/\d/);
	const first = await chart.locator('.tip').innerText();
	await page.keyboard.press('ArrowLeft');
	await expect(chart.locator('.tip')).not.toHaveText(first);
	await page.keyboard.press('Escape');
	await expect(chart.locator('.tip')).toHaveCount(0);
	// The numbers, and the same ones as a file.
	await chart.getByText('The numbers').click();
	await expect(chart.locator('.numbers tr')).toHaveCount(31);
	const wait = page.waitForEvent('download');
	await chart.getByRole('button', { name: 'Download (CSV)' }).click();
	const file = await wait;
	expect(file.suggestedFilename()).toMatch(/picked-up.*\.csv$/);
	const text = await new Response((await file.createReadStream()) as unknown as ReadableStream).text();
	expect(text.trim().split('\r\n')).toHaveLength(31);

	await page.goto('/admin/p/staffing/busy');
	await expect(page.getByRole('heading', { name: 'The counter' })).toBeVisible();
	await expect(page.locator('main table:visible')).toHaveCount(0);
	// The chart covers the hours staff are scheduled for. The only gear handed over here went out as these tests ran, so
	// late at night or on a weekend there is rightly nothing to draw; at any other hour an empty chart is a fault.
	const outside = (t: number) => { const d = new Date(t), m = d.getHours() * 60 + d.getMinutes(); return m < DAY_START || m >= DAY_END || [0, 6].includes(d.getDay()); };
	const none = page.getByText('Nothing to draw yet.');
	// The day already open isn't a link, so whichever other one is offered.
	const other = page.getByRole('navigation', { name: 'Day' }).first().getByRole('link', { name: /^(Mon|Tue|Wed|Thu|Fri)$/ }).last();
	await expect(none.or(other).first()).toBeVisible();
	if (await none.count()) expect([Date.now(), Date.now() - 20 * 60_000].some(outside), 'an empty chart in the daytime').toBe(true);
	else {
		const day = (await other.innerText()).trim();
		await other.click();
		await expect(page.getByRole('heading', { name: new RegExp(`^Through a ${day}`) })).toBeVisible();
	}
	const csv = await page.request.get('/admin/p/staffing/files/busy');
	expect((await csv.text()).split('\r\n')[0]).toBe('Place,Day,From,Average');

	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		for (const path of ['/admin/p/dashboards', '/admin/p/staffing/busy']) {
			await page.goto(path);
			await expect(async () => { await page.locator('.later, main .widget').last().scrollIntoViewIfNeeded(); await expect(page.locator('main .wait')).toHaveCount(0, { timeout: 1000 }); }).toPass();
			await axe(page, `${path} ${scheme}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(391);
		}
	}
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), viewport: { width: 390, height: 844 } });
	const p = await plain.newPage();
	await p.goto('/admin/p/dashboards');
	await p.getByRole('link', { name: 'Show the charts' }).first().click();
	await expect(p.getByRole('region', { name: 'Checkouts picked up', exact: true }).locator('path.line:not(.before)').first()).toBeAttached();
	await expect(p.getByRole('button', { name: 'Download (CSV)' })).toHaveCount(0);
	await plain.close();
});

test('a booking with a lot of gear: the first few on the day’s sheet, all of it on paper and on its own page', async ({ page }) => {
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Lena Long');
	await page.goto('/admin/bookings/new?pickup=2031-05-05T09:00&return=2031-05-06T15:00');
	await page.getByLabel('Student').selectOption({ label: 'Lena Long (Video 1)' });
	const boxes = page.locator('main input[type="number"]:visible');
	let n = 0;
	for (let i = 0; i < (await boxes.count()) && n < 18; i++) {
		if ((await boxes.nth(i).getAttribute('max')) === '0' || !(await boxes.nth(i).isEnabled())) continue;
		await boxes.nth(i).fill('1');
		n++;
	}
	expect(n).toBe(18);
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const at = new URL(page.url()).pathname;
	const lines = page.getByRole('region', { name: /On this/ }).locator('ul.lines > li');
	await expect(lines).toHaveCount(10);
	await page.getByRole('link', { name: /^Show the last 8$/ }).first().click();
	await expect(lines).toHaveCount(18);

	await page.goto('/admin/paper?day=2031-05-05');
	const row = page.locator('tr', { hasText: 'Lena Long' });
	await expect(row.locator('.gear:visible')).toHaveCount(5);
	await expect(row.getByRole('link', { name: 'and 13 more' })).toHaveAttribute('href', at);
	const words = (await pdfText(await (await page.request.get('/admin/paper/day.pdf?day=2031-05-05&only=list')).body())).flat().join(' ');
	expect(words).toContain('Lena Long');
	expect(words.match(/1\s*×/g)).toHaveLength(18);
});
