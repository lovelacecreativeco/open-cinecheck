// Projects in a browser, after 01-first-run.spec.ts (the admin and Ada Park): a project with two jobs (prep and shoot),
// a service on the shoot, a delivery with a driver on the run sheet, the job results' totals, then Close and lock:
// a change to the shoot's gear is refused in words until the project is reopened. Every page passes axe, light and
// dark, with no sideways scroll at 320 px. Pricing and Projects are uninstalled again at the end.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, pluginGear, ready, uninstall } from './helpers';

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label} ${scheme}`).toBeLessThanOrEqual(321);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}

const dayAhead = (n: number) => {
	const d = new Date(Date.now() + n * 86_400_000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('a project with two jobs, a delivery, a service, totals, Close and lock, and reopen', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	await install(page, 'Pricing and invoices');
	await install(page, 'Projects and jobs');

	// A price on the gear.
	await page.goto('/admin/models?q=Plugin');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();

	// A service, with a refusal first.
	await page.goto('/admin/p/projects/services');
	await page.getByLabel('Name', { exact: true }).fill('Technician day');
	await page.getByLabel('Priced').selectOption('day');
	await page.getByLabel(/^Price \(/).fill('free');
	await page.getByLabel(/^Your cost \(/).fill('200.00');
	await page.getByRole('button', { name: 'Add the service' }).click();
	await expect(page.getByLabel(/^Price \(/)).toHaveAttribute('aria-invalid', 'true');
	await page.getByLabel(/^Price \(/).fill('350.00');
	await page.getByRole('button', { name: 'Add the service' }).click();
	await expect(page.getByText('Technician day added.')).toBeVisible();
	// Money typed with a decimal comma is read as typed, not 100 times larger.
	const addSvc = page.locator('form', { has: page.getByRole('button', { name: 'Add the service' }) });
	await addSvc.getByLabel('Name', { exact: true }).fill('Weekend crew');
	await addSvc.getByLabel(/^Price \(/).fill('12,50');
	await addSvc.getByLabel(/^Your cost \(/).fill('0,5');
	await addSvc.getByRole('button', { name: 'Add the service' }).click();
	await expect(page.getByText('Weekend crew added.')).toBeVisible();
	const weekend = page.getByRole('table', { name: 'Services' }).getByRole('row', { name: /Weekend crew/ });
	await expect(weekend.getByRole('cell', { name: '$12.50', exact: true })).toBeVisible();
	await expect(weekend.getByRole('cell', { name: '$0.50', exact: true })).toBeVisible();

	// The project.
	await page.goto('/admin/p/projects');
	await page.getByLabel('Project name').fill('Harbor Lights');
	await page.getByLabel('Type').selectOption('Feature film');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Location').fill('Pier 9');
	await page.getByRole('button', { name: 'Make the project' }).click();
	await expect(page).toHaveURL(/\/p\/projects\/project\?id=\d+/);
	const projectUrl = page.url();
	await expect(page.getByRole('heading', { level: 1, name: 'Harbor Lights' })).toBeVisible();

	// Two jobs, each a new booking.
	const make = page.locator('form', { has: page.getByRole('button', { name: 'Make the job' }) });
	const base = dayAhead(40), shootDay = dayAhead(43);
	for (const [name, from, to] of [['Prep', `${base}T09:00`, `${dayAhead(41)}T09:00`], ['Shoot', `${shootDay}T09:00`, `${dayAhead(44)}T09:00`]]) {
		await page.goto(projectUrl);
		await page.getByText('Make a job', { exact: true }).click();
		await make.getByLabel('Job name').fill(name);
		await make.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
		await make.getByLabel('Pick-up').fill(from);
		await make.getByLabel('Return').fill(to);
		await make.locator('select[name="gear"]').selectOption({ label: 'Plugin tripod' });
		await make.getByLabel('How many').fill('1');
		await make.getByRole('button', { name: 'Make the job' }).click();
		await expect(page.getByText(/Job made: (checkout|booking) #\d+\./)).toBeVisible(); // in the program's own word
	}
	await page.goto(projectUrl);
	const jobs = page.getByRole('table', { name: 'Jobs' });
	await expect(jobs.getByRole('link', { name: 'Prep' })).toBeVisible();
	await expect(jobs.getByRole('link', { name: 'Shoot' })).toBeVisible();
	const shoot = (await jobs.getByRole('link', { name: /^#\d+$/ }).nth(1).innerText()).slice(1);

	// A service on the shoot.
	const svc = page.locator('form', { has: page.getByRole('button', { name: 'Add the service' }) });
	await svc.getByLabel('On', { exact: true }).selectOption({ label: `Shoot (#${shoot})` });
	await svc.getByLabel('Service').selectOption({ label: 'Technician day ($350.00 a day)' });
	await svc.getByLabel('How many').fill('2');
	await svc.getByRole('button', { name: 'Add the service' }).click();
	await expect(page.getByText('Service added.')).toBeVisible();

	// A delivery outside the booking's times is refused; inside, with the driver, it is planned.
	const dl = page.locator('form', { has: page.getByRole('button', { name: 'Plan it' }) });
	await dl.getByLabel('Job').selectOption({ label: `Shoot (#${shoot})` });
	await dl.getByLabel('Address').fill('Pier 9, 1 Harbor Rd, Long Beach');
	await dl.getByLabel('Window starts').fill(`${shootDay}T07:00`);
	await dl.getByLabel('Window ends').fill(`${shootDay}T08:30`);
	await dl.getByLabel('Driver').selectOption({ index: 1 });
	await dl.getByLabel('What it costs you').fill('40.00');
	await dl.getByRole('button', { name: 'Plan it' }).click();
	await expect(page.getByText(/inside the booking’s times/).first()).toBeVisible();
	await dl.getByLabel('Window starts').fill(`${shootDay}T10:00`);
	await dl.getByLabel('Window ends').fill(`${shootDay}T12:00`);
	await dl.getByLabel('Driver').selectOption({ index: 1 });
	await dl.getByRole('button', { name: 'Plan it' }).click();
	await expect(page.getByText('Planned. It is on the run sheet for its day.')).toBeVisible();

	// The run sheet for that day.
	await page.goto(`/admin/p/projects/runs?day=${shootDay}`);
	const runs = page.getByRole('table', { name: /^Run sheet/ });
	await expect(runs.getByText('Pier 9, 1 Harbor Rd, Long Beach')).toBeVisible();
	await expect(runs.getByRole('cell', { name: '10 AM to 12 PM', exact: true })).toBeVisible();
	await expect(runs.getByRole('cell', { name: 'Not chosen' })).toHaveCount(0);
	const sheet = await page.request.get((await page.getByRole('link', { name: /^Print/ }).first().getAttribute('href'))!);
	expect([sheet.status(), sheet.headers()['content-type']]).toEqual([200, 'application/pdf']);

	// The booking says it is a job of the project, and links its delivery and services page.
	await page.goto(`/admin/bookings/${shoot}`);
	await expect(page.getByText('Shoot job of “Harbor Lights”')).toBeVisible();
	// The notice's link goes to the same page, so the side column doesn't list it again.
	await page.getByRole('link', { name: 'See delivery and services' }).click();
	await expect(page.getByRole('table', { name: 'Services on this job' }).getByText('Technician day')).toBeVisible();

	// Totals: costs are the service's (2 × $200) and the delivery ($40); income is the gear and the service.
	await page.goto(projectUrl);
	const costs = page.getByRole('table', { name: 'Costs' });
	await expect(costs.getByText('Technician day (2)')).toBeVisible();
	await expect(costs.getByText('$440.00')).toBeVisible();
	await expect(page.getByRole('table', { name: 'Income' }).getByText(/Shoot/)).toBeVisible();

	// Close and lock.
	await page.getByText('Close and lock', { exact: true }).click();
	await page.getByRole('button', { name: 'Close and lock the project' }).click();
	await expect(page.getByText(/Closed and locked\. Its results are frozen/)).toBeVisible();
	await page.goto(projectUrl);
	await expect(page.getByText(/^Closed and locked,/)).toBeVisible();
	await expect(page.getByText(/^Frozen when it was closed/)).toBeVisible();

	// A change to the shoot's gear is refused, in words.
	await page.goto(`/admin/bookings/${shoot}`);
	await page.getByText('Change the number').first().click();
	await page.getByLabel('How many of Plugin tripod').fill('2');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/closed and locked, so its gear can’t change/)).toBeVisible();

	await looks(page, '/admin/p/projects', 'projects list');
	await looks(page, projectUrl, 'project closed');
	await looks(page, `/admin/p/projects/job?booking=${shoot}`, 'project job');
	await looks(page, `/admin/p/projects/runs?day=${shootDay}`, 'run sheet');
	await looks(page, '/admin/p/projects/services', 'services');

	// An administrator reopens it; the change goes through.
	await page.goto(projectUrl);
	await page.getByRole('button', { name: 'Reopen the project' }).click();
	await expect(page.getByRole('status').filter({ hasText: /Reopened: back to/ })).toBeAttached();
	await expect(page.getByText(/^Closed and locked,/)).toHaveCount(0);
	await looks(page, projectUrl, 'project open');
	await page.goto(`/admin/bookings/${shoot}`);
	await page.getByText('Change the number').first().click();
	await page.getByLabel('How many of Plugin tripod').fill('2');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/closed and locked/)).toHaveCount(0);
	await expect(page.getByText('2 × Plugin tripod')).toBeVisible();

	await uninstall(page, 'Projects and jobs');
	await uninstall(page, 'Pricing and invoices');
});
