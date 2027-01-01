// Insurance in a browser: with the setting on, Ada has no certificate, so the scan is refused with the reason and a
// link; after a certificate (with its PDF) is added, the same scan goes out, and the file opens.
import { expect, test } from '@playwright/test';
import { axe, install, signIn, unfolded, uninstall } from './helpers';

test('no certificate refuses checkout; adding one lets the gear go out', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nIN Dolly,Grip,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/items?q=IN%20Dolly');
	const code = (await page.locator('tbody a.code').first().innerText()).trim();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('IN Dolly', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const booking = page.url().replace(/\?.*$/, '');

	await install(page, 'Insurance certificates');
	await page.goto('/admin/settings/plugins/insurance');
	const set = page.getByRole('form', { name: 'Insurance certificates settings' });
	await set.getByLabel('Refuse checkout without a valid certificate').check();
	await set.getByRole('button', { name: 'Save Insurance certificates settings' }).click();
	await expect(page.locator('#plugin-insurance').getByText(/saved/i).first()).toBeVisible();

	await page.goto(booking);
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText('Ada Park has no certificate of insurance on file, so nothing can go out.')).toBeVisible();
	await page.getByRole('link', { name: 'Insurance' }).last().click();
	await expect(page).toHaveURL(/\/borrowers\/\d+/);
	await axe(page, 'insurance');

	const add = await unfolded(page, 'Add a certificate');
	await add.getByLabel('Insurer').fill('Acme Mutual');
	await add.getByLabel('Policy number').fill('PL-4411');
	await add.getByLabel('Coverage (equipment)').fill('250,000.00');
	await add.getByLabel('Expires on').fill('2099-06-30');
	await add.getByLabel('The certificate (PDF, JPEG or PNG)').setInputFiles({ name: 'coi.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%fake certificate\n') });
	await add.getByRole('button', { name: 'Add the certificate' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Added. It counts until' })).toBeVisible();
	const file = await page.getByRole('link', { name: 'Open coi.pdf' }).getAttribute('href');
	const got = await page.request.get(file!);
	expect(got.headers()['content-type']).toBe('application/pdf');
	expect((await got.body()).toString()).toContain('fake certificate');

	await page.goto(booking);
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.locator('.page-head')).toContainText('Out');
	await uninstall(page, 'Insurance certificates');
});
