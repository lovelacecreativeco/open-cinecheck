// Somebody's own email inside the program and the deals that come of it: connected to a pretend mail server, read, answered,
// shared with the team and made into a deal; nobody else sees the rest. Then the board, dragged, and without JavaScript.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall, workerPage } from './helpers';
import { mail, PretendMail, type Account } from '../pretend-mail';

const srv = new PretendMail();
let box: Account;
const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
/** The page as it is, on a phone and in the dark, without anything running off the side. */
async function looks(page: Page, name: string) {
	await shot(page, name);
	await axe(page, name);
	await page.setViewportSize({ width: 320, height: 720 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at 320 px`).toBeLessThanOrEqual(320);
	await page.setViewportSize({ width: 390, height: 844 });
	await shot(page, `${name}-phone`);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize({ width: 1280, height: 900 });
	await shot(page, `${name}-dark`);
	await axe(page, `${name}, dark`);
	await page.emulateMedia({ colorScheme: 'light' });
}

test.beforeAll(async () => {
	await srv.start();
	box = srv.add('sam@studio.example', 'app password');
	const hour = 3_600_000, put = (h: number, o: Parameters<typeof mail>[0], folder = 'INBOX') => srv.put(box, folder, mail({ at: new Date(Date.now() - h * hour), ...o }), { at: new Date(Date.now() - h * hour) });
	put(30, { from: 'Rosa Lind <rosa@northlight.example>', to: 'sam@studio.example', subject: 'Two weeks in the spring', text: 'Hi Sam,\n\nAre two cameras free from March 8 to March 21? We would pick them up the evening before.\n\nRosa', id: 'spring@northlight.example', file: { name: 'shot list.pdf', type: 'application/pdf', body: '%PDF-1.4 a list' } });
	put(8, { from: 'Weekly gear news <news@list.example>', to: 'sam@studio.example', subject: 'Seven lenses to look at', text: 'This week: seven lenses.', id: 'news@list.example', more: 'List-Unsubscribe: <mailto:out@list.example>' });
	put(3, { from: 'Kim Ito <kim@ito.example>', to: 'sam@studio.example', subject: 'Something private', text: 'Only for you.', id: 'private@ito.example' });
});
test.afterAll(() => srv.stop());
// A page that goes wrong in the browser still looks right, until somebody presses a button.
const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

test('a person connects their own mailbox, reads and answers, and shares one conversation; nobody else sees the rest', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'CRM');
	await install(page, 'Mailboxes');
	await page.goto('/admin/settings/plugins/mailbox');
	await page.locator('#ps-mailbox-own_servers').fill(`127.0.0.1:${srv.imapPort} plain\n127.0.0.1:${srv.smtpPort} plain`);
	await page.getByRole('button', { name: 'Save Mailboxes settings' }).click();
	await expect(page.getByText('Mailboxes: settings saved.')).toBeVisible();

	await page.goto('/admin/p/mailbox');
	await expect(page.getByRole('heading', { name: 'Connect your email' })).toBeVisible();
	await looks(page, 'mail-connect');
	const connect = async (password: string) => {
		await page.getByLabel('Your email address').fill('sam@studio.example');
		await page.getByLabel('Password', { exact: true }).fill(password);
		const servers = page.locator('details', { hasText: 'Mail servers and user name' }).last();
		if (!(await servers.evaluate((d) => (d as HTMLDetailsElement).open))) await servers.locator('summary').click();
		await page.getByLabel(/^Incoming mail/).fill(`127.0.0.1:${srv.imapPort}`);
		await page.getByLabel(/^Outgoing mail/).fill(`127.0.0.1:${srv.smtpPort}`);
		await page.getByRole('button', { name: 'Connect', exact: true }).click();
	};
	await connect('not it');
	await expect(page.getByText(/refused that password/).first()).toBeVisible();
	await connect('app password');
	const list = page.locator('.mails');
	await expect(async () => { await page.goto('/admin/p/mailbox'); await expect(list.getByRole('link')).toHaveCount(3, { timeout: 1500 }); }).toPass({ timeout: 30_000 });
	await looks(page, 'mail-list');

	// Reading it, and answering.
	await list.getByRole('link', { name: /Two weeks in the spring/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Two weeks in the spring' })).toBeVisible();
	await expect(page.getByText('Are two cameras free from March 8')).toBeVisible();
	await looks(page, 'mail-read');
	await page.getByRole('link', { name: 'Reply', exact: true }).first().click();
	await expect(page.getByLabel('To', { exact: true })).toHaveValue(/rosa@northlight\.example/);
	await page.getByRole('textbox', { name: 'Email', exact: true }).fill('Those weeks are free. The price is on its way.\n\nSam');
	await looks(page, 'mail-write');
	await page.getByRole('button', { name: 'Send', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: /sent/i })).toBeVisible();
	expect(srv.sent).toHaveLength(1);
	expect(srv.sent[0].raw).toContain('Those weeks are free');

	// It becomes a deal, and the conversation goes with it.
	await page.goto('/admin/p/mailbox');
	await list.getByRole('link', { name: /Two weeks in the spring/ }).click();
	await page.getByRole('button', { name: 'A deal' }).click();
	await expect(page).toHaveURL(/p\/crm\/deal/);
	await expect(page.getByRole('heading', { level: 1, name: 'Two weeks in the spring' })).toBeVisible();
	await expect(page.getByRole('table', { name: 'Shared conversations' }).getByRole('link', { name: /Two weeks/ })).toBeVisible();
	await looks(page, 'deal');

	const other = await workerPage(browser, page);
	await other.goto('/admin/p/mailbox');
	await expect(other.getByRole('heading', { name: 'Connect your email' })).toBeVisible();
	await expect(other.getByText('Something private')).toHaveCount(0);
	await other.goto('/admin/p/mailbox/shared');
	await expect(other.locator('main')).not.toContainText('Something private');
	await other.getByRole('link', { name: 'Two weeks in the spring' }).click();
	await expect(other.getByText('Are two cameras free from March 8')).toBeVisible();
	await expect(other.getByRole('button', { name: 'Stop sharing' })).toHaveCount(0);
	await other.context().close();

	await page.goto('/admin/p/mailbox/shared');
	await looks(page, 'mail-shared');
	await page.goto('/admin/p/mailbox/labels');
	await looks(page, 'mail-labels');
	await page.goto('/admin/p/mailbox/templates');
	await looks(page, 'mail-templates');
	await page.goto('/admin/p/mailbox/settings');
	await looks(page, 'mail-settings');
});

test('the board: a deal is dragged on, moved with its list, and lost for a reason', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/p/crm/deals');
	await page.locator('main').getByRole('link', { name: 'Add a deal' }).first().click();
	await page.getByLabel('What it is about').fill('Harbor documentary');
	await page.getByLabel(/^What it may bring/).fill('4,800');
	await page.getByRole('button', { name: 'Add the deal' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Harbor documentary' })).toBeVisible();

	// A list first; the board is another way to see the same deals.
	await page.goto('/admin/p/crm/deals');
	await expect(page.getByRole('row', { name: /Harbor documentary/ })).toBeVisible();
	await page.getByRole('navigation', { name: 'How to see them' }).getByRole('link', { name: 'Board' }).click();
	await expect(page).toHaveURL(/view=board/);
	const col = (name: string) => page.getByRole('group', { name, exact: true }), card = (c: string) => col(c).locator('li', { hasText: 'Harbor documentary' });
	const names = await page.locator('.board h2').allTextContents();
	await expect(card(names[0])).toBeVisible();
	await card(names[0]).dragTo(col(names[1]));
	await expect(card(names[1])).toBeVisible();
	await looks(page, 'deals');
	await card(names[1]).locator('summary').click();
	await card(names[1]).getByRole('button', { name: 'Won' }).click();
	await expect(card('Won')).toBeVisible();

	// The same deals as a list, and back.
	await page.getByRole('navigation', { name: 'How to see them' }).getByRole('link', { name: 'List' }).click();
	await expect(page.getByRole('row', { name: /Harbor documentary/ })).toContainText('Won');
	await looks(page, 'deals-list');

	// The same without JavaScript.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() }), p = await plain.newPage();
	await p.goto('/admin/p/crm/deals?view=board');
	const it = p.locator('.board li', { hasText: 'Harbor documentary' });
	await it.locator('summary').click();
	await it.getByRole('button', { name: 'Lost' }).click();
	await expect(p.getByRole('group', { name: 'Lost', exact: true }).locator('li', { hasText: 'Harbor documentary' })).toBeVisible();
	await p.goto('/admin/p/mailbox');
	await p.locator('.mails').getByRole('link', { name: /Something private/ }).click();
	await expect(p.locator('.words', { hasText: 'Only for you.' })).toBeVisible();
	await plain.close();

	await page.goto('/admin/p/crm/stages');
	await looks(page, 'deal-stages');
});

test('disconnecting takes the list away here and leaves the mail where it is', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/p/mailbox/settings');
	await page.getByRole('button', { name: 'Disconnect sam@studio.example' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
	await expect(page.getByRole('heading', { name: 'Connect your email' })).toBeVisible();
	await page.goto('/admin/p/mailbox');
	await expect(page.getByText('Something private')).toHaveCount(0);
	expect(box.folders.get('INBOX')!.mails.length).toBeGreaterThanOrEqual(3);
	await uninstall(page, 'Mailboxes');
	await uninstall(page, 'CRM');
});
