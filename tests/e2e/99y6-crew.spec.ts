// Crew on jobs: the list, places on a booking, a job dragged onto somebody, one asked for by a link they answer without a
// sign-in, somebody who is taken then, and the same without JavaScript.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ownGear, ready, uninstall } from './helpers';

const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
/** The page as it is, on a phone and in the dark, without anything running off the side. */
async function looks(page: Page, name: string) {
	await shot(page, name);
	await axe(page, name);
	await page.setViewportSize({ width: 320, height: 720 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at 320 px`).toBeLessThanOrEqual(320);
	await axe(page, `${name}, on a phone`);
	await page.setViewportSize({ width: 390, height: 844 });
	await shot(page, `${name}-phone`);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize({ width: 1280, height: 900 });
	await shot(page, `${name}-dark`);
	await axe(page, `${name}, dark`);
	await page.emulateMedia({ colorScheme: 'light' });
}
const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000), p = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

/** A booking of a new kind of gear, from one day to another; its number. */
async function booked(page: Page, from: number, to: number): Promise<number> {
	await page.goto(`/admin/bookings/new?pickup=${day(from)}T09:00&return=${day(to)}T17:00`, { waitUntil: 'networkidle' });
	await page.locator('select[name=borrower]').selectOption({ label: await page.locator('select[name=borrower] option', { hasText: 'Ada Park' }).first().innerText() });
	await page.getByRole('spinbutton', { name: 'Crew light' }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	return Number(/bookings\/(\d+)/.exec(page.url())![1]);
}
async function place(page: Page, booking: number, role: string, from: number, count = 1) {
	await page.goto(`/admin/p/crew/booking?id=${booking}`);
	const form = page.locator('form:has(input[name=role])');
	if (!(await form.isVisible())) await page.locator('summary', { hasText: 'Add a place' }).click();
	await form.getByLabel(/^What they do/).fill(role);
	await form.getByLabel(/^How many/).fill(String(count));
	await form.getByLabel(/^From/).fill(`${day(from)}T09:00`);
	await form.getByLabel(/^Until/).fill(`${day(from)}T17:00`);
	await form.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText(new RegExp(`places? for ${role} (is|are) on the checkout`))).toBeVisible();
}

let one = 0, two = 0;
test('a crew list, places on two bookings, and a job dragged onto somebody', async ({ page }) => {
	await ready(page);
	await install(page, 'Crew on jobs');
	await borrowerNamed(page, 'Ada Park');
	await ownGear(page, 'Crew light', 4);
	await page.goto('/admin/p/crew');
	await expect(page.getByText('Nobody on the crew list yet')).toBeVisible();
	await page.locator('main').getByRole('link', { name: 'Add somebody' }).first().click();
	await looks(page, 'crew-add');
	for (const [name, does] of [['Lee Moss', 'Grip, Driver'], ['Kai Reed', 'Gaffer']]) {
		await page.goto('/admin/p/crew/add');
		const form = page.locator('form:has(input[name=email])');
		await form.getByLabel(/^Name/).fill(name);
		await form.getByLabel(/^What they do/).fill(does);
		await form.getByRole('button', { name: 'Add them' }).click();
		await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	}
	await looks(page, 'crew-person');
	one = await booked(page, 3, 5); two = await booked(page, 3, 5);
	await place(page, one, 'Grip', 3, 2);
	await place(page, two, 'Driver', 3);
	await looks(page, 'crew-booking');

	await page.goto('/admin/p/crew', { waitUntil: 'networkidle' });
	const row = (name: string) => page.locator('tbody tr', { hasText: name });
	await expect(page.locator('.job')).toHaveCount(3);
	await page.locator('.job', { hasText: 'Grip' }).first().dragTo(row('Lee Moss'));
	await expect(page.getByText('Lee Moss is on it.')).toBeVisible();
	await expect(row('Lee Moss').locator('a.chip')).toContainText(`#${one}`);
	await expect(page.locator('.job')).toHaveCount(2);
	// Somebody dragged onto a job, who is taken then: said by name, and nothing changes.
	await row('Lee Moss').locator('th').dragTo(page.locator('.job', { hasText: 'Driver' }));
	await expect(page.getByText(`Lee Moss is on #${one} then, as Grip`)).toBeVisible();
	await expect(page.locator('.job')).toHaveCount(2);
	// By a press: only those who are free are offered.
	await page.getByRole('button', { name: /^Choose somebody for Driver/ }).click();
	await expect(row('Lee Moss')).toContainText('On another job then');
	await expect(row('Lee Moss').getByRole('button', { name: /^Put on/ })).toHaveCount(0);
	await looks(page, 'crew-plan');
	await row('Kai Reed').getByRole('button', { name: 'Put on Kai Reed' }).click();
	await expect(page.getByText('Kai Reed is on it.')).toBeVisible();
	await expect(page.locator('.job')).toHaveCount(1);
});

test('somebody is asked by a link and says yes; the plan, the booking and the asker know', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/p/crew/add');
	const form = page.locator('form:has(input[name=email])');
	await form.getByLabel(/^Name/).fill('Noor Hadid');
	await form.getByLabel(/^What they do/).fill('Grip');
	await form.getByRole('button', { name: 'Add them' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Noor Hadid' })).toBeVisible();
	await page.goto('/admin/p/crew');
	await page.locator('.job a.what').first().click();
	await page.getByRole('button', { name: 'Ask Noor Hadid' }).click();
	await expect(page.getByText(/No email went to Noor/)).toBeVisible();
	const link = await page.getByLabel(/^The link for Noor Hadid/).inputValue(), here = page.url();
	await looks(page, 'crew-place');

	// No sign-in, no JavaScript: opening it says nothing, one press answers.
	const plain = await browser.newContext({ javaScriptEnabled: false }), p = await plain.newPage();
	await p.goto(new URL(link).pathname);
	await expect(p.getByRole('heading', { level: 1 })).toContainText('Can you do this job, Noor?');
	await page.goto(here);
	await expect(page.locator('main')).toContainText('No answer yet');
	await p.getByRole('button', { name: 'Yes, I can do it' }).click();
	await expect(p.getByText('You are on it. Thank you!')).toBeVisible();
	await plain.close();
	const phone = await browser.newContext(), q = await phone.newPage();
	await q.goto(new URL(link).pathname);
	await expect(q.getByText('You are on it').first()).toBeVisible();
	await looks(q, 'crew-ask');
	await phone.close();
	await page.goto(here);
	await expect(page.getByRole('row', { name: /Noor Hadid.*On it/ })).toBeVisible();
	await page.goto(`/admin/p/crew/booking?id=${one}`);
	await expect(page.getByRole('row', { name: /Grip.*Noor Hadid.*On it/ })).toBeVisible();
	await page.goto(`/admin/bookings/${one}`);
	await expect(page.locator('main').getByRole('link', { name: /crew/i }).first()).toBeVisible();
});

test('the plan without JavaScript, what it costs, and the menu goes with the plugin', async ({ page, browser }) => {
	await ready(page);
	await place(page, two, 'Grip', 4);
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() }), p = await plain.newPage();
	await p.goto('/admin/p/crew');
	await expect(p.getByRole('button', { name: /^Choose somebody/ })).toHaveCount(0);
	await p.locator('.job a.what').first().click();
	await p.getByRole('button', { name: 'Put on Lee Moss' }).click();
	await expect(p.getByText('Lee Moss is on it.')).toBeVisible();
	// The question comes first, in a fold.
	await p.locator('summary', { hasText: 'Take off' }).click();
	await p.getByRole('button', { name: 'Take off', exact: true }).click();
	await expect(p.getByRole('button', { name: 'Put on Lee Moss' })).toBeVisible();
	await plain.close();
	await page.goto(`/admin/p/crew/costs?id=${one}`);
	await page.locator('summary', { hasText: 'Change: Grip, Lee Moss' }).click();
	const form = page.locator('details[open] form');
	await form.getByLabel(/^What they get/).fill('350');
	await form.getByLabel(/^What the customer pays/).fill('500');
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('row', { name: /Together.*\$350\.00.*\$500\.00/ })).toBeVisible();
	await looks(page, 'crew-costs');
	await page.goto('/admin/p/crew/mine');
	await looks(page, 'crew-mine');
	await page.goto('/admin/p/crew/people');
	await looks(page, 'crew-people');
	await uninstall(page, 'Crew on jobs');
	await expect(page.getByRole('navigation', { name: 'Main' }).getByText('Crew', { exact: true })).toHaveCount(0);
});
