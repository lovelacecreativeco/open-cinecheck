// Incidents and repairs in a browser: a camera goes out and comes back damaged; from the booking, one press opens an
// incident and the camera is out of service, so another booking for it is refused in words. A repair ticket with a
// cost is charged on the borrower's invoice (Pricing), the ticket is closed, and the camera can be booked again. Every
// new page passes axe in light and dark at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

const CAM = 'Incident test camera';

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

async function openFold(page: Page, title: RegExp) {
	const d = page.locator('details', { has: page.locator('summary', { hasText: title }) }).first();
	if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator('summary').first().click();
}

async function newBorrowerBooking(page: Page, name: string) {
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill(name);
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await expect(page).toHaveURL(/\/bookings\/new\?borrower=\d+/);
}

test('damage at return → incident → can’t be booked → repair ticket charged → closed → bookable again', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Incidents and repairs');
	await install(page, 'Pricing and invoices');

	// A camera with one item.
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(CAM);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const modelId = /\/models\/(\d+)/.exec(page.url())![1];
	const code = (await page.locator('tbody tr .code').first().innerText()).trim();
	expect(code).toMatch(/\w/);

	// It goes out with Incident Tester One and comes back.
	await newBorrowerBooking(page, 'Incident Tester One');
	await page.getByLabel(CAM, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/[?#].*$/, '');
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText(/Everything booked is out|is out/).first()).toBeVisible();
	await page.goto('/admin/checkin');
	await page.getByLabel('Scan an item coming back').fill(code);
	await page.getByLabel('Scan an item coming back').press('Enter');
	await expect(page.getByText(`${CAM} (${code}) is back`).first()).toBeVisible();

	// From the booking: report damage on what came back, one press.
	await page.goto(booking);
	await page.getByRole('link', { name: 'Report damage on returned gear' }).click();
	await expect(page).toHaveURL(/\/p\/incidents\/returned\?booking=\d+/);
	await expect(page.getByRole('cell', { name: `${CAM} (${code})`, exact: true })).toBeVisible();
	await axeBoth(page, 'returned gear');
	await page.getByRole('button', { name: 'Damaged: open an incident' }).click();
	await expect(page).toHaveURL(/\/p\/incidents\/incident\?id=\d+&opened=1/);
	await expect(page.getByText(/Incident #\d+ opened\./)).toBeVisible();
	await expect(page.getByText('Out of service', { exact: true })).toBeVisible();
	const incident = page.url().replace(/&opened=1$/, '');

	// The camera can't be booked: it isn't offered, and a booking that asks for it anyway is refused in words.
	await newBorrowerBooking(page, 'Incident Tester Two');
	await expect(page.locator('tr', { hasText: CAM })).toHaveCount(0);
	await page.locator('form:has(button:text("Book it"))').evaluate((form, id) => {
		const i = document.createElement('input');
		i.type = 'hidden';
		i.name = `m_${id}`;
		i.value = '1';
		form.appendChild(i);
	}, modelId);
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/new/);
	await expect(page.getByRole('alert')).toContainText('None free for these dates.');
	const second = page.url();

	// A follow-up note, then a repair ticket with a cost.
	await page.goto(incident);
	await page.getByLabel('Note', { exact: true }).fill('Screen cracked across the corner.');
	await page.getByRole('button', { name: 'Add the note' }).click();
	await expect(page.getByText('Note added.')).toBeVisible();
	await page.getByLabel('Who repairs it').selectOption('supplier');
	await page.getByLabel('Name (the supplier, or who in house)').fill('Example Repair Co.');
	await page.getByLabel('Estimated cost').fill('120');
	await page.getByRole('button', { name: 'Open the repair ticket' }).click();
	await expect(page.getByText(/Repair ticket #\d+ opened/)).toBeVisible();
	await expect(page.getByText('Waiting on repair').first()).toBeVisible();
	await axeBoth(page, 'incident with a ticket');

	// Charged on the borrower's invoice.
	await openFold(page, /Ticket #\d+: costs, charge, order/);
	await expect(page.getByLabel(/^Amount/)).toHaveValue('120.00');
	await page.getByRole('button', { name: 'Add it to their invoice' }).click();
	await expect(page.getByText(/Added \$120\.00 to the invoice for (booking|checkout) #\d+/)).toBeVisible();
	await page.getByRole('link', { name: 'Open the invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await expect(page.getByText(/Repair of Incident test camera/).first()).toBeVisible();
	await expect(page.getByText('$120.00').first()).toBeVisible();

	// No purchasing plugin: ordering says so in words.
	await page.goto(incident);
	await openFold(page, /Ticket #\d+: costs, charge, order/);
	await page.getByRole('button', { name: 'Make a purchase order' }).click();
	await expect(page.getByText(/No purchasing plugin is installed/)).toBeVisible();

	// The ticket is done: the incident is resolved and the camera is back in service.
	await page.getByRole('button', { name: 'Done: back in service' }).click();
	await expect(page.getByText(/is done\. Incident #\d+ is resolved\. It is back in service/)).toBeVisible();
	await expect(page.getByText('In service', { exact: true })).toBeVisible();

	// Bookable again.
	await page.goto(second);
	await expect(page.locator('tr', { hasText: CAM })).not.toContainText('None free');
	await page.getByLabel(CAM, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);

	// The list and the board.
	await page.goto('/admin/p/incidents?show=resolved');
	await expect(page.getByRole('cell', { name: `${CAM} (${code})`, exact: true })).toBeVisible();
	await axeBoth(page, 'incidents list');
	await page.goto('/admin/p/incidents/board');
	await expect(page.getByRole('table', { name: /Resolved \(\d+\)/ })).toBeVisible();
	await axeBoth(page, 'incidents board');
	await page.goto('/admin/p/incidents?report=1');
	await expect(page.getByLabel('What is wrong')).toBeVisible();
	await page.goto('/admin/p/incidents?show=open');
	await expect(page.getByRole('heading', { name: 'Incidents', exact: true })).toBeVisible();
	await page.goto('/admin/p/incidents?report=1');
	await axeBoth(page, 'report form');

	await uninstall(page, 'Incidents and repairs');
	await uninstall(page, 'Pricing and invoices');
});
