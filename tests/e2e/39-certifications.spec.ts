// Training and certifications in a browser: Ada has a booking for a drone; an administrator adds "Drone pilot" and
// says the drone needs it. The booking's page says what is missing, the scan is refused in words with a Grant link,
// the grant is made on Ada's certifications page, and the same scan goes out. Revoked, it stays on record. Every new
// page passes axe in light and dark at 320 px. Uninstalled at the end, so later files book on a plain program.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

const NAME = 'Training and certifications';

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('gear that needs a certification goes out only once it is granted', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nCE Drone,Drones,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await page.goto('/admin/items?q=CE%20Drone');
	const code = (await page.locator('tbody a.code').first().innerText()).trim();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('CE Drone', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const booking = page.url().replace(/\?.*$/, '');

	await install(page, NAME);
	await page.goto('/admin/p/certifications');
	await expect(page.getByRole('heading', { level: 1, name: 'Training and certifications' })).toBeVisible();
	const add = page.locator('#add');
	await add.getByLabel('Name').fill('Drone pilot');
	await add.getByLabel('Valid for (months)').fill('12');
	await add.getByRole('button', { name: 'Add the certification' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Added Drone pilot.' })).toBeVisible();
	await axeBoth(page, 'certifications');

	await page.getByRole('link', { name: 'Drone pilot', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Drone pilot' })).toBeVisible();
	await page.locator('#need select[name="gear"]').selectOption({ label: 'CE Drone' });
	await page.locator('#need').getByRole('button', { name: 'Add' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'CE Drone now needs it.' })).toBeVisible();
	await axeBoth(page, 'a certification');

	// The booking says what is missing; the scan is refused in words, with a link to grant it.
	await page.goto(booking);
	await expect(page.getByText('Needs Drone pilot')).toBeVisible();
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText('Ada Park doesn’t hold Drone pilot, which CE Drone needs, so it can’t go out.')).toBeVisible();
	await page.getByRole('link', { name: 'Grant Drone pilot' }).last().click();
	await expect(page).toHaveURL(/\/p\/certifications\/borrower\?borrower=\d+&cert=\d+/);
	await expect(page.getByRole('heading', { level: 1, name: 'Ada Park: certifications' })).toBeVisible();
	await axeBoth(page, 'a borrower’s certifications');

	const grant = page.locator('#grant');
	await expect(grant.getByLabel('Certification')).toHaveValue(/\d+/);
	await grant.getByLabel('Note').fill('Passed the flight test');
	await grant.getByRole('button', { name: 'Grant it' }).click();
	await expect(page.getByRole('status').filter({ hasText: /Granted Drone pilot, until / })).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Passed the flight test' })).toBeVisible();

	// The borrower's page says what they hold and until when.
	await page.getByRole('link', { name: 'Ada Park’s page' }).click();
	await expect(page.getByText('Holds Drone pilot')).toBeVisible();

	await page.goto(booking);
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.locator('.page-head')).toContainText('Out');

	// The list shows who holds it.
	await page.goto('/admin/p/certifications');
	await expect(page.getByRole('row', { name: /Drone pilot 12 months 1 person CE Drone/ })).toBeVisible();

	// Revoked: still listed, marked revoked.
	const ada = await adaId(page);
	await page.goto(`/admin/p/certifications/borrower?borrower=${ada}`);
	await page.getByRole('button', { name: 'Revoke Drone pilot' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Revoked. It stays on record, marked revoked.' })).toBeVisible();
	await expect(page.getByText(/^Revoked /)).toBeVisible();

	await uninstall(page, NAME);
	expect((await page.goto('/admin/p/certifications'))?.status()).toBe(404);
});

async function adaId(page: Page): Promise<string> {
	await page.goto('/admin/borrowers?q=Ada%20Park');
	const href = await page.getByRole('link', { name: 'Ada Park', exact: true }).first().getAttribute('href');
	return href!.replace(/^\/admin\/borrowers\//, '');
}
