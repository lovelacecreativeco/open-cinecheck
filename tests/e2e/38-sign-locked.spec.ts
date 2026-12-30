// The customer signs on a locked screen: staff lock the sign page before handing it over, the customer can't reach the
// menu or the rental, signing leaves them on a thank-you, and only the staff member's password unlocks it.
import { expect, test } from '@playwright/test';
import { ADMIN, axe, install, signIn, uninstall } from './helpers';

const GEAR = 'SL Monitor';

test('the sign page is locked while the customer holds it, and unlocks with the password', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${GEAR},Monitors,1\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await install(page, 'Checkout agreement');

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(GEAR, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];

	await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	// The lock comes first, before the agreement, so staff press it before handing the screen over.
	await page.getByRole('button', { name: 'Lock this screen, then hand it over' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/p/checkout-agreement/sign\\?booking=${id}`));
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await expect(page.getByRole('link', { name: /Checkout #|Booking #/ })).toHaveCount(0);
	// Any other page leads back here while it is locked.
	await page.goto(`/admin/bookings/${id}`);
	await expect(page).toHaveURL(new RegExp(`/admin/p/checkout-agreement/sign\\?booking=${id}`));
	await axe(page, 'locked sign page');

	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	// Still on the locked page, with a thank-you, not sent to the rental.
	// Signing writes the agreement and its print: on a busy machine that can take a while.
	await expect(page).toHaveURL(/\/p\/checkout-agreement\/sign\?.*done=1/, { timeout: 20_000 });
	await expect(page.getByText('Signed. Thank you.')).toBeVisible();
	await expect(page.getByText('Hand the screen back to staff.')).toBeVisible();

	// Staff unlock with their own password.
	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: /Unlock/ }).click();
	await page.goto(`/admin/bookings/${id}`);
	await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
	await uninstall(page, 'Checkout agreement');
});

test('a first checkout with both agreements is one hand-over: the user agreement goes on to the checkout agreement', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name', { exact: true }).fill('Lena Fox');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page).toHaveURL(/\/borrowers\/\d+/);
	// Gear of its own: the monitor above is still booked.
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nSL Tablet,Monitors,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await install(page, 'Checkout agreement');
	await install(page, 'User agreement');
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Lena Fox' });
	await page.getByLabel('SL Tablet', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];

	await page.getByRole('link', { name: 'Sign the user agreement' }).first().click();
	await page.getByRole('button', { name: 'Lock this screen, then hand it over' }).click();
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	const sign = async (button: string) => {
		for (const box of await page.locator('.section-agree input').all()) await box.check();
		await page.getByLabel('Type your full name').fill('Lena Fox');
		await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
		await page.getByRole('button', { name: button }).click();
	};
	await sign('Sign the agreement');
	// Straight on to the gear, on the same locked screen: no password in between.
	await expect(page).toHaveURL(new RegExp(`/admin/p/checkout-agreement/sign\\?booking=${id}`));
	await expect(page.getByText('Your user agreement is signed.')).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await axe(page, 'second agreement on a locked screen');
	await sign('Sign for this gear');
	await expect(page.getByText('Signed. Thank you.')).toBeVisible();
	await expect(page.getByText('Hand the screen back to staff.')).toBeVisible();

	// One unlock, and both are signed.
	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: /Unlock/ }).click();
	await page.goto(`/admin/bookings/${id}`);
	await expect(page.getByText('Checkout agreement signed')).toBeVisible();
	await expect(page.locator('main').getByText('User agreement signed')).toBeVisible();
	// Signed once is signed: the page offers no second signature.
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	await expect(page.getByText('Already signed for this gear.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Sign for this gear' })).toHaveCount(0);
	await uninstall(page, 'User agreement');
	await uninstall(page, 'Checkout agreement');
});
