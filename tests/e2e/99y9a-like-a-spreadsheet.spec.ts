// Lists that read like a spreadsheet work like one, the program's own and the tables plugins bring: sorted by each column,
// people by first or last name, narrowed by a filter, with the columns a person chose. And what a plugin knows about gear is
// on the gear: on its page, changed for many at once, a column of its list, gone while the plugin is off, back when it is on.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ownGear, ready, unfolded, uninstall } from './helpers';

const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

/** A browser without JavaScript, signed in as this one is. */
async function plain(page: Page) {
	const c = await page.context().browser()!.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	return c.newPage();
}
// Every last name starts alike, so a search finds these and nobody an earlier file added.
const PEOPLE = ['Abel Qzorn', 'Mona Qabbott', 'Zed Qmarsh'];

test('the list of people: by first name, by last name, turned round, and with other columns', async ({ page }) => {
	await ready(page);
	for (const who of PEOPLE) await borrowerNamed(page, who);
	const names = async () => (await page.locator('main tbody tr td a').allInnerTexts()).map((t) => t.trim()).filter((t) => PEOPLE.includes(t));
	await page.goto('/admin/borrowers?q=Q');
	const head = page.getByRole('columnheader', { name: /by (first|last) name/ });
	await head.getByRole('link').first().click();
	await expect(page.locator('th[aria-sort=ascending]')).toHaveCount(1);
	await expect.poll(names).toEqual(['Abel Qzorn', 'Mona Qabbott', 'Zed Qmarsh']);
	await head.getByRole('link', { name: 'by last name' }).click();
	await expect(head.getByRole('link', { name: 'by first name' })).toBeVisible();
	await expect.poll(names).toEqual(['Mona Qabbott', 'Zed Qmarsh', 'Abel Qzorn']);
	await head.getByRole('link').first().click();
	await expect(page.locator('th[aria-sort=descending]')).toHaveCount(1);
	await expect.poll(names).toEqual(['Abel Qzorn', 'Zed Qmarsh', 'Mona Qabbott']);

	// Every column that is words or a number can be pressed.
	const heads = page.locator('main thead th:not(:has(input))');
	expect(await heads.locator('a[title="Sort by this"]').count()).toBeGreaterThanOrEqual((await heads.count()) - 1);

	// One column taken off; it stays off on the next visit, and comes back as usual.
	await page.locator('.columns summary').click();
	await page.locator('.columns').getByLabel('Email', { exact: true }).uncheck();
	await page.locator('.columns').getByRole('button', { name: 'Show these' }).click();
	await expect(page.getByRole('columnheader', { name: /^Email/ })).toHaveCount(0);
	await page.goto('/admin/borrowers');
	await expect(page.getByRole('columnheader', { name: /^Email/ })).toHaveCount(0);
	await axe(page, 'people, with a column taken off');
	await page.locator('.columns summary').click();
	await page.locator('.columns').getByRole('button', { name: 'As usual' }).click();
	await expect(page.getByRole('columnheader', { name: /^Email/ })).toBeVisible();
});

