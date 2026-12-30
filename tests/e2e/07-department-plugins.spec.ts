import { test, expect, type Page } from '@playwright/test';
import { ADMIN, axe, borrowerNamed, install, looseCodes, pluginGear, ready, uninstall, workerPage } from './helpers';

// The department plugins, each installed from Settings → Plugins in one press and used as staff would.
test.describe.configure({ mode: 'serial' });

async function scan(page: Page, code: string) {
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
}

test('the moment: install Room bookings in one press, book a room, a student worker’s request is approved', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Install Room bookings' }).click();
	await expect(page.getByText('Room bookings is installed. “Rooms” is in the menu now, under Spaces.')).toBeVisible();
	// The new link says so in words until the next page.
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms New' })).toBeVisible();
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms' }).click();
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms New' })).toHaveCount(0);
	await expect(page).toHaveURL(/\/p\/rooms$/);
	await page.getByRole('link', { name: 'Add rooms' }).click();
	await page.getByLabel('Name').fill('Studio A');
	await page.getByRole('button', { name: 'Add it' }).click();
	await expect(page.getByText('Added Studio A.')).toBeVisible();
	await page.goto('/admin/p/rooms');
	await page.getByLabel('Who it’s for: a name').fill('Film club');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page.getByText(/Booked: Studio A/)).toBeVisible();
	await axe(page, 'rooms');

	// A student worker asks for the same time: refused. Another time waits for an administrator.
	const w = await workerPage(browser, page);
	await w.goto('/admin/p/rooms');
	await w.getByLabel('Who it’s for: a student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await w.getByRole('button', { name: 'Send the request' }).click();
	await expect(w.getByText(/Studio A is already booked from/).first()).toBeVisible();
	const later = await w.getByLabel('From').inputValue();
	await w.getByLabel('From').fill(later.replace(/T\d\d/, 'T15'));
	await w.getByLabel('Until').fill(later.replace(/T\d\d/, 'T16'));
	await w.getByRole('button', { name: 'Send the request' }).click();
	await expect(w.getByText(/Requested: Studio A/)).toBeVisible();
	await expect(w.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
	// Posting the admin's action by hand is refused.
	await w.evaluate(async () => {
		const f = new FormData();
		f.set('_action', 'approve');
		f.set('_form', 'row');
		f.set('id', '2');
		(window as unknown as { __r: number }).__r = (await fetch('/admin/p/rooms?/act', { method: 'POST', body: f, headers: { 'x-sveltekit-action': 'true' } })).status;
	});
	expect(await w.evaluate(() => (window as unknown as { __r: number }).__r)).toBe(200); // SvelteKit answers 200 with a failure inside
	await w.reload();
	await expect(w.getByRole('table', { name: 'Waiting for approval' }).getByRole('cell', { name: 'Ada Park' })).toBeVisible();
	// The administrator sees it waiting: on Today, on the left bar at Resources, and beside the Rooms link there.
	await page.goto('/admin');
	await expect(page.getByRole('region', { name: 'Waiting for you' }).getByRole('link', { name: '1 room request to decide' })).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Resources 1 waiting' })).toBeVisible();
	await page.goto('/admin/p/rooms');
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms 1 waiting' })).toBeVisible();
	await page.getByRole('button', { name: 'Approve: Studio A' }).click();
	await expect(page.getByText(/Approved: Studio A/)).toBeVisible();

	// Uninstall keeps the data; installing again brings it back.
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Room bookings' }).click();
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms' })).toHaveCount(0);
	expect((await page.request.get('/admin/p/rooms')).status()).toBe(404);
	await page.getByRole('button', { name: 'Install Room bookings' }).click();
	// Wait for the install to finish before opening its page: on a busy machine the page is not there yet.
	await expect(page.getByText(/Room bookings is installed\./)).toBeVisible();
	await page.goto('/admin/p/rooms');
	await expect(page.getByRole('table', { name: 'Booked' }).getByRole('cell', { name: 'Film club' })).toBeVisible();
	await w.context().close();
});

