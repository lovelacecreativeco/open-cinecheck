import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, workerPage, WORKER } from './helpers';

// Staffing schedule and Student workers: installed in one press each, availability ticked by a student worker, a
// need and a most-hours set by an administrator, a suggestion accepted and published, the worker's details and the
// weekly time card as a PDF and a CSV.
test.describe.configure({ mode: 'serial' });

async function openFold(page: Page, title: string) {
	const d = page.locator('details', { has: page.locator('summary', { hasText: title }) });
	if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator('summary').first().click();
}

/** A date a few days back, as the date box and the week's address write it. */
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test('staffing: availability, a need, a suggestion accepted and published; the worker sees their shift', async ({ page, browser }) => {
	await ready(page);
	for (const n of ['Time tracking', 'Staffing schedule', 'Student workers']) await install(page, n);
	const w = await workerPage(browser, page);

	// The worker ticks Monday 9:00 to 1:00 (each box is the half hour starting then).
	await w.goto('/admin/p/staffing/availability');
	for (const t of ['9:00', '9:30', '10:00', '10:30', '11:00', '11:30']) await w.getByLabel(`Mon ${t} am`, { exact: true }).check();
	await w.getByLabel('Mon 12:00 pm', { exact: true }).check();
	await w.getByLabel('Mon 12:30 pm', { exact: true }).check();
	await w.getByLabel('Hours you’d like a week').fill('8');
	await w.getByRole('button', { name: 'Save my availability' }).first().click();
	await expect(w.getByText(/Saved: 4 h a week you can work/)).toBeVisible();
	await expect(w.getByLabel('Mon 9:00 am', { exact: true })).toBeChecked();
	// The schedule is for administrators.
	expect((await w.request.get('/admin/p/staffing/schedule')).status()).toBe(403);
	expect((await w.request.get('/admin/p/staffing/files/shifts')).status()).toBe(403);

	// The administrator adds a need and the worker's most hours, then asks for a suggestion.
	await page.goto('/admin/p/staffing/schedule');
	await openFold(page, 'Add a need');
	const need = page.locator('form#add-need-form');
	await need.getByLabel('Where').selectOption({ label: 'The counter' });
	await need.getByLabel('Day').selectOption({ label: 'Monday' });
	await need.getByLabel('From').selectOption({ label: '9:00 am' });
	await need.getByLabel('Until').selectOption({ label: '1:00 pm' });
	await need.getByRole('button', { name: 'Add the need' }).click();
	await expect(page.getByText('Added: The counter, Monday 9:00 am to 1:00 pm.')).toBeVisible();
	const max = page.locator('form#max');
	await max.getByLabel('Who').selectOption({ label: WORKER.name });
	await max.getByLabel('Hours a week').fill('10');
	await max.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved: at most 10 h a week.')).toBeVisible();

	await page.getByRole('link', { name: 'Suggest shifts' }).click();
	const sug = page.getByRole('table', { name: 'Suggested shifts' });
	await expect(sug.getByRole('cell', { name: WORKER.name, exact: true })).toBeVisible();
	await expect(page.getByRole('table', { name: 'Shifts', exact: true }).getByRole('cell', { name: WORKER.name, exact: true })).toHaveCount(0); // nothing until accepted
	await axe(page, 'staffing schedule with a suggestion');
	await page.getByRole('button', { name: `Accept: ${WORKER.name}, Mon 9:00 am` }).click();
	await expect(page.getByText(`Added: ${WORKER.name}, Monday 9:00 am to 1:00 pm, The counter.`)).toBeVisible();

	// Not published yet: the worker sees nothing.
	await w.goto('/admin/p/staffing');
	await expect(w.getByText('No shifts published for you yet')).toBeVisible();
	await page.goto('/admin/p/staffing/schedule');
	await page.getByRole('button', { name: 'Publish the week' }).click();
	await expect(page.getByText(/Published. 1 new shift is/)).toBeVisible();
	await w.goto('/admin/p/staffing');
	const mine = w.getByRole('table', { name: 'Your shifts, every week' });
	await expect(mine.getByRole('cell', { name: 'Monday' })).toBeVisible();
	await expect(mine.getByRole('cell', { name: '1:00 pm' })).toBeVisible();

	// The week's CSV.
	const csv = await page.request.get('/admin/p/staffing/files/shifts');
	expect(csv.status()).toBe(200);
	expect(await csv.text()).toMatch(/^Day,From,Until,Place,Name,Hours,Published\r\nMonday,9:00 am,1:00 pm,The counter,Jo Worker,4.00,yes/);

	// Busy times: little data says so; the button rewrites the needs.
	await page.goto('/admin/p/staffing/busy');
	await expect(page.getByRole('heading', { name: 'The counter' })).toBeVisible();
	await expect(page.getByText('Little data yet').first()).toBeVisible();
	await page.getByLabel('Replace every need I have now').check();
	await page.getByRole('button', { name: 'Set needs from busy times' }).click();
	await expect(page.getByText(/The needs are set from busy times/)).toBeVisible();
	// The schedule says when, and offers the same button.
	await page.goto('/admin/p/staffing/schedule');
	await expect(page.getByText(/^Set from busy times on /)).toBeVisible();
	await page.locator('form#from-busy').getByLabel('Replace every need I have now').check();
	await page.locator('form#from-busy').getByRole('button', { name: 'Set needs from busy times' }).click();
	await expect(page.getByText(/The needs are set from busy times/)).toBeVisible();
	await w.context().close();
});

