// Counted stock and options in a browser (opencinecheck.com/docs/catalog/counted-stock): staff add a counted model with 40 sandbags and a lens with
// two mounts, book 25 sandbags and one PL lens, and a second booking can't take 20 sandbags over the same time (it
// says so in words). At the counter the PL booking refuses an EF lens at the scan, 25 sandbags are counted out and
// 23 come back with 2 missing. Every staff page that changed is checked with axe.
import { test, expect, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

test.describe.configure({ mode: 'serial' });

const BAGS = 'Stock test sandbag';
const LENS = 'Stock test prime lens';

async function newModel(page: Page, name: string, kept: 'serial' | 'bulk', count: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('Keep it as').selectOption(kept);
	await page.getByLabel('How many').fill(count);
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}

async function newBorrower(page: Page, name: string) {
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill(name);
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await expect(page).toHaveURL(/\/bookings\/new\?borrower=\d+/);
}

test('counted sandbags and a lens with two mounts: booked, refused in words, counted out and back', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);

	// A counted model: 40 sandbags, one label for the lot.
	const bags = await newModel(page, BAGS, 'bulk', '40');
	await expect(page.getByRole('heading', { name: 'Counted stock' })).toBeVisible();
	await expect(page.getByLabel(`On hand, ${BAGS}`)).toHaveValue('40');
	await axe(page, 'counted model');

	// A labeled lens with a PL and an EF item.
	const lens = await newModel(page, LENS, 'serial', '0');
	await page.getByLabel('What the options are called').fill('Mount');
	await page.getByRole('button', { name: 'Save the name' }).click();
	await expect(page.getByText('Options are called “Mount”.')).toBeVisible();
	for (const o of ['PL', 'EF']) {
		await page.getByLabel('Add an option').fill(o);
		await page.locator('form[action="?/addOption"]').getByRole('button', { name: 'Add' }).click();
		await expect(page.getByText(`Added the option ${o}.`)).toBeVisible();
	}
	for (const o of ['PL', 'EF']) {
		await page.goto(lens);
		const add = page.locator('form[action="?/add"]');
		await add.getByLabel('Mount').selectOption({ label: o });
		await add.getByLabel('How many').fill('1');
		await add.getByRole('button', { name: 'Add items' }).click();
		await expect(page.locator('td[data-label="Mount"]', { hasText: new RegExp(`^\\s*${o}\\s*$`) }).first()).toBeVisible();
	}
	await page.goto(lens);
	await expect(page.locator('tbody tr')).toHaveCount(2);
	await axe(page, 'model with options');
	// By the mount's own cell: a label is random and may hold these letters too.
	const mount = (o: string) => page.locator('tbody tr').filter({ has: page.locator('td[data-label="Mount"]', { hasText: new RegExp(`^\\s*${o}\\s*$`) }) });
	const efCode = (await mount('EF').locator('.code').innerText()).trim();
	expect(efCode).toMatch(/\w/);

	// The models list says what is counted and what the options are.
	await page.goto('/admin/models?q=Stock%20test');
	await expect(page.locator('tr', { hasText: BAGS })).toContainText('40');
	await expect(page.locator('tr', { hasText: LENS })).toContainText('PL');
	await axe(page, 'models list');

	// Book 25 sandbags and one PL lens.
	await newBorrower(page, 'Stock Tester One');
	await expect(page.getByLabel(`${BAGS} (counted)`)).toBeVisible();
	await axe(page, 'new booking with counted stock and options');
	await page.getByLabel(`${BAGS} (counted)`).fill('25');
	await page.getByLabel(`${LENS} (Mount: PL)`).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const first = page.url().replace(/\?.*$/, '').replace(/#.*$/, '');
	await expect(page.getByText(`${LENS} (Mount: PL)`).first()).toBeVisible();

	// A second booking at the same time can't have 20 more: only 15 are free, and it says so in words.
	await newBorrower(page, 'Stock Tester Two');
	const box = page.getByLabel(`${BAGS} (counted)`);
	await box.evaluate((el) => {
		(el as HTMLInputElement).removeAttribute('max');
		(el as HTMLInputElement).form!.noValidate = true;
	});
	await box.fill('20');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/new/);
	await expect(page.locator('.error-text', { hasText: /15/ }).first()).toBeVisible();

	// At the counter: the EF lens is refused on the PL booking, in words.
	await page.goto(first);
	await axe(page, 'booking with counted stock');
	await page.getByLabel('Scan an item or kit label').fill(efCode);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText(/Mount: EF.*Mount: PL/).first()).toBeVisible();

	// 25 sandbags counted out.
	const out = page.locator('form[action="?/countOut"]');
	await expect(out.getByLabel('Count out')).toHaveValue('25');
	await out.getByRole('button', { name: 'Count out' }).click();
	await expect(page.getByText(/25 out/).first()).toBeVisible();

	// 23 back, 2 missing.
	const back = page.locator('form[action="?/countBack"]').first();
	await back.getByLabel(/^Back/).fill('23');
	await back.getByLabel('Missing').fill('2');
	await back.getByLabel('Note').fill('Two left on location');
	await back.getByRole('button', { name: 'Count back' }).click();
	await expect(page.getByText(/23 back, 2 missing/).first()).toBeVisible();
	await axe(page, 'booking after counting back');

	// On hand is now 38; Who has what shows nothing of the sandbags out.
	await page.goto(bags);
	await expect(page.getByLabel(`On hand, ${BAGS}`)).toHaveValue('38');
	await page.goto('/admin/who');
	await expect(page.locator('main')).not.toContainText(`${BAGS} counted`);
	await axe(page, 'who has what');
});
