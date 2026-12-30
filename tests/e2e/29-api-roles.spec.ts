// The API plugin and custom roles in a browser. API: an administrator makes a read-only key and a write key; the read
// key reads the catalog and is refused a booking; the write key books, and the booking shows in the app. Roles: a
// "Counter only" role checks gear out but has no Settings. New pages pass axe in light and dark at 320 px.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, axe, borrowerNamed, install, looseCodes, pluginGear, ready, tickRights, uninstall, workerPage, WORKER } from './helpers';

test.describe.configure({ mode: 'serial' });

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

async function makeKey(page: Page, name: string, scopes: string[]): Promise<string> {
	await page.goto('/admin/p/api');
	await page.locator('form#make').getByLabel('Name', { exact: true }).fill(name);
	await tickRights(page, scopes);
	await page.getByRole('button', { name: 'Make the key' }).click();
	await expect(page.getByText('Made. Copy the key')).toBeVisible();
	const key = await page.locator('#reveal-value').inputValue();
	expect(key).toMatch(/^cck_[0-9a-f]{12}_[0-9a-f]{48}$/);
	return key;
}

test('a read-only key reads and is refused a write; a write key books, and the booking shows in the app', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Api Borrower');
	await page.goto('/admin/borrowers?q=Api%20Borrower');
	const borrowerId = Number(/\/borrowers\/(\d+)/.exec((await page.getByRole('link', { name: 'Api Borrower', exact: true }).getAttribute('href'))!)![1]);

	// Off until installed.
	const outside = await browser.newContext();
	expect((await outside.request.get('/api/v1/openapi.json')).status()).toBe(404);
	await install(page, 'API');
	const doc = await outside.request.get('/api/v1/openapi.json');
	expect(doc.status()).toBe(200);
	expect(doc.headers()['access-control-allow-origin']).toBeUndefined();
	expect((await doc.json()).paths['/bookings'].post.operationId).toBe('createBooking');

	await page.goto('/admin/p/api');
	await expect(page.getByRole('heading', { level: 1, name: 'API keys' })).toBeVisible();
	await axeBoth(page, 'API keys');
	const read = await makeKey(page, 'Read only', ['Read the catalog']);
	await axeBoth(page, 'API keys, key shown');
	const write = await makeKey(page, 'Booking site', ['Read the catalog', 'Make, change and cancel bookings', 'Read bookings']);

	const auth = (k: string) => ({ authorization: `Bearer ${k}` });
	expect((await outside.request.get('/api/v1/models')).status()).toBe(401);
	const models = await outside.request.get('/api/v1/models?q=Plugin%20tripod', { headers: auth(read) });
	expect(models.status()).toBe(200);
	const model = (await models.json()).data[0];
	expect(model.name).toBe('Plugin tripod');

	const from = new Date(Date.now() + 3 * 86400_000), to = new Date(from.getTime() + 4 * 3600_000);
	const booking = { borrower_id: borrowerId, pickup_at: from.toISOString(), return_at: to.toISOString(), lines: [{ model_id: model.id, qty: 1 }] };
	const refused = await outside.request.post('/api/v1/bookings', { headers: auth(read), data: booking });
	expect(refused.status()).toBe(403);
	expect((await refused.json()).error.message).toContain('bookings:write');

	const made = await outside.request.post('/api/v1/bookings', { headers: auth(write), data: booking });
	expect(made.status()).toBe(201);
	const b = await made.json();
	expect(b.status).toBe('reserved');
	await page.goto(`/admin/bookings/${b.id}`);
	await expect(page.getByText('Api Borrower').first()).toBeVisible();
	await expect(page.getByText('Plugin tripod').first()).toBeVisible();

	// Cancelled through the API too, so the tripod is free for later files; then the key's last use shows.
	expect((await (await outside.request.post(`/api/v1/bookings/${b.id}/cancel`, { headers: auth(write) })).json()).status).toBe('cancelled');
	await page.goto('/admin/p/api');
	await expect(page.getByRole('row', { name: /Booking site/ })).not.toContainText('Never');
	// Turned off: refused from the next request.
	await page.getByRole('button', { name: 'Turn off Booking site' }).click();
	await page.getByRole('dialog').getByRole('button', { name: /Turn off|Yes|Confirm/ }).click();
	await expect(page.getByText('Turned off.')).toBeVisible();
	expect((await outside.request.get('/api/v1/bookings', { headers: auth(write) })).status()).toBe(401);
	// Uninstalling turns every key off for good: the warning says so, and installing again
	// doesn't bring the read key back.
	expect((await outside.request.get('/api/v1/models', { headers: auth(read) })).status()).toBe(200);
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall API', exact: true }).click();
	await expect(page.getByText(/turned off for good when it is uninstalled/).first()).toBeVisible();
	await expect(page.getByText(/Make new keys after installing it again/).first()).toBeVisible();
	await page.getByRole('button', { name: 'Uninstall anyway' }).first().click();
	await expect(page.getByText('API is uninstalled').first()).toBeVisible();
	expect((await page.request.get('/api/v1/openapi.json')).status()).toBe(404);
	await install(page, 'API');
	expect((await outside.request.get('/api/v1/models', { headers: auth(read) })).status()).toBe(401);
	expect((await outside.request.get('/api/v1/bookings', { headers: auth(write) })).status()).toBe(401);
	await outside.close();
	await uninstall(page, 'API');
	expect((await page.request.get('/api/v1/openapi.json')).status()).toBe(404);
});

