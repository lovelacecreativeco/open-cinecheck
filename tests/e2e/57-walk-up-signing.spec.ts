// A walk-up at a school counter with both agreements on (opencinecheck.com/docs/developers/notes/walkthroughs, items 1 and 2): a new student, a
// checkout started by scanning, both agreements signed in one hand-over, the waiting gear out in one press, and the
// next label scanned still added (the scan-first mode survives the trip through the signing pages).
import { expect, test, type Page } from '@playwright/test';
import { axe, signIn } from './helpers';

async function switchPlugin(page: Page, name: string, on: boolean) {
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: `${on ? 'Install' : 'Uninstall'} ${name}`, exact: true }).click();
	await expect(page.getByText(`${name} is ${on ? 'installed' : 'uninstalled'}.`)).toBeVisible();
}
async function scan(page: Page, code: string) {
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
}
async function sign(page: Page, button: string) {
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Wren Hale');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await page.getByRole('button', { name: button }).click();
}

test('walk-up: scan first, both agreements in one hand-over, then the next label is still added', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nWU Camera,Cameras,1\nWU Tripod,Grip,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
	const codeOf = async (model: string) => {
		await page.goto(`/admin/items?q=${encodeURIComponent(model)}`);
		return (await page.locator('tbody a.code').first().innerText()).trim();
	};
	const camera = await codeOf('WU Camera');
	const tripod = await codeOf('WU Tripod');
	await switchPlugin(page, 'Checkout agreement', true);
	// An earlier spec turns on the staff sign-off, which settings keep: this walk-up is the borrower's signatures only.
	await page.goto('/admin/settings/plugins/checkout-agreement');
	const card = page.locator('#plugin-checkout-agreement');
	await card.getByLabel('Staff sign off before anything goes out').uncheck();
	await card.getByRole('button', { name: 'Save Checkout agreement settings' }).click();
	await expect(card.getByText('Saved.')).toBeVisible();
	await switchPlugin(page, 'User agreement', true);

	// A student who isn't in the system yet, straight to a checkout started by scanning.
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name', { exact: true }).fill('Wren Hale');
	await page.getByRole('button', { name: /^Add and make a/ }).click();
	await page.getByRole('button', { name: 'Start scanning instead' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1&build=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];
	// Nothing to sign for yet: the user agreement waits for the gear, so it is signed with the checkout agreement.
	await expect(page.getByText('Scan the gear first. Then hand the screen over once')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign the user agreement' })).toHaveCount(0);

	await scan(page, camera);
	await expect(page.locator('[data-result="waiting"]')).toBeVisible();
	await page.locator('[data-result="waiting"]').getByRole('link', { name: /^Sign the (checkout|user) agreement$/ }).click();
	await expect(page).toHaveURL(/\/p\/(checkout|user)-agreement\/sign\?/);

	// One hand-over: whichever page it starts on goes on to the other, then back to the checkout.
	const first = page.url().includes('/admin/p/checkout-agreement/') ? 'Sign for this gear' : 'Sign the agreement';
	await sign(page, first);
	await expect(page.getByText(/^Your (checkout|user) agreement is signed\.$/)).toBeVisible();
	await axe(page, 'second agreement in one hand-over');
	await sign(page, first === 'Sign for this gear' ? 'Sign the agreement' : 'Sign for this gear');
	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${id}\\?signed=`));

	// The waiting camera goes out from the Signed notice, in one press.
	await page.getByRole('button', { name: 'Check it out now' }).click();
	await expect(page.getByText('1 item checked out.')).toBeVisible();

	// The address has no build=1 any more, and the next label is still added (not refused as "not on this checkout"):
	// it waits only because the checkout agreement covers one list of gear, and this is a new one.
	expect(page.url()).not.toContain('build=1');
	await scan(page, tripod);
	await expect(page.locator('[data-result="waiting"]')).toContainText('signed for an earlier list of gear');
	await expect(page.locator('.held-list')).toContainText(tripod);
	await page.goto(`/admin/bookings/${id}`);
	await expect(page.getByText('Each label scanned is added to this')).toBeVisible();

	await switchPlugin(page, 'User agreement', false);
	await switchPlugin(page, 'Checkout agreement', false);
});