test('production numbers: sent by a student worker, approved by an administrator, required before checkout', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Productions');
	await page.goto('/admin/settings/plugins/productions');
	await page.getByLabel('Require an approved production before anything goes out').check();
	await page.getByRole('button', { name: 'Save Productions settings' }).click();
	await expect(page.getByText('Productions: settings saved.')).toBeVisible();

	const w = await workerPage(browser, page);
	await w.goto('/admin/p/productions');
	await w.getByLabel('Title').fill('Night Bus');
	await w.getByLabel('Student in charge', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await w.getByRole('button', { name: 'Send for approval' }).click();
	await expect(w.getByText('Sent for approval.')).toBeVisible();
	await expect(w.getByRole('button', { name: /Approve and give it a number/ })).toHaveCount(0);
	const viewUrl = w.url().replace(/&sent=1$/, '');
	await axe(w, 'production');
	await w.context().close();

	// A checkout without one waits, with a link to link one.
	const [tripod] = await looseCodes(page, 'Plugin tripod', 1);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Plugin tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created/);
	const booking = page.url().replace(/\?.*$/, '');
	await scan(page, tripod);
	await expect(page.getByText(/needs an approved production linked/).first()).toBeVisible();

	await page.goto(viewUrl);
	await page.getByRole('button', { name: 'Approve and give it a number' }).click();
	await expect(page.getByText(/Approved\. Its number is P-\d\d-\d{4}\./)).toBeVisible();
	// The list shows approved productions open, above the form, and the Approved tile links to them.
	await page.goto('/admin/p/productions');
	const approvedList = page.getByRole('table', { name: 'Approved productions' });
	await expect(approvedList.getByRole('cell', { name: /^P-\d\d-\d{4}$/ }).first()).toBeVisible();
	expect(await approvedList.evaluate((t) => !!(t.compareDocumentPosition(document.querySelector('form#new')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
	await page.getByRole('link', { name: /^Approved: \d+$/ }).click();
	await expect(page).toHaveURL(/\/p\/productions#approved$/);
	await page.goto(booking);
	await page.getByRole('link', { name: 'Link a production' }).first().click();
	// The only approved production is already chosen (a lone choice starts chosen).
	await expect(page.getByLabel('Production', { exact: true })).not.toHaveValue('');
	await page.getByRole('button', { name: 'Link it' }).click();
	await expect(page).toHaveURL(booking);
	await expect(page.getByText(/Production P-\d\d-\d{4}/)).toBeVisible();
	await page.getByRole('button', { name: /Check out the waiting item/ }).click();
	await expect(page.getByText(/1 item checked out/).first()).toBeVisible();
	// Off again so the rest of the suite isn't held.
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Productions' }).click();
});

test('lab check in and out: rules as cards, agreed at the kiosk; works in dark mode at phone width', async ({ page }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Lab check in and out');
	await page.goto('/admin/p/lab-checkin');
	await page.getByRole('link', { name: 'Add a lab' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Edit lab');
	await page.getByRole('button', { name: 'Add the lab' }).click();
	await expect(page).toHaveURL(/manage\?lab=\d+/);
	await page.getByLabel('Icon').selectOption({ label: 'Food and drink' });
	await page.getByLabel('Title', { exact: true }).fill('No food or drink');
	await page.getByLabel('A short line').fill('Keep the keyboards clean.');
	await page.getByRole('button', { name: 'Add the rule' }).click();
	await expect(page.getByText('Added “No food or drink”.')).toBeVisible();
	await page.getByLabel('Icon').selectOption({ label: 'Clean up' });
	await page.getByLabel('Title', { exact: true }).fill('Log out when you leave');
	await page.getByRole('button', { name: 'Add the rule' }).click();
	await page.getByRole('button', { name: 'Move up: Clean up' }).click();
	await expect(page.getByRole('table', { name: 'Rules for Edit lab' }).locator('tbody tr').first()).toContainText('Log out when you leave');

	await page.goto('/admin/p/lab-checkin');
	await page.getByRole('link', { name: 'Open the check-in screen for Edit lab' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Check in to Edit lab' })).toBeVisible();
	await expect(page.getByRole('list', { name: 'Lab rules' }).getByRole('heading', { name: 'No food or drink' })).toBeVisible();
	// No names are in the page until three letters are typed and sent.
	await expect(page.getByLabel('Your name', { exact: true })).toHaveCount(0);
	expect(await page.content()).not.toContain('Ada Park');
	await page.getByLabel('Type your name').fill('Ad');
	await page.getByRole('button', { name: 'Find my name' }).click();
	await expect(page.getByLabel('Your name', { exact: true })).toHaveCount(0);
	await page.getByLabel('Type your name').fill('Ada');
	await page.getByRole('button', { name: 'Find my name' }).click();
	await expect(page.getByText('By checking in you agree to these rules.').first()).toBeVisible();
	await page.getByLabel('Your name', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	// Without the tick the browser stops the form (required); posted anyway, the server refuses it too.
	await page.evaluate(() => document.querySelectorAll('form').forEach((f) => f.setAttribute('novalidate', '')));
	await page.getByRole('button', { name: 'Check in' }).click();
	await expect(page.getByText('Tick that you agree to the lab’s rules to check in.').first()).toBeVisible();
	await page.getByLabel('I agree to these rules').check();
	await page.getByRole('button', { name: 'Check in' }).click();
	await expect(page.getByText(/Welcome, Ada Park\./)).toBeVisible();
	await page.setViewportSize({ width: 320, height: 800 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await axe(page, 'lab kiosk, dark, 320 px');
	await page.emulateMedia({ colorScheme: 'light' });
	await axe(page, 'lab kiosk, light, 320 px');
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/p/lab-checkin');
	await expect(page.getByRole('table', { name: 'In Edit lab now' }).getByRole('cell', { name: 'Ada Park', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Check out: Ada Park' }).click();
	await expect(page.getByText('Goodbye, Ada Park.')).toBeVisible();

	// The visits download, for administrators.
	const csv = await page.request.get('/admin/p/lab-checkin/files/visits');
	expect(csv.status()).toBe(200);
	expect(await csv.text()).toMatch(/^Lab,Name,Group,Checked in,Checked out,Minutes,How it ended\r\nEdit lab,Ada Park,Video 1,/);
});

test('kiosk lock: the check-in screen stays put until staff type the password', async ({ page }) => {
	await ready(page);
	await install(page, 'Lab check in and out');
	await page.goto('/admin/p/lab-checkin');
	await page.getByRole('link', { name: /^Open the check-in screen for / }).first().click();
	await page.waitForURL(/\/kiosk\?lab=\d+$/);
	const kiosk = page.url();
	await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
	await expect(page).toHaveURL(kiosk);
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /Sign out/ })).toHaveCount(0);
	// Anywhere else comes back here; another page's form is refused.
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(kiosk);
	const posted = await page.evaluate(async () =>
		(await fetch('/admin/settings/plugins?/uninstall', { method: 'POST', body: new URLSearchParams({ id: 'lab-checkin' }), headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status);
	expect(posted).toBe(403);
	// Its own form posted with another lab is refused; the lab comes from the lock.
	const other = await page.evaluate(async () =>
		(await (await fetch(location.pathname + '?/in', {
			method: 'POST', body: new URLSearchParams({ lab: '999999', borrower: '1', agree: 'yes' }),
			headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-sveltekit-action': 'true' }
		})).text()));
	expect(other).toContain('its own lab only');
	// The lock is on the session, so deleting every cookie but the session's lifts nothing.
	const keep = (await page.context().cookies()).filter((c) => c.name === 'cc_session');
	await page.context().clearCookies();
	await page.context().addCookies(keep);
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(kiosk);
	await axe(page, 'locked kiosk');
	// The wrong password keeps it locked; the right one unlocks it.
	await page.getByRole('link', { name: 'Staff: unlock this screen' }).click();
	await axe(page, 'unlock');
	await page.getByLabel('Password').fill('not the password');
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page.getByText(/That password isn’t right\./)).toBeVisible();
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(kiosk);
	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page).toHaveURL(/\/p\/lab-checkin\?unlocked=1$/);
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(/\/settings$/);
});

test('time tracking: a student worker clocks in and out; only an administrator sees everyone’s hours and the CSV', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Time tracking');
	const w = await workerPage(browser, page);
	await w.goto('/admin/p/time-tracking');
	await w.getByRole('button', { name: 'Clock in' }).click();
	await expect(w.getByText('Clocked in.')).toBeVisible();
	await w.getByRole('button', { name: 'Clock out' }).click();
	await expect(w.getByText(/Clocked out after/)).toBeVisible();
	await expect(w.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Hours' })).toHaveCount(0);
	expect((await w.request.get('/admin/p/time-tracking/hours')).status()).toBe(403);
	expect((await w.request.get('/admin/p/time-tracking/files/hours')).status()).toBe(403);
	await w.context().close();
	await page.goto('/admin/p/time-tracking/hours');
	await expect(page.getByRole('table', { name: /^Hours,/ }).getByRole('cell', { name: 'Jo Worker', exact: true })).toBeVisible();
	const csv = await page.request.get('/admin/p/time-tracking/files/hours');
	expect(csv.status()).toBe(200);
	expect(csv.headers()['content-type']).toMatch(/text\/csv/);
	expect(await csv.text()).toMatch(/^Name,Clocked in,Clocked out/);
	await axe(page, 'hours');
});

test('insights: no page of its own; the figures are on the dashboards; counts only', async ({ page }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Insights');
	// Insights was the Dashboard under a second name: it adds no menu link and no page now.
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Insights', exact: true })).toHaveCount(0);
	expect((await page.goto('/admin/p/insights'))?.status()).toBe(404);
	await install(page, 'Reports and dashboards');
	await page.goto('/admin/p/dashboards');
	await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Pieces out' })).toBeVisible();
	await expect(page.locator('main')).not.toContainText('Ada Park');
	await axe(page, 'dashboard with insights cards');
	await uninstall(page, 'Reports and dashboards');
});

test('quick checkout: built by scanning, and a scan past the item limit is refused', async ({ page }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Quick checkout');
	await page.goto('/admin/settings/plugins/quick-checkout');
	await page.getByLabel('Most items in a quick checkout').fill('2');
	await page.getByRole('button', { name: 'Save Quick checkout settings' }).click();
	const codes = await looseCodes(page, 'Plugin light stand', 3);
	expect(codes.length).toBe(3);
	await page.goto('/admin/p/quick-checkout');
	await axe(page, 'quick checkout');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1&build=1/);
	await scan(page, codes[0]);
	await expect(page.getByText(/Plugin light stand \([A-Z0-9]+\) is out/).first()).toBeVisible();
	await scan(page, codes[1]);
	await expect(page.getByText(new RegExp(`Plugin light stand \\(${codes[1]}\\) is out`)).first()).toBeVisible();
	await scan(page, codes[2]);
	await expect(page.getByText(/at most 2 items/).first()).toBeVisible();
});

test('walk-in: choose who, scan, it goes out', async ({ page }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Walk-in checkout');
	const [code] = await looseCodes(page, 'Plugin tripod', 1);
	await page.goto('/admin/p/walk-in');
	await axe(page, 'walk-in');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page).toHaveURL(/build=1/);
	await scan(page, code);
	await expect(page.getByText(/Plugin tripod \([A-Z0-9]+\) is out/).first()).toBeVisible();
	await page.goto('/admin/p/walk-in');
	await expect(page.getByRole('table', { name: 'Walk-ins today' }).getByText('Out', { exact: true })).toBeVisible();
});

test('handoff: a student worker asks, an administrator approves, one press hands it over', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await install(page, 'Equipment handoff');
	await borrowerNamed(page, 'Ben Ode');
	const [code] = await looseCodes(page, 'Plugin tripod', 1);
	await page.goto('/admin/p/walk-in');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created/);
	const booking = page.url().replace(/\?.*$/, '');
	await scan(page, code);
	await expect(page.getByText(/Plugin tripod \([A-Z0-9]+\) is out/).first()).toBeVisible();

	const w = await workerPage(browser, page);
	await w.goto(booking);
	await w.getByRole('link', { name: 'Pass it to someone else' }).click();
	await w.getByLabel('New student', { exact: true }).selectOption({ label: 'Ben Ode (Video 1)' });
	await w.getByRole('button', { name: 'Ask for approval' }).click();
	await expect(w).toHaveURL(/\/p\/handoff\?id=\d+$/);
	await expect(w.getByRole('table', { name: 'Waiting for approval' }).getByRole('cell', { name: 'Ben Ode' })).toBeVisible();
	await w.context().close();

	await page.goto('/admin/p/handoff');
	await page.getByRole('button', { name: /^Approve: #/ }).click();
	await expect(page.getByText('Approved: Ada Park to Ben Ode.')).toBeVisible();
	await page.getByRole('button', { name: /^Hand over now: #/ }).click();
	await expect(page.getByText(/is Ben Ode’s now/)).toBeVisible();
	await axe(page, 'handoffs');
	await page.goto(booking);
	await expect(page.getByRole('link', { name: 'Ben Ode’s page' }).or(page.getByText('Ben Ode').first())).toBeVisible();
});

test('a student worker can’t install plugins or upload one', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	for (const n of ['Productions', 'Time tracking', 'Equipment handoff', 'User agreement', 'Checkout agreement']) await install(page, n);
	const w = await workerPage(browser, page);
	// Only an administrator changes an agreement's wording.
	await w.goto('/admin/p/user-agreement');
	await expect(w.getByText('Change the wording', { exact: true })).toHaveCount(0);
	await expect(w.getByText('Only an administrator can change the wording.')).toBeVisible();
	await w.goto('/admin/settings/plugins');
	await expect(w.getByRole('button', { name: /^Install / })).toHaveCount(0);
	await expect(w.getByLabel('Plugin file')).toHaveCount(0);
	// Posting an administrator's action by hand is refused, every one of them.
	const tries: Array<[string, Record<string, string>]> = [
		['/admin/settings/plugins?/install', { id: 'rooms' }],
		['/admin/settings/plugins?/uninstall', { id: 'rooms' }],
		['/admin/settings/plugins?/upload', {}],
		['/admin/p/productions/view?id=1&/act', { _action: 'approve', _form: 'decide' }],
		['/admin/p/time-tracking/edit?id=1&/act', { _action: 'save', _form: 'fix', id: '1', in_at: '2026-01-01T09:00', reason: 'test' }],
		['/admin/p/handoff?/act', { _action: 'approve', _form: 'row', id: '1' }],
		['/admin/p/user-agreement?/saveText', { title: 'A new agreement', body: '## One\nWords.' }],
		['/admin/p/checkout-agreement?/saveText', { title: 'A new agreement', body: '## One\nWords.' }]
	];
	for (const [url, fields] of tries) {
		const r = await w.evaluate(async ([u, f]) => {
			const fd = new FormData();
			for (const [k, v] of Object.entries(f)) fd.set(k, v);
			if (u.includes('upload')) fd.set('file', new File(['export default {}'], 'x.mjs'));
			const res = await fetch(u, { method: 'POST', body: fd, headers: { 'x-sveltekit-action': 'true' } });
			return { status: res.status, body: await res.text() };
		}, [url, fields] as const);
		// Refused outright (403), or answered in words by a plugin that checks the permission itself (Productions).
		const refused = r.status === 403 || (r.status === 200 && /"type":"(failure|error)"/.test(r.body) && (/"status":403/.test(r.body) || /Only someone who/.test(r.body)));
		expect(refused, `${url} answered ${r.status} ${r.body.slice(0, 160)}`).toBe(true);
	}
	await w.context().close();
});