test('student workers: details filled in by the worker, hours rounded, the time card as a PDF and a CSV', async ({ page, browser }) => {
	await ready(page);
	for (const n of ['Time tracking', 'Staffing schedule', 'Student workers']) await install(page, n);
	const w = await workerPage(browser, page);
	await w.goto('/admin/p/student-workers');
	await expect(w.getByText('You aren’t set up as a student worker')).toBeVisible();

	await page.goto('/admin/p/student-workers');
	const add = page.locator('form#add');
	await add.getByLabel('Who on staff').selectOption({ label: WORKER.name });
	await add.getByRole('button', { name: 'Add' }).click();
	await expect(page.getByText(`${WORKER.name} is a student worker.`)).toBeVisible();
	// What is left is a count linking to the worker's details ("7 details to fill in", never "missing"; no "(optional)" on those fields, and
	// one blank choice in Worker type, with the types from the setting); the row's button is "Remove".
	const sw = page.getByRole('table', { name: 'Student workers' });
	await expect(sw.getByRole('button', { name: `Remove ${WORKER.name} from student workers` })).toHaveText('Remove');
	await expect(sw.getByRole('columnheader', { name: 'To fill in' })).toBeVisible();
	await sw.getByRole('link', { name: /^\d details? to fill in$/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: `${WORKER.name}: student worker details` })).toBeVisible();
	await expect(page.getByText('Still to fill in')).toBeVisible();
	await expect(page.locator('main')).not.toContainText(/missing/i);
	await expect(page.getByText('(optional)')).toHaveCount(0);
	expect(await page.getByLabel('Worker type').locator('option').allTextContents()).toEqual(['Choose…', 'Work-study', 'Department-paid']);

	await w.goto('/admin/p/student-workers');
	await w.getByLabel('Worker type').selectOption('Work-study');
	await w.getByLabel('Student ID number').fill('S1234567');
	await w.getByLabel('Assignment or position').fill('Counter assistant');
	await w.getByLabel('Assignment number').fill('AS-100');
	await w.getByLabel('Start date').fill('2026-09-01');
	await w.getByLabel('End date').fill('2027-06-01');
	await w.getByRole('button', { name: 'Save the details' }).click();
	await expect(w.getByText('Your details are saved.')).toBeVisible();
	// The most hours a week is the administrator's (set on the schedule in the test before; shown here).
	await expect(w.getByText('All filled in')).toBeVisible();
	await axe(w, 'student worker details');

	// A shift two days ago, added by the administrator in Time tracking: 10:07 to 13:08 rounds to 10:00 to 1:15.
	const d = daysAgo(2);
	await page.goto('/admin/p/time-tracking/hours');
	await openFold(page, 'Add a shift');
	const f = page.locator('form#add-shift');
	await f.getByLabel('Who').selectOption({ label: WORKER.name });
	await f.getByLabel('Clocked in').fill(`${d}T10:07`);
	await f.getByLabel('Clocked out').fill(`${d}T13:08`);
	await f.getByLabel('Why it’s added').fill('Forgot to clock in');
	await f.getByRole('button', { name: 'Add the shift' }).click();
	await expect(page).toHaveURL(/\/p\/time-tracking\/hours/);

	await page.goto(`/admin/p/student-workers/hours?week=${d}`);
	const hours = page.getByRole('table', { name: /^Hours, week of/ });
	await expect(hours.getByRole('row', { name: new RegExp(WORKER.name) }).getByRole('cell', { name: '3.25' })).toBeVisible();
	const pdfHref = await hours.getByRole('link', { name: 'Time card (PDF)' }).getAttribute('href');
	const pdf = await page.request.get(pdfHref!);
	expect(pdf.status()).toBe(200);
	expect(pdf.headers()['content-type']).toMatch(/application\/pdf/);
	expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
	const csvHref = await hours.getByRole('link', { name: 'CSV' }).getAttribute('href');
	const card = await (await page.request.get(csvHref!)).text();
	expect(card).toMatch(/10 AM,1:15 PM,3\.25/);
	expect(card).toMatch(/Total,,,3\.25/);
	expect(card).not.toContain('S1234567'); // the ID only in the administrators' list, and only its end
	const list = await (await page.request.get('/admin/p/student-workers/files/workers')).text();
	expect(list).toContain('•••• 4567');
	expect(list).not.toContain('S1234567');
	expect((await w.request.get('/admin/p/student-workers/files/workers')).status()).toBe(403);
	// The worker gets their own card, never someone else's.
	const own = await w.request.get(pdfHref!);
	expect(own.headers()['content-type']).toMatch(/application\/pdf/);
	const other = await w.request.get(pdfHref!.replace(/who=\d+/, 'who=1'));
	expect(other.headers()['content-type']).not.toMatch(/pdf/);
	await w.context().close();
});

test('the new pages pass axe, light and dark, at 320 px', async ({ browser }) => {
	for (const scheme of ['light', 'dark'] as const) {
		const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 320, height: 800 } });
		const page = await ctx.newPage();
		await ready(page);
		for (const path of ['/admin/p/staffing', '/admin/p/staffing/availability', '/admin/p/staffing/schedule?suggest=1', '/admin/p/staffing/busy', '/admin/p/student-workers', `/admin/p/student-workers?who=2`, '/admin/p/student-workers/hours']) {
			await page.goto(path);
			await axe(page, `${scheme} ${path}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} scrolls sideways at 320 px`).toBeLessThanOrEqual(320);
		}
		await ctx.close();
	}
});