test('a "Counter only" role checks gear out but sees no Settings', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Role Borrower');
	await page.goto('/admin/settings/roles');
	await expect(page.getByRole('heading', { level: 1, name: 'Roles' })).toBeVisible();
	await axeBoth(page, 'roles');
	// A role with nothing ticked is refused in words.
	await page.getByLabel('Name', { exact: true }).fill('Counter only');
	await page.getByRole('button', { name: 'Make this role' }).click();
	await expect(page.getByRole('link', { name: /Tick at least one/ }).first()).toBeVisible();
	await axeBoth(page, 'roles, refused');
	await page.getByLabel('Check gear out', { exact: true }).check();
	await page.getByLabel('Check gear in', { exact: true }).check();
	await page.getByRole('button', { name: 'Make this role' }).click();
	await expect(page).toHaveURL(/saved=\d+/);
	await expect(page.getByText('Counter only').first()).toBeVisible();

	const worker = await workerPage(browser, page);
	await page.goto('/admin/settings/people');
	const row = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await row.locator('summary').click();
	await row.getByLabel('Role', { exact: true }).selectOption({ label: 'Counter only' });
	await row.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).toContainText(`${WORKER.email} • Counter only`);

	// The admin books; the counter person scans it out.
	const [code] = await looseCodes(page, 'Plugin tripod', 1);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Role Borrower (Video 1)' });
	await page.getByLabel('Plugin tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created/);
	const booking = page.url().replace(/\?.*$/, '');

	await worker.goto(booking);
	await expect(worker.getByRole('link', { name: 'Settings' })).toHaveCount(0);
	await expect(worker.getByRole('link', { name: 'Borrowers' })).toHaveCount(0);
	const box = worker.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
	await expect(worker.locator('[data-result="ok"] .verdict')).toContainText('is out');
	expect((await worker.goto('/admin/settings'))!.status()).toBe(403);
	expect((await worker.goto('/admin/borrowers'))!.status()).toBe(403);
	expect((await worker.goto('/admin/bookings/new'))!.status()).toBe(403);
	// Check it back in, so the tripod is free for later files.
	await worker.goto('/admin/checkin');
	await worker.getByLabel('Scan an item coming back').fill(code);
	await worker.getByLabel('Scan an item coming back').press('Enter');
	await expect(worker.locator('[data-result="ok"]').first()).toBeVisible();
	await worker.context().close();

	// Back to Staff, and the role removed, so later files see the program as it was.
	await page.goto('/admin/settings/people');
	const again = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await again.locator('summary').click();
	await again.getByLabel('Role', { exact: true }).selectOption({ value: 'staff' });
	await again.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).not.toContainText(`${WORKER.email} • Counter only`);
	await page.goto('/admin/settings/roles');
	const card = page.locator('ul.roles > li').filter({ hasText: 'Counter only' });
	await card.getByLabel('Yes, remove this role').check();
	await card.getByRole('button', { name: 'Remove Counter only' }).click();
	await expect(page.getByRole('button', { name: 'Remove Counter only' })).toHaveCount(0);
});