test('a plugin’s table: sorted, by last name, narrowed and with fewer columns, with and without JavaScript', async ({ page }) => {
	await ready(page);
	await install(page, 'CRM');
	await page.goto('/admin/p/crm/import');
	const form = page.locator('form#import-contacts');
	const roles = ['Producer', 'Gaffer', 'Gaffer', 'Producer', 'Gaffer', 'Producer', 'Gaffer', 'Producer'];
	const list = ['Ana Zeller', 'Bo Young', 'Cal Xu', 'Dee Ward', 'Eli Vance', 'Fay Usher', 'Gus Tate', 'Hal Stone'];
	await form.getByLabel('The file’s text').fill(['name,role,phone', ...list.map((n, i) => `${n},${roles[i]},555-010${i}`)].join('\n'));
	await form.getByLabel('Import it now').check();
	await form.getByRole('button', { name: 'Import contacts' }).click();
	await expect(page.getByText(/8 (added|new|people|contacts)|added 8/i).first()).toBeVisible();

	for (const p of [page, await plain(page)]) {
		await p.goto('/admin/p/crm');
		const table = p.getByRole('table', { name: 'Contacts', exact: true });
		const names = async () => (await table.locator('tbody tr td:first-child').allInnerTexts()).map((t) => t.trim().split('\n')[0]).filter((t) => list.includes(t));
		await table.getByRole('link', { name: 'by last name' }).first().click();
		await expect(table.getByRole('link', { name: 'by first name' }).first()).toBeVisible();
		expect(await names()).toEqual([...list].reverse());
		await table.getByRole('link', { name: /^Role/ }).click();
		await expect(table.locator('th[aria-sort=ascending]')).toContainText('Role');
		expect((await names()).slice(0, 4).sort()).toEqual(list.filter((_, i) => roles[i] === 'Gaffer'));

		// Narrowed by what is in a column, said over the table, and taken off again.
		const tools = p.getByRole('group', { name: /^Contacts: / });
		await tools.locator('summary', { hasText: 'Filter' }).click();
		await tools.getByRole('combobox', { name: 'Role', exact: true }).selectOption({ label: 'Gaffer' });
		await tools.locator('.narrow').getByRole('button', { name: 'Show these' }).click();
		await expect(table.locator('tbody tr')).toHaveCount(await table.locator('tbody tr', { hasText: 'Gaffer' }).count());
		expect((await names()).length).toBe(4);
		await p.getByRole('link', { name: /Take off: Role/ }).click();
		await expect.poll(async () => (await names()).length).toBe(8);

		await tools.locator('summary', { hasText: 'Columns' }).click();
		await tools.getByRole('checkbox', { name: 'Phone', exact: true }).uncheck();
		await tools.locator('.columns').getByRole('button', { name: 'Show these' }).click();
		await expect(table.getByRole('columnheader', { name: /^Phone/ })).toHaveCount(0);
		await expect(table.locator('tbody')).not.toContainText('555-0100');
		if (p === page) await axe(p, 'a plugin’s table, narrowed');
		await tools.locator('summary', { hasText: 'Columns' }).click();
		await tools.locator('.columns').getByRole('button', { name: 'As usual' }).click();
		await expect(table.getByRole('columnheader', { name: /^Phone/ })).toBeVisible();
	}
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto('/admin/p/crm');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	await page.setViewportSize({ width: 1280, height: 720 });
});

test('what a plugin knows about gear is on the gear, and is kept while the plugin is off', async ({ page }) => {
	await ready(page);
	await install(page, 'Job profit');
	await install(page, 'Maintenance flags');
	for (const m of ['Sheet lens', 'Sheet matte box']) await ownGear(page, m, 1);

	// Two at once, from the list; then it is a column there, and on the page of each.
	await page.goto('/admin/models?q=Sheet');
	for (const m of ['Sheet lens', 'Sheet matte box']) await page.locator('main tbody tr', { hasText: m }).getByRole('checkbox').check();
	await page.getByRole('button', { name: 'Change them' }).click();
	await page.locator('#bulk').getByLabel('What a day costs us', { exact: true }).fill('7.25');
	// A save leaves them where they were: the page isn't loaded again, and the list keeps what they looked for.
	await page.evaluate(() => { (window as unknown as { here: boolean }).here = true; });
	await page.getByRole('button', { name: 'Change 2 ticked' }).click();
	const row = page.locator('main tbody tr', { hasText: 'Sheet matte box' });
	await expect(row).toContainText('7.25');
	await expect(page).toHaveURL(/\/admin\/models\?q=Sheet$/);
	expect(await page.evaluate(() => (window as unknown as { here?: boolean }).here)).toBe(true);
	await page.goto('/admin/models?q=Sheet&sort=profit.day_cost');
	await expect(page.locator('main tbody tr')).toHaveCount(2);
	await row.getByRole('link', { name: 'Sheet matte box', exact: true }).click();
	await page.waitForURL(/\/models\/\d+/);
	const model = page.url(), box = page.locator('form[action="?/save"]').getByLabel('What a day costs us');
	await expect(box).toHaveValue('7.25');

	await uninstall(page, 'Job profit');
	await page.goto(model);
	await expect(box).toHaveCount(0);
	await page.goto('/admin/models?q=Sheet');
	await expect(page.locator('main')).not.toContainText('7.25');
	await install(page, 'Job profit');
	await page.goto(model);
	await expect(box).toHaveValue('7.25');

	// A part with forms of its own: a repair is written on the item, answered there, and told there.
	await page.goto('/admin/items?q=Sheet%20lens');
	await page.locator('main tbody a.code').first().click();
	await page.waitForURL(/\/items\/\d+/);
	const fold = await unfolded(page, 'Log a service or repair');
	await expect(fold.getByRole('button', { name: /^(Log|Save|Add)/ }).first()).toBeVisible();
	await axe(page, 'an item with what plugins know about it');
	await uninstall(page, 'Maintenance flags');
	await uninstall(page, 'Job profit');
});
