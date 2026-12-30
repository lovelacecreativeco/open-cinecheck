// The 0.5.1 features in a browser: the Scan page (gear on the shelf opens its page, a booking number that isn't there
// says so), the label designer and its test page, the plugins' "Best for" filter, Class rosters (a CSV checked row by
// row, then imported, its class page) and Microsoft Teams alerts (a test card reaches a stand-in for Teams). New
// pages pass axe. Rosters and Teams are uninstalled at the end.
import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { axe, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

const PORT = Number(process.env.E2E_STUB_PORT);
const got: Array<{ path: string; body: string }> = [];
let srv: Server;
test.beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			got.push({ path: req.url ?? '', body: b });
			res.writeHead(202);
			res.end();
		});
	});
	await new Promise<void>((ok) => srv.listen(PORT, '127.0.0.1', () => ok()));
});
test.afterAll(async () => new Promise<void>((ok) => srv.close(() => ok())));

test('Scan: gear on the shelf opens its page; an unknown booking number says so', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/items');
	const code = (await page.locator('a.code').first().innerText()).trim();
	// The items list is under Resources: the left bar's Operations, then Scan in its menu.
	await page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Operations' }).click();
	await page.getByRole('link', { name: 'Scan', exact: true }).first().click();
	await expect(page).toHaveURL(/\/scan$/);
	const box = page.getByLabel('Scan a label');
	await box.fill('#99999');
	await box.press('Enter');
	await expect(page.locator('[data-result="refused"]')).toContainText(/There is no (booking|checkout) #99999\./);
	await box.fill(code);
	await box.press('Enter');
	await expect(page.locator('[data-result]').first()).toBeVisible();
	await axe(page, 'scan');
});

test('the label designer opens from Labels and prints a test page', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/labels');
	await page.getByRole('link', { name: 'Design labels' }).click();
	await expect(page).toHaveURL(/\/labels\/design/);
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Label formats' })).toBeVisible();
	const pdf = await page.request.get('/admin/labels/design/test.pdf');
	expect(pdf.status()).toBe(200);
	expect(pdf.headers()['content-type']).toContain('application/pdf');
});

test('plugins: Best for filters the list', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins?for=rental');
	await expect(page.locator('#plugin-storefront')).toBeVisible();
	await expect(page.locator('#plugin-rosters')).toBeHidden();
	await page.goto('/admin/settings/plugins?for=high-school');
	await expect(page.locator('#plugin-rosters')).toBeVisible();
	await expect(page.locator('#plugin-storefront')).toBeHidden();
});

test('Class rosters: the file is checked row by row, then imported into its classes', async ({ page }) => {
	await ready(page);
	await install(page, 'Class rosters');
	await page.goto('/admin/p/rosters');
	await expect(page.getByRole('heading', { level: 1, name: 'Class rosters' })).toBeVisible();
	await page.getByLabel('Roster file (CSV)').setInputFiles('tests/fixtures/class-roster.csv');
	await page.getByRole('button', { name: 'Check the roster' }).click();
	await expect(page).toHaveURL(/\?check=[a-f0-9]+/);
	await expect(page.getByText('Line 7: “not-an-email” isn’t an email address.')).toBeVisible();
	await expect(page.getByText(/Not read: Advisor/)).toBeVisible();
	await axe(page, 'roster check');
	// Ada Park is here already, with no email. This one is somebody else, so the Ada later files use stays as she is.
	await page.getByLabel(/^Ada Park \(line \d+\)/).selectOption({ label: 'Someone new with the same name' });
	await page.getByRole('button', { name: 'Import 5 rows' }).click();
	await expect(page.getByRole('status').filter({ hasText: /Imported: 2 classes/ })).toBeVisible();
	await page.getByRole('link', { name: 'Video Production 1' }).click();
	await expect(page.getByRole('link', { name: 'Ada Park' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Cy Lee' })).toBeVisible();
	await axe(page, 'roster class');
	await uninstall(page, 'Class rosters');
});

test('Microsoft Teams alerts: a test card reaches the stand-in', async ({ page }) => {
	await ready(page);
	await install(page, 'Microsoft Teams alerts');
	await page.goto('/admin/p/teams');
	await expect(page.getByText('No Teams address yet')).toBeVisible();
	await page.goto('/admin/settings/plugins/teams');
	await page.getByRole('form', { name: 'Microsoft Teams alerts settings' }).getByLabel('Teams webhook address', { exact: true }).fill('https://northside.webhook.office.com/webhookb2/e2e-test');
	await page.getByRole('button', { name: 'Save Microsoft Teams alerts settings' }).click();
	await expect(page.getByText('Microsoft Teams alerts: settings saved.')).toBeVisible();
	await page.goto('/admin/p/teams');
	await page.getByRole('button', { name: 'Send a test message' }).click();
	await expect(page.getByText('Sent. Look for it in the channel.')).toBeVisible();
	expect(got.at(-1)?.path).toBe('/teams/webhookb2/e2e-test');
	expect(JSON.parse(got.at(-1)!.body).attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
	await axe(page, 'teams');
	await uninstall(page, 'Microsoft Teams alerts');
});