// Someone who manages staff hands out only what they hold. They can't make anyone (themselves
// included) an administrator, give a role that can do more than they can, change their own role, or touch the
// administrator's password or account; the administrator still can. Checked on the page and with forged posts.
test('a people manager can’t make anyone an administrator or touch the administrator', async ({ page, browser }) => {
	await ready(page);
	const makeRole = async (name: string, perms: string[]) => {
		await page.goto('/admin/settings/roles');
		await page.getByLabel('Name', { exact: true }).fill(name);
		for (const p of perms) await page.locator(`input[name="perm"][value="${p}"]`).check();
		await page.getByRole('button', { name: 'Make this role' }).click();
		await expect(page).toHaveURL(/saved=\d+/);
		return Number(/saved=(\d+)/.exec(page.url())![1]);
	};
	const manager = await makeRole('People manager', ['staff', 'settings.see', 'checkin']);
	const backup = await makeRole('Backup keeper', ['settings.see', 'settings']);

	const worker = await workerPage(browser, page);
	await page.goto('/admin/settings/people');
	const row = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await row.locator('summary').click();
	const workerId = await row.locator('input[name="who"]').first().getAttribute('value');
	await row.getByLabel('Role', { exact: true }).selectOption({ label: 'People manager' });
	await row.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).toContainText(`${WORKER.email} • People manager`);
	const adminRow = page.locator('ul.staff-list > li').filter({ hasText: ADMIN.email });
	const adminId = await adminRow.locator('input[name="who"]').first().getAttribute('value');

	// What the manager is offered: no Role on their own row, nothing on the administrator's, no Administrator to give.
	await worker.goto('/admin/settings/people');
	const own = worker.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await own.locator('summary').click();
	await expect(own.getByLabel('Role', { exact: true })).toHaveCount(0);
	await expect(worker.locator('ul.staff-list > li').filter({ hasText: ADMIN.email }).locator('summary')).toHaveCount(0);
	await worker.locator('summary', { hasText: 'Add someone' }).click();
	const offered = await worker.locator('select[name="srole"] option').allTextContents();
	expect(offered).toEqual(['People manager']);
	await worker.goto('/admin/settings/roles');
	await expect(worker.locator('input[name="perm"][value="settings"]')).toHaveCount(0);
	await expect(worker.locator('input[name="perm"][value="checkin"]')).toHaveCount(1);
	await expect(worker.getByRole('link', { name: 'Change Backup keeper' })).toHaveCount(0);

	// Forged posts are refused in words and change nothing.
	const post = async (path: string, form: Record<string, string>) => {
		const r = await worker.request.post(path, { form, headers: { origin: new URL(worker.url()).origin, 'x-sveltekit-action': 'true' } });
		return r.text();
	};
	expect(await post('/admin/settings/people?/role', { who: workerId!, role: 'admin' })).toContain('your own role');
	expect(await post('/admin/settings/people?/role', { who: adminId!, role: 'staff' })).toContain('Only an administrator can change an administrator');
	expect(await post('/admin/settings/people?/password', { who: adminId!, new_password: 'taken over by someone' })).toContain('Only an administrator can change an administrator');
	expect(await post('/admin/settings/people?/removeStaff', { who: adminId!, sure: 'yes' })).toContain('Only an administrator can change an administrator');
	expect(await post('/admin/settings/people?/staff', { sname: 'New Admin', semail: 'newadmin@example.org', spassword: 'a long password here', srole: 'admin' })).toContain('Only an administrator can make someone an administrator');
	expect(await post('/admin/settings/people?/staff', { sname: 'New Backup', semail: 'newbackup@example.org', spassword: 'a long password here', srole: `r${backup}` })).toContain('can do things you can');
	expect(await post('/admin/settings/roles?/save', { id: String(manager), name: 'People manager', perm: 'settings' })).toContain('what you can do yourself');
	expect((await worker.goto('/admin/settings/backup'))!.status()).toBe(403);
	expect((await worker.goto('/admin/settings/plugins'))!.status()).toBe(200);
	await worker.context().close();

	// The administrator is still one, signs in as before, and can still change roles; then everything is put back.
	await page.goto('/admin/settings/people');
	await expect(page.locator('ul.staff-list > li').filter({ hasText: ADMIN.email })).toContainText('Administrator');
	await expect(page.getByText('newadmin@example.org')).toHaveCount(0);
	const back = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await back.locator('summary').click();
	await back.getByLabel('Role', { exact: true }).selectOption({ value: 'staff' });
	await back.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).not.toContainText(`${WORKER.email} • People manager`);
	for (const name of ['People manager', 'Backup keeper']) {
		await page.goto('/admin/settings/roles');
		const card = page.locator('ul.roles > li').filter({ hasText: name });
		await card.getByLabel('Yes, remove this role').check();
		await card.getByRole('button', { name: `Remove ${name}` }).click();
		await expect(page.getByRole('button', { name: `Remove ${name}` })).toHaveCount(0);
	}
});

// A person who may not check in is refused the check-in page itself, not only its post.
test('a scan-only role can’t open the check-in page', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/roles');
	await page.getByLabel('Name', { exact: true }).fill('Scan out only');
	await page.getByLabel('Check gear out', { exact: true }).check();
	await page.getByRole('button', { name: 'Make this role' }).click();
	await expect(page).toHaveURL(/saved=\d+/);
	const worker = await workerPage(browser, page);
	await page.goto('/admin/settings/people');
	const row = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await row.locator('summary').click();
	await row.getByLabel('Role', { exact: true }).selectOption({ label: 'Scan out only' });
	await row.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).toContainText(`${WORKER.email} • Scan out only`);
	expect((await worker.goto('/admin/checkin'))!.status()).toBe(403);
	expect((await page.goto('/admin/checkin'))!.status()).toBe(200);
	await worker.context().close();
	await page.goto('/admin/settings/people');
	const back = page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	await back.locator('summary').click();
	await back.getByLabel('Role', { exact: true }).selectOption({ value: 'staff' });
	await back.getByRole('button', { name: 'Change role' }).click();
	await expect(page.locator('ul.staff-list > li').filter({ hasText: WORKER.email })).not.toContainText(`${WORKER.email} • Scan out only`);
	await page.goto('/admin/settings/roles');
	const card = page.locator('ul.roles > li').filter({ hasText: 'Scan out only' });
	await card.getByLabel('Yes, remove this role').check();
	await card.getByRole('button', { name: 'Remove Scan out only' }).click();
	await expect(page.getByRole('button', { name: 'Remove Scan out only' })).toHaveCount(0);
});
