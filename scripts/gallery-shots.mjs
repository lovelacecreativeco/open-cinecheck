// Takes the gallery's screenshots (docs/gallery.md): one picture per bundled plugin and one per core screen. Not a test.
// Usage: node scripts/gallery-shots.mjs <rental url> <school url> [<fresh url>] [<out dir>]
//   <rental url>  a server seeded with scripts/seed-rental.mjs
//   <school url>  a server seeded with scripts/seed-demo.mjs then scripts/seed-plugins.mjs
//   <fresh url>   optional: a server nobody has set up yet, for the setup page (left as it is)
//   <out dir>     default docs/screenshots/gallery
// Installs every plugin the seeds left out (business ones on the rental server, the rest on the school server), adds a
// little to show where a page would be empty (a service log, an incident, a supplier and a subrental, a room booking,
// a project, an audit and so on, each only once), and saves <plugin id>.png and core-<screen>.png at 1280 × 800, each
// in light and in dark (-dark) and as a phone shows it (-phone, -phone-dark), cut to 256 colors with ImageMagick
// (magick) when it is there. Rerunnable: what is already there is not added again.
// The picture search (core-picture-search) answers from a stand-in for Brave this script starts on port 4499, serving the
// drawn sample pictures: start the school server with BRAVE_API_URL=http://127.0.0.1:4499/brave and
// PICTURES_TEST_ORIGIN=http://127.0.0.1:4499 for it.
// Mailboxes reads a stand-in mail server this script starts, with made-up letters.
// The guides' pictures have their own script and servers: scripts/capture-docs-screenshots.ts.
import { chromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { mail as letter, PretendMail } from '../tests/pretend-mail.ts';

const [RENT, SCHOOL, FRESH, OUT = 'docs/screenshots/gallery'] = process.argv.slice(2);
if (!RENT || !SCHOOL) throw new Error('Usage: node scripts/gallery-shots.mjs <rental url> <school url> [<fresh url>] [<out dir>]');
const out = resolve(OUT);
mkdirSync(out, { recursive: true });
const PASSWORD = 'correct horse battery';
const VIEW = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (name) => !only || only.has(name);

// Every bundled plugin: its id, its name on Settings → Plugins, the server it is shown on and its main page. A page of
// `settings` shows its settings under Settings → Plugins (plugins with no page of their own).
const PLUGINS = [
	['quick-checkout', 'Quick checkout', 'school', '/admin/p/quick-checkout'],
	['walk-in', 'Walk-in checkout', 'school', '/admin/p/walk-in'],
	['kiosks', 'Kiosks', 'rental', '/admin/p/kiosks'],
	['handoff', 'Equipment handoff', 'school', '/admin/p/handoff'],
	['hours', 'Opening hours and closures', 'school', '/admin/p/hours'],
	['reminders', 'Reminders', 'school', '/admin/p/reminders'],
	['morning-list', 'Morning list', 'school', '/admin/p/morning-list'],
	['long-loans', 'Long loans', 'school', '/admin/p/long-loans'],
	['shift-notes', 'Shift notes', 'school', '/admin/p/shift-notes'],
	['calendar', 'Calendar', 'rental', '/admin/p/calendar'],
	['waitlist', 'Waitlist', 'rental', '/admin/p/waitlist'],
	['borrowing-limits', 'Borrowing limits', 'school', 'settings'],
	['assistant', 'AI booking helper', 'rental', 'settings'],
	['checkout-agreement', 'Checkout agreement', 'school', '/admin/p/checkout-agreement'],
	['user-agreement', 'User agreement', 'school', '/admin/p/user-agreement'],
	['terms', 'Terms', 'rental', '/admin/p/terms'],
	['certifications', 'Training and certifications', 'school', '/admin/p/certifications'],
	['holds', 'Holds, strikes and no-shows', 'school', '/admin/p/holds'],
	['productions', 'Productions', 'school', '/admin/p/productions'],
	['group-email', 'Group email', 'school', '/admin/p/group-email/message?id=1'],
	['rooms', 'Room bookings', 'school', '/admin/p/rooms'],
	['vehicles', 'Vehicles', 'rental', '/admin/p/vehicles'],
	['crew', 'Crew on jobs', 'rental', '/admin/p/crew'],
	['tasks', 'Tasks', 'rental', '/admin/p/tasks?show=all'],
	['keywords', 'Keywords', 'rental', '/admin/p/keywords'],
	['workflows', 'Workflows', 'rental', '/admin/p/workflows/edit?id=1'],
	['mailbox', 'Mailboxes', 'rental', '/admin/p/mailbox'],
	['lab-checkin', 'Lab check in and out', 'school', '/admin/p/lab-checkin'],
	['time-tracking', 'Time tracking', 'school', '/admin/p/time-tracking'],
	['staffing', 'Staffing schedule', 'rental', '/admin/p/staffing/schedule'],
	['student-workers', 'Student workers', 'school', '/admin/p/student-workers'],
	['dashboards', 'Reports and dashboards', 'school', '/admin/p/dashboards'],
	['notify', 'Notifications', 'school', '/admin/p/notify/choices'],
	['counter-screen', 'Counter screen', 'rental', '/admin/p/counter-screen'],
	['audits', 'Inventory audits', 'school', '/admin/p/audits'],
	['label-stocks', 'Label stocks', 'school', '/admin/p/label-stocks'],
	['incidents', 'Incidents and repairs', 'school', '/admin/p/incidents'],
	['maintenance', 'Maintenance flags', 'school', '/admin/p/maintenance'],
	['pricing', 'Pricing and invoices', 'rental', '/admin/p/pricing'],
	['crm', 'CRM', 'rental', '/admin/p/crm'],
	['projects', 'Projects and jobs', 'rental', '/admin/p/projects'],
	['job-profit', 'Job profit', 'rental', '/admin/p/profit'],
	['booking-time', 'Time on bookings', 'rental', '/admin/p/booking-time/booking?id=2'],
	['supply', 'Suppliers and subrentals', 'rental', '/admin/p/supply'],
	['insurance', 'Insurance certificates', 'rental', '/admin/p/insurance'],
	['storefront', 'Storefront', 'rental', '/admin/p/storefront'],
	['portal', 'Customer portal', 'rental', '/admin/p/portal'],
	['stripe', 'Stripe payments', 'rental', 'settings'],
	['paypal', 'PayPal payments', 'rental', 'settings'],
	['webhooks', 'Webhooks', 'rental', '/admin/p/webhooks'],
	['slack', 'Slack alerts', 'rental', '/admin/p/slack'],
	['teams', 'Microsoft Teams alerts', 'rental', '/admin/p/teams'],
	['api', 'API', 'rental', '/admin/p/api'],
	['postmark', 'Postmark email', 'rental', 'settings'],
	['emailit', 'EmailIt email', 'rental', 'settings'],
	['google', 'Google Workspace sign-in', 'rental', 'settings'],
	['microsoft', 'Microsoft Entra sign-in', 'rental', 'settings']
];

const browser = await chromium.launch();
const made = [];
/** The stand-in mail server that Mailboxes reads. */
const post = new PretendMail();

/** Pictures being made smaller, beside the next one being taken. Without ImageMagick they keep their full size and every color. */
const shrinking = [];
const shrink = (file) => shrinking.push(promisify(execFile)('magick', [file, '-resize', '1280x>', '+dither', '-colors', '256', '-strip', `PNG8:${file}`]).catch(() => {}));

const PHONE = { width: 390, height: 700 };

/** Where to end a picture: the foot of the window, or the nearest place above it between two lines of words. */
const gap = (page) =>
	page.evaluate(() => {
		const rows = [...document.querySelectorAll('input, select, textarea, .btn')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
		const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let t = walk.nextNode(); t; t = walk.nextNode()) {
			if (!t.nodeValue.trim() || !t.parentElement.checkVisibility() || t.parentElement.closest('option, script, style')) continue;
			const range = document.createRange();
			range.selectNodeContents(t);
			rows.push(...range.getClientRects());
		}
		for (let y = innerHeight; y > innerHeight - 140; y--) if (!rows.some((r) => r.width > 1 && r.top < y + 5 && r.bottom > y - 5)) return y;
		return innerHeight;
	});

/** Screenshots of what is on screen now, after the page settles: a computer's window and a phone's, in light and in dark.
 *  `place` scrolls to the part to show, again at each size. */
async function shot(page, name, place) {
	const was = page.viewportSize();
	for (const [colorScheme, end] of [['light', ''], ['dark', '-dark'], ['light', '-phone'], ['dark', '-phone-dark']]) {
		await page.setViewportSize(end.startsWith('-phone') ? PHONE : was);
		await page.emulateMedia({ colorScheme });
		await page.evaluate(() => window.scrollTo(0, 0));
		await place?.();
		await page.waitForLoadState('networkidle').catch(() => {});
		await page.evaluate(() => document.fonts?.ready);
		await page.mouse.move(0, 0);
		// This computer's address, as a real one would read.
		await page.evaluate(() => {
			const real = (s) => s.replace(/http:\/\/localhost:\d+/g, 'https://gear.example.org');
			const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
			for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.nodeValue.includes('localhost')) t.nodeValue = real(t.nodeValue);
			for (const e of document.querySelectorAll('input')) if (e.value.includes('localhost')) e.value = real(e.value);
		});
		await page.waitForTimeout(name === 'dashboards' ? 1500 : 300); // The dashboard's charts load one after another.
		const file = join(out, `${name}${end}.png`);
		await page.screenshot({ path: file, clip: { x: 0, y: 0, width: page.viewportSize().width, height: await gap(page) } });
		shrink(file);
		console.log('took', name + end);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize(was);
	made.push(name);
}

async function signedIn(base, email) {
	const ctx = await browser.newContext({ ...VIEW, baseURL: base });
	const page = await ctx.newPage();
	page.setDefaultTimeout(15000);
	await page.goto('/admin/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await page.waitForURL((u) => !u.pathname.startsWith('/admin/signin'));
	return { ctx, page };
}

/** Picks someone by name, whatever follows it in the list (their class or company changes as plugins are added). */
async function pickPerson(form, name) {
	const select = form.locator('select[name="borrower"]');
	await select.waitFor();
	const label = (await select.locator('option').allTextContents()).map((o) => o.trim()).find((o) => o === name || o.startsWith(`${name} (`));
	if (!label) throw new Error(`${name} isn’t in the list.`);
	await select.selectOption({ label });
}

async function install(page, name) {
	await page.goto('/admin/settings/plugins');
	const btn = page.getByRole('button', { name: `Install ${name}`, exact: true });
	if (await btn.count()) {
		await btn.click();
		await page.getByText(`${name} is installed.`).first().waitFor();
	} else if (!(await page.getByRole('button', { name: `Uninstall ${name}`, exact: true }).count())) throw new Error(`No plugin is called ${name}.`);
}

/** Runs a step that adds something to show; a step that fails is said and skipped, so the
 *  other pictures still come, and the script ends with an error. */
async function step(label, fn) {
	try {
		await fn();
	} catch (e) {
		process.exitCode = 1;
		console.log(`skipped ${label}: ${String(e.message).slice(0, 700)}`);
	}
}

const servers = { rental: [RENT, 'owner@example.org'], school: [SCHOOL, 'teacher@example.org'] };
const sessions = {};
for (const [key, [base, email]] of Object.entries(servers)) sessions[key] = await signedIn(base, email);

// ---------------- Install the rest ----------------
for (const [, name, where] of PLUGINS) await install(sessions[where].page, name);
// Student workers reads its weekly limit from Staffing schedule, so the school gets it too.
await install(sessions.school.page, 'Staffing schedule');
// Insights has no page of its own: its cards are the Dashboard's.
await install(sessions.school.page, 'Insights');

/** The program's today and later days, as the booking form's datetime fields want them. */
async function days(page) {
	await page.goto('/admin/bookings/new');
	const today = (await page.getByLabel('Pickup').inputValue()).slice(0, 10);
	return (n, time) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) + (time ? 'T' + time : '');
}

/** Label codes of a model's loose items (not in a kit). */
async function codes(page, model) {
	const html = await (await page.request.get('/admin/items?q=' + encodeURIComponent(model))).text();
	return html.split('<tr').filter((r) => r.includes(model) && !/kit \d/i.test(r)).map((r) => /class="code"[^>]*>([0-9A-Z]{6})</.exec(r)?.[1]).filter(Boolean);
}

const pageHas = async (page, text) => (await page.getByText(text).count()) > 0;

// ---------------- Something to show: the school ----------------
{
	const { page } = sessions.school;
	const day = await days(page);

	await step('a flagged item and a service log', async () => {
		await page.goto('/admin/p/maintenance');
		if (!(await pageHas(page, 'Flickers at full power'))) {
			await page.getByLabel('Scan or type its code').fill((await codes(page, 'LED light panel')).at(-1));
			await page.getByLabel('What’s wrong').fill('Flickers at full power');
			await page.getByRole('button', { name: 'Flag it' }).click();
			await page.getByText('Flickers at full power').first().waitFor();
		}
		await page.goto('/admin/p/maintenance/service');
		if (!(await pageHas(page, 'Cleaned the sensor'))) {
			const form = page.locator('#log-form');
			await form.getByLabel('Scan or type its code').fill((await codes(page, 'Camcorder')).at(-1));
			await form.getByLabel('What was done').selectOption({ label: 'Routine service' });
			await form.getByLabel(/^Note/).fill('Cleaned the sensor, updated the firmware');
			await form.getByRole('button', { name: 'Log it' }).click();
			await page.waitForLoadState('networkidle');
		}
	});

	await step('an incident', async () => {
		await page.goto('/admin/p/incidents');
		if (await pageHas(page, 'leg lock is cracked')) return;
		const form = page.locator('#report');
		if (!(await form.isVisible())) await page.locator('summary', { hasText: 'Report damage or a problem' }).click();
		await form.getByLabel(/^Scan or type the item/).fill((await codes(page, 'Tripod')).at(-1));
		await form.getByLabel('What happened').selectOption({ label: 'Damage' });
		await form.getByLabel('What is wrong').fill('One leg lock is cracked and the leg slides down.');
		const force = form.getByLabel(/^If bookings ahead/);
		if (await force.isVisible()) await force.check();
		const photos = form.getByLabel(/^Photos of the damage/);
		if (await photos.count()) {
			await photos.setInputFiles('src/lib/samples/gear/tripod.jpg');
			await form.getByLabel(/^Caption/).fill('The tripod as it came back');
		}
		await form.getByRole('button', { name: 'Open the incident' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('a room booking', async () => {
		await page.goto('/admin/p/rooms');
		if (await pageHas(page, 'Interview shoot')) return;
		const form = page.locator('#request');
		await pickPerson(form, 'Ben Ortiz');
		await form.getByLabel(/^What for/).fill('Interview shoot');
		await form.getByLabel('From').fill(day(1, '10:00'));
		await form.getByLabel('Until').fill(day(1, '12:00'));
		await form.getByRole('button', { name: 'Book it' }).click();
		await page.getByText('Interview shoot').first().waitFor();
	});

	await step('a production waiting for approval', async () => {
		await page.goto('/admin/p/productions');
		if (await pageHas(page, 'The Last Bus')) return;
		const form = page.locator('#new');
		await form.getByLabel('Title').fill('The Last Bus');
		await pickPerson(form, 'Ben Ortiz');
		await form.getByLabel(/^Last day/).fill(day(14));
		await form.getByLabel(/^What it is/).fill('A five-minute short about the night bus, shot around the school.');
		await form.getByRole('button').last().click();
		await page.getByText('The Last Bus').first().waitFor();
	});

	await step('a strike', async () => {
		await page.goto('/admin/p/holds');
		if (!(await pageHas(page, 'No strikes.'))) return;
		const form = page.locator('form[id^="f-strike"]');
		if (!(await form.isVisible())) await page.locator('summary', { hasText: 'Add a strike by hand' }).click();
		await pickPerson(form, 'Ben Ortiz');
		await form.getByLabel('Points').fill('1');
		await form.getByRole('button', { name: 'Add the strike' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('a loan with no end date', async () => {
		await page.goto('/admin/p/long-loans');
		if (!(await pageHas(page, 'Nobody has gear on a long loan.'))) return;
		// Every scan would wait for a signature first: the two agreements are off while this one goes out.
		for (const name of ['Checkout agreement', 'User agreement']) {
			await page.goto('/admin/settings/plugins');
			await page.getByRole('button', { name: `Uninstall ${name}`, exact: true }).click();
			const anyway = page.getByRole('button', { name: 'Uninstall anyway' }).first(), gone = page.getByText(`${name} is uninstalled`).first();
			await gone.or(anyway).first().waitFor();
			if (await anyway.isVisible()) await anyway.click();
			await gone.waitFor();
		}
		await page.goto('/admin/bookings/new?no_end=yes');
		await page.locator('select[name="borrower"]').selectOption({ index: 1 });
		await page.getByLabel(/^Tripod/).first().fill('1');
		await page.getByRole('button', { name: 'Book it' }).click();
		await page.waitForLoadState('networkidle');
		// On a day the sample school is closed, an administrator allows it once.
		if (await page.getByLabel('Allow this once').count()) {
			await page.getByLabel('Allow this once').check();
			await page.getByLabel('Why', { exact: true }).fill('A term project');
			await page.getByRole('button', { name: 'Book it anyway' }).click();
			await page.waitForURL(/\/bookings\/\d+/);
		}
		const code = (await codes(page, 'Tripod'))[0];
		await page.locator('input[name="code"]').first().fill(code);
		await page.keyboard.press('Enter');
		const said = (await page.locator('[data-result]').first().innerText()).trim();
		if (!(await page.locator('[data-result="ok"]').count())) throw new Error(said);
		for (const name of ['Checkout agreement', 'User agreement']) await install(page, name);
	});

	await step('shift notes and a message to a group', async () => {
		await page.goto('/admin/p/shift-notes');
		if (await pageHas(page, 'Nothing for the next person.')) {
			for (const [text, until, booking] of [['The loading door sticks. Push it from the left.', 'week', ''], ['Leo is bringing the missing lens cap this afternoon.', 'today', '3'], ['Order more gaffer tape: two rolls left.', 'done', '']]) {
				await page.goto('/admin/p/shift-notes');
				await page.getByLabel('What they need to know').fill(text);
				await page.getByLabel('It stays up until').selectOption(until);
				await page.getByLabel(/^About/).fill(booking);
				await page.getByRole('button', { name: 'Leave the note' }).click();
				await page.waitForLoadState('networkidle');
			}
		}
		// Two students with an email address, and the rest without.
		for (const [id, email] of [[1, 'ada.park@example.org'], [2, 'ben.ortiz@example.org']]) {
			await page.goto(`/admin/borrowers/${id}`);
			await page.getByLabel(/^Email \(optional\)$/).fill(email);
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await page.waitForLoadState('networkidle');
		}
		await page.goto('/admin/p/group-email');
		if (!(await pageHas(page, 'Nothing has been sent to a group yet.'))) return;
		await page.getByLabel('Everyone who').selectOption('group');
		await page.getByLabel('The class or group').selectOption('Video 1');
		await page.getByLabel('Subject').fill('The equipment room is closed on Friday');
		await page.getByLabel('Message').fill('Hi {name},\n\nThe equipment room is closed this Friday for the count. Anything due back on Friday is due on Monday at 9 instead.\n\nSee you then.');
		await page.getByRole('button', { name: 'Look it over' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('an audit', async () => {
		await page.goto('/admin/p/audits');
		if (!(await pageHas(page, 'No audits yet.'))) return;
		await page.locator('#start select[name="scope"]').selectOption({ label: 'Category: Audio' });
		await page.locator('#start').getByRole('button', { name: 'Start scanning' }).click();
		await page.waitForLoadState('networkidle');
		const box = page.getByRole('textbox').first();
		for (const code of (await codes(page, 'Shotgun microphone')).slice(0, 2)) {
			await box.fill(code);
			await box.press('Enter');
			await page.waitForLoadState('networkidle');
		}
	});

	await step('a student worker', async () => {
		await page.goto('/admin/p/student-workers');
		if (await pageHas(page, 'Nobody yet.')) {
			await page.getByRole('button', { name: 'Add', exact: true }).click();
			await page.waitForLoadState('networkidle');
		}
		if (!(await pageHas(page, 'Worker type'))) return;
		// Fill in Sam's details, so nothing is missing.
		await page.locator('main table a[href*="who="]').first().click();
		const form = page.locator('#details');
		const kind = form.locator('select[name="kind"]');
		await kind.selectOption({ index: 1 });
		await form.locator('input[name="student_id"]').fill('S-20417');
		await form.locator('input[name="position"]').fill('Counter assistant');
		await form.locator('input[name="assignment_no"]').fill('A-12');
		await form.locator('input[name="start_on"]').fill(day(-30));
		await form.locator('input[name="end_on"]').fill(day(150));
		await form.locator('input[name="max"]').fill('15');
		await form.getByRole('button', { name: 'Save the details' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('a walk-in, and a handoff', async () => {
		await page.goto('/admin/p/walk-in');
		if (!(await pageHas(page, 'None yet today.'))) return;
		// Due back on a day the room is open: it is closed at the weekend.
		const weekday = new Date(`${day(0)}T12:00:00Z`).getUTCDay();
		await page.goto('/admin/settings/plugins/walk-in');
		await page.getByLabel('Due back after this many days').fill(String({ 5: 3, 6: 2 }[weekday] ?? 1));
		await page.getByRole('button', { name: /^Save/ }).click();
		await page.getByText('settings saved').waitFor();
		await page.goto('/admin/p/walk-in');
		await pickPerson(page.locator('main'), 'Ben Ortiz');
		await page.getByRole('button', { name: 'Start scanning' }).click();
		await page.waitForURL(/\/bookings\/\d+/);
		// The checkout that is out goes on to someone else, for the Handoffs page.
		await page.goto('/admin/bookings/1');
		await page.getByRole('link', { name: 'Pass it to someone else' }).click();
		await pickPerson(page.locator('main'), 'Ben Ortiz');
		await page.getByRole('button', { name: 'Approve the handoff' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('a label stock', async () => {
		await page.goto('/admin/p/label-stocks');
		if (await pageHas(page, 'Shipping labels 2 × 4 in')) return;
		const sheet = page.locator('form', { has: page.getByRole('button', { name: 'Add the sheet' }) });
		await sheet.getByLabel('Name', { exact: true }).fill('Shipping labels 2 × 4 in');
		await sheet.getByRole('button', { name: 'Add the sheet' }).click();
		await page.waitForLoadState('networkidle');
		const roll = page.locator('form', { has: page.getByRole('button', { name: 'Add the roll' }) });
		for (const [name, value] of [['Name', 'Zebra roll, 2 across'], ['Label width (inches)', '1.5'], ['Label height (inches)', '0.75'], ['Roll width (inches)', '3.25'], ['Labels side by side', '2'], ['Gap between labels side by side (inches)', '0.125'], ['Left margin (inches)', '0.0625'], ['QR code size (inches)', '0.55']]) await roll.getByLabel(name, { exact: true }).fill(value);
		await roll.getByLabel('Printer’s dots per inch').selectOption('300');
		await roll.getByRole('button', { name: 'Add the roll' }).click();
		await page.waitForLoadState('networkidle');
	});
}

// ---------------- Something to show: the rental house ----------------
{
	const { page } = sessions.rental;
	const day = await days(page);

	await step('a project with two jobs', async () => {
		await page.goto('/admin/p/projects');
		if (!(await page.getByRole('link', { name: 'Harbor Lights feature' }).count())) {
			const form = page.locator('#new');
			await form.getByLabel('Project name').fill('Harbor Lights feature');
			await form.locator('select[name="type"]').selectOption({ label: 'Feature film' });
			await pickPerson(form, 'Ada Park');
			await form.locator('select[name="company"]').selectOption({ label: 'Harbor Light Films' });
			await form.getByLabel(/^Location/).fill('Pier 7, Long Beach');
			await form.getByRole('button', { name: 'Make the project' }).click();
			await page.waitForURL(/\/p\/projects\/project\?id=\d+/);
		} else {
			await page.getByRole('link', { name: 'Harbor Lights feature' }).first().click();
			await page.waitForURL(/\/p\/projects\/project\?id=\d+/);
		}
		const project = page.url().replace(/&.*$/, '');
		for (const [booking, name] of [['1', 'Camera prep'], ['2', 'Shoot']]) {
			await page.goto(project);
			if ((await page.getByText(name, { exact: true }).count()) || (name === 'Camera prep' && !(await pageHas(page, 'No jobs yet.')))) continue;
			const fold = page.locator('summary', { hasText: 'Add a rental already made' });
			if (await fold.count()) await fold.first().click();
			await page.getByLabel('Rental number').fill(booking);
			await page.getByLabel('Job name').last().fill(name);
			await page.getByRole('button', { name: 'Add it to the project' }).click();
			await page.waitForLoadState('networkidle');
		}
	});

	await step('a supplier and a subrental', async () => {
		await page.goto('/admin/p/supply/suppliers');
		if (!(await pageHas(page, 'Bayside Camera Supply'))) {
			const form = page.locator('form[id^="f-saveSupplier"]');
			await form.getByLabel('Name').fill('Bayside Camera Supply');
			await form.getByLabel(/^Contact person/).fill('Rosa Diaz');
			await form.getByLabel(/^Email/).fill('rentals@bayside.example');
			await form.getByRole('button', { name: 'Add the supplier' }).click();
			await page.waitForLoadState('networkidle');
		}
		await page.goto('/admin/p/supply');
		if (!(await pageHas(page, 'Nothing is subrented now.'))) return;
		await page.goto('/admin/p/supply?booking=5#subrent');
		const form = page.locator('#subrent-form');
		await form.locator('select[name="supplier"]').selectOption({ label: 'Bayside Camera Supply' });
		await form.locator('select[name="gear"]').selectOption({ label: 'Gimbal stabilizer' });
		await form.getByLabel('How many').fill('1');
		await form.getByLabel(/^Cost/).fill('60.00');
		await form.getByLabel('Their order number').fill('BCS-2291');
		await form.getByRole('button', { name: 'Subrent it' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('terms', async () => {
		await page.goto('/admin/p/terms');
		if (!(await pageHas(page, 'No terms yet.'))) return;
		const form = page.locator('#terms-form');
		await form.getByLabel('Heading').fill('Rental terms');
		await form.getByLabel('Terms', { exact: true }).fill('## Pick-up and return\n- Gear is picked up and returned at our counter during opening hours.\n- A late return is charged a day for each day late.\n## Loss and damage\n- You look after the gear from pick-up until it is back. Loss or damage is charged at the value on {{invoice}} unless the damage waiver is on it.');
		await form.getByRole('button', { name: 'Save' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('an insurance certificate', async () => {
		await page.goto('/admin/p/insurance');
		if (!(await pageHas(page, 'No certificates yet.'))) return;
		const form = page.locator('#add');
		await form.locator('select[name="holder"]').selectOption({ label: 'Harbor Light Films (company)' });
		await form.getByLabel('Insurer').fill('Coastal Mutual');
		await form.getByLabel('Policy number').fill('CM-448120');
		await form.getByLabel(/^Coverage/).fill('250000.00');
		await form.getByLabel('Expires on').fill(day(200));
		await form.getByRole('button', { name: 'Add the certificate' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('someone on the waitlist', async () => {
		await page.goto('/admin/p/waitlist');
		if (!(await pageHas(page, 'Nobody is waiting.'))) return;
		const form = page.locator('form[id^="f-add"]');
		await pickPerson(form, 'Leo Grant');
		await form.locator('select[name="gear"]').selectOption({ label: 'Camcorder' });
		await form.getByLabel('How many').fill('8');
		await form.getByLabel('Pick-up').fill(day(1, '09:00'));
		await form.getByLabel('Return').fill(day(2, '17:00'));
		await form.getByRole('button', { name: 'Add to the waitlist' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('two vans, one booked with its loadout, one with a paper that runs out', async () => {
		await page.goto('/admin/p/vehicles');
		if (!(await pageHas(page, 'No vehicles yet'))) return;
		await install(page, 'Packages');
		await page.goto('/admin/p/packages');
		await page.locator('form:has(button:text-is("Make the package")) input[name=name]').fill('Two-camera live');
		await page.getByRole('button', { name: 'Make the package' }).click();
		const add = page.locator('form:has(select[name=part])');
		await add.locator('select[name=part]').selectOption(await add.locator('select[name=part] option', { hasText: 'Camcorder' }).first().getAttribute('value'));
		await add.locator('input[name=qty]').fill('2');
		const saved = page.waitForResponse((r) => r.request().method() === 'POST');
		await add.getByRole('button', { name: 'Add to the package' }).click();
		await saved;
		await page.waitForLoadState('networkidle');
		for (const [name, plate, seats, paper, runs] of [['Sprinter', '8ABC123', '3', 'insurance', 210], ['Cube truck', '5KLM482', '2', 'inspection', 9]]) {
			await page.goto('/admin/p/vehicles/add');
			await page.getByLabel('Name', { exact: true }).fill(name);
			await page.getByLabel(/^License plate/).fill(plate);
			await page.getByLabel(/^Seats/).fill(seats);
			await page.getByLabel(/^On the dial now/).fill(name === 'Sprinter' ? '41200' : '88310');
			await page.getByRole('button', { name: 'Add the vehicle' }).click();
			await page.locator('summary', { hasText: 'Add a paper' }).click();
			const form = page.locator('form:has(button:text-is("Add the paper"))');
			await form.getByLabel(/^What it is/).selectOption(paper);
			await form.getByLabel(/^Good through/).fill(day(runs));
			await form.getByRole('button', { name: 'Add the paper' }).click();
			await page.waitForLoadState('networkidle');
			if (name === 'Sprinter') {
				await page.getByLabel(/^Offer a package as a loadout/).selectOption({ label: 'Two-camera live' });
				await page.getByRole('button', { name: 'Offer it' }).click();
				await page.waitForLoadState('networkidle');
			}
			const book = await page.getByRole('link', { name: name === 'Sprinter' ? 'Book it with Two-camera live' : 'Book Cube truck' }).getAttribute('href');
			for (const [a, b, who] of name === 'Sprinter' ? [[1, 3, 'Maya Chen'], [6, 9, 'Leo Grant']] : [[4, 6, 'Leo Grant']]) {
				await page.goto(`${book}&pickup=${day(a, '09:00')}&return=${day(b, '17:00')}`, { waitUntil: 'networkidle' });
				const person = page.locator('select[name="borrower"]'), names = await person.locator('option').allTextContents();
				await person.selectOption({ index: Math.max(1, names.findIndex((n) => n.trim().startsWith(who))) });
				await page.getByRole('button', { name: 'Book it' }).click();
				await page.waitForLoadState('networkidle');
			}
		}
		await page.goto('/admin/p/vehicles');
		await page.getByRole('link', { name: 'Cube truck', exact: true }).click();
		await page.locator('summary', { hasText: 'Keep it off the road' }).click();
		const form = page.locator('form:has(button:text-is("Keep it off the road"))');
		await form.getByLabel(/^From/).fill(day(10, '08:00'));
		await form.getByLabel(/^Until/).fill(day(12, '17:00'));
		await form.getByLabel(/^Why/).fill('New tires');
		await form.getByRole('button', { name: 'Keep it off the road' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('what a day of the gear costs, a fifth of what it rents for', async () => {
		await page.goto('/admin/p/profit/costs');
		const fold = page.locator('details', { hasText: 'Fill in the blanks' });
		await fold.locator('summary').click();
		await fold.locator('input[name="share"]').fill('20');
		await fold.getByRole('button', { name: 'Fill them in', exact: true }).click();
		await page.getByText(/Filled in for|Everything with a day rate/).first().waitFor();
	});

	await step('a crew list, and places on two rentals: two filled, one asked for, one open', async () => {
		await page.goto('/admin/p/crew');
		if (!(await pageHas(page, 'Nobody on the crew list yet'))) return;
		for (const [name, does] of [['Marco Bell', 'Gaffer, Grip'], ['Elena Voss', 'Camera assistant, Grip'], ['Jonah Wells', 'Grip, Driver'], ['Theo Lind', 'Sound']]) {
			await page.goto('/admin/p/crew/add');
			const form = page.locator('form:has(input[name=email])');
			await form.getByLabel(/^Name/).fill(name);
			await form.getByLabel(/^What they do/).fill(does);
			await form.getByRole('button', { name: 'Add them' }).click();
			await page.getByRole('heading', { level: 1, name }).waitFor();
			if (name !== 'Theo Lind') continue;
			await page.getByLabel(/^First day/).fill(day(2));
			await page.getByLabel(/^Last day/).fill(day(3));
			await page.getByRole('button', { name: 'Add', exact: true }).click();
			await page.waitForLoadState('networkidle');
		}
		await page.goto('/admin/bookings');
		const all = [...new Set(await page.locator('main a[href*="/bookings/"]').evaluateAll((x) => x.map((y) => Number(/bookings\/(\d+)/.exec(y.getAttribute('href'))?.[1])).filter(Boolean)))], ids = [];
		// One that is over takes no crew.
		for (const id of all) {
			await page.goto(`/admin/p/crew/booking?id=${id}`);
			if (ids.length < 2 && (await page.locator('input[name=role]').count())) ids.push(id);
		}
		for (const [id, role, a, b, who] of [[ids[0], 'Gaffer', 1, 3, 'Marco Bell'], [ids[0], 'Grip', 1, 2, 'Jonah Wells'], [ids[0], 'Camera assistant', 2, 2, 'Elena Voss'], [ids[1], 'Grip', 4, 5, 'ask'], [ids[1], 'Driver', 4, 4, '']]) {
			await page.goto(`/admin/p/crew/booking?id=${id}`);
			const form = page.locator('form:has(input[name=role])');
			if (!(await form.isVisible())) await page.locator('summary', { hasText: 'Add a place' }).click();
			await form.getByLabel(/^What they do/).fill(role);
			await form.getByLabel(/^From/).fill(day(a, '08:00'));
			await form.getByLabel(/^Until/).fill(day(b, '18:00'));
			await form.getByLabel(/^Where/).fill('Pier 4');
			await form.getByRole('button', { name: 'Add', exact: true }).click();
			await page.waitForLoadState('networkidle');
			if (!who) continue;
			await page.goto('/admin/p/crew');
			await page.locator('.job', { hasText: role }).first().locator('a.what').click();
			for (const name of who === 'ask' ? ['Marco Bell', 'Elena Voss'] : [who]) {
				await page.getByRole('button', { name: `${who === 'ask' ? 'Ask' : 'Put on'} ${name}`, exact: true }).click();
				await page.waitForLoadState('networkidle');
			}
		}
	});

	await step('what an hour of staff costs, and who prepped a rental', async () => {
		await page.goto('/admin/settings/plugins/booking-time');
		await page.getByLabel(/^Minutes a \w+ takes/).fill('60');
		await page.locator('form', { has: page.getByLabel(/^Minutes a \w+ takes/) }).getByRole('button', { name: /^Save/ }).click();
		await page.waitForLoadState('networkidle');
		await page.goto('/admin/p/booking-time/costs');
		const pay = page.locator('form', { has: page.getByRole('button', { name: 'Save', exact: true }) });
		const people = await pay.locator('select[name="who"] option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
		for (const [i, who] of people.slice(0, 3).entries()) {
			await pay.locator('select[name="who"]').selectOption(who);
			await pay.locator('input[name="pay"]').fill(['32', '24', '22'][i]);
			await pay.locator('input[name="extra"]').fill('18');
			await pay.getByRole('button', { name: 'Save', exact: true }).click();
			await page.getByText(/Saved for/).first().waitFor();
		}
		await page.goto('/admin/p/booking-time/booking?id=2');
		if (!(await pageHas(page, 'Nobody has time on it yet'))) return;
		for (const [i, [minutes, work, note]] of [[45, 'prep', 'Lenses cleaned, batteries charged'], [20, 'pull', ''], [25, 'prep', 'Cases packed']].entries()) {
			const add = page.locator('form', { has: page.getByRole('button', { name: 'Write it down' }) });
			if (!(await add.isVisible())) await page.locator('summary', { hasText: 'Write down time' }).click();
			await add.locator('select[name="who"]').selectOption(people[i % people.length]);
			await add.locator('input[name="minutes"]').fill(String(minutes));
			await add.locator('select[name="work"]').selectOption(work);
			await add.locator('input[name="note"]').fill(note);
			await add.getByRole('button', { name: 'Write it down' }).click();
			await page.getByText(/Written down:/).first().waitFor();
			await page.goto('/admin/p/booking-time/booking?id=2');
		}
	});

	await step('tasks for the week, one late and one that comes back', async () => {
		await page.goto('/admin/p/tasks?show=all');
		if (!(await pageHas(page, /Nothing|No tasks/))) return;
		for (const [title, by, often] of [['Order gaffer tape', -1, ''], ['Call Maya about the lens she kept', 0, ''], ['Charge the V-mount batteries', 1, 'week'], ['Count the clamps', 3, 'month'], ['Pack the van for Friday', 4, '']]) {
			await page.goto('/admin/p/tasks/add');
			await page.getByLabel(/^What is to be done/).fill(title);
			await page.getByLabel(/^By/).fill(day(by));
			if (often) await page.getByLabel(/^How often/).selectOption(often);
			await page.locator('main').getByRole('button', { name: 'Add it' }).click();
			await page.waitForLoadState('networkidle');
		}
	});

	await step('keywords in sets, on some gear', async () => {
		await page.goto('/admin/p/keywords');
		if (!(await pageHas(page, 'No keywords yet'))) return;
		await page.goto('/admin/models');
		const ids = await page.locator('main a[href*="/admin/models/"]').evaluateAll((as) => [...new Set(as.map((a) => /models\/(\d+)/.exec(a.getAttribute('href') ?? '')?.[1]).filter(Boolean))]);
		const sets = ['Needs two people, Insured for travel', 'Needs two people', 'Documentary, Insured for travel', 'Documentary'];
		if (ids.length < sets.length) throw new Error('too few models to put keywords on');
		for (const [i, words] of sets.entries()) {
			const id = ids[i];
			await page.goto(`/admin/p/keywords/put?kind=model&id=${id}`);
			await page.locator('main').getByLabel(/^Keywords/).fill(words);
			await page.locator('main').getByRole('button', { name: 'Add', exact: true }).click();
			await page.waitForLoadState('networkidle');
		}
	});

	await step('a workflow from a ready-made one', async () => {
		await page.goto('/admin/p/workflows');
		if (!(await pageHas(page, /No workflows yet/))) return;
		await page.goto('/admin/p/workflows/templates');
		await page.getByRole('button', { name: /^Use it ?: dropped off/i }).first().click();
		await page.waitForLoadState('networkidle');
	});

	await step('a mailbox with letters in it', async () => {
		await page.goto('/admin/p/mailbox');
		if (!(await pageHas(page, 'Connect your email'))) return;
		await post.start();
		const box = post.add('sam@harbor.example', 'made-up'), ago = (h) => new Date(Date.now() - h * 3_600_000);
		for (const [h, from, subject, text] of [
			[52, 'Rosa Lind <rosa@northlight.example>', 'Two weeks in the spring', 'Hi Sam, are two cameras free from March 8 to March 21? We would pick them up the evening before.'],
			[30, 'Coastal Mutual <papers@coastal.example>', 'Your certificate for Harbor Light Films', 'The new certificate is attached. It runs for a year.'],
			[20, 'Kim Ito <kim@ito.example>', 'Thank you!', 'Everything worked, and the wedding looks wonderful. See you in June.'],
			[5, 'Theo Marsh <theo@marshpictures.example>', 'A van and a two-camera setup?', 'Could you do the Sprinter with two cameras for a school concert on the 14th?'],
			[1, 'Maya Chen <maya@harborlight.example>', 'Re: Pickup tomorrow', 'Nine is perfect. Leo comes along to drive.']
		]) post.put(box, 'INBOX', letter({ from, to: 'sam@harbor.example', subject, text, at: ago(h), id: `${h}@made.example` }), { at: ago(h) });
		await page.goto('/admin/settings/plugins/mailbox');
		await page.locator('#ps-mailbox-own_servers').fill(`127.0.0.1:${post.imapPort} plain\n127.0.0.1:${post.smtpPort} plain`);
		await page.getByRole('button', { name: 'Save Mailboxes settings' }).click();
		await page.waitForLoadState('networkidle');
		await page.goto('/admin/p/mailbox', { waitUntil: 'networkidle' });
		await page.getByLabel('Your email address').fill('sam@harbor.example');
		await page.getByLabel('Password', { exact: true }).fill('made-up');
		await page.locator('summary', { hasText: 'Mail servers and user name' }).click();
		await page.getByLabel(/^Incoming mail/).fill(`127.0.0.1:${post.imapPort}`);
		await page.getByLabel(/^Outgoing mail/).fill(`127.0.0.1:${post.smtpPort}`);
		await page.getByRole('button', { name: 'Connect', exact: true }).click();
		for (let i = 0; i < 20 && (await page.locator('.mails li').count()) < 5; i++) {
			await page.waitForTimeout(1000);
			await page.goto('/admin/p/mailbox');
		}
	});

	await step('a webhook endpoint', async () => {
		await page.goto('/admin/p/webhooks');
		if (!(await pageHas(page, 'No endpoints yet.'))) return;
		const form = page.locator('form[id^="f-add"]');
		await form.getByLabel('Address to post to').fill('https://hooks.example.org/cinecheck');
		await form.getByLabel('Every event').uncheck();
		for (const ev of ['booking.created', 'gear.out', 'gear.in', 'invoice.paid']) await form.locator(`input[name="ev_${ev}"]`).check();
		await form.getByRole('button', { name: 'Add the endpoint' }).click();
		await page.waitForLoadState('networkidle');
	});

	await step('a suggested week, accepted', async () => {
		await page.goto('/admin/p/staffing/schedule');
		if (!(await pageHas(page, 'No shifts yet.'))) return;
		await page.goto('/admin/p/staffing/schedule?suggest=1');
		const accept = page.getByRole('button', { name: /^Accept all/ });
		if (await accept.count()) {
			await accept.click();
			await page.waitForLoadState('networkidle');
		}
	});
}

// ---------------- Pictures of each plugin ----------------
// The two servers side by side, each in its own window.
await Promise.all(Object.keys(sessions).map(async (where) => {
	for (const [id, , on, path] of PLUGINS) {
		if (on !== where || !want(id)) continue;
		const { page } = sessions[where];
		if (path === 'settings') await page.goto(`/admin/settings/plugins/${id}`);
		else await page.goto(path);
		// With email set up, as it is when somebody writes to a group; off again after, so no other page tries to send.
		const mail = async (way) => {
			await page.goto('/admin/settings/email');
			await page.locator(`input[name="via"][value="${way}"]`).check({ force: true });
			if (way === 'smtp') {
				await page.locator('input[name="from"]').fill('Equipment room <gear@example.org>');
				await page.locator('input[name="smtp_host"]').fill('mail.example.org');
			}
			await page.locator('input[name="via"]').first().evaluate((x) => x.form.requestSubmit());
			await page.waitForLoadState('networkidle');
		};
		if (id === 'group-email') {
			await mail('smtp');
			await page.goto(path);
		}
		// An administrator's own production is approved at once: open the list it is on, below the form. Reminders: the words
		// of one. Walk-ins: today's list, below the form, on a phone.
		const fold = { productions: ['Every production', 360], reminders: ['Due back soon', 90] }[id];
		await shot(page, id, async () => {
			if (fold) await page.evaluate(([title, above]) => {
				const d = [...document.querySelectorAll('main details')].find((x) => x.querySelector('summary')?.textContent?.includes(title));
				if (!d) return;
				d.open = true;
				window.scrollTo(0, d.getBoundingClientRect().top + window.scrollY - above);
			}, fold);
			// From the first day with something on it.
			if (id === 'calendar') await page.evaluate(() => {
				const box = document.querySelector('main table')?.parentElement?.closest('section, article, div');
				if (box) window.scrollTo(0, box.getBoundingClientRect().top + window.scrollY - (innerWidth < 600 ? 116 : 12));
			});
		});
		if (id === 'group-email') await mail('off');
	}
}));

// ---------------- Core screens ----------------
{
	const school = sessions.school.page;
	const rental = sessions.rental.page;
	if (want('core-checkin')) {
		// A pair of headphones for Leo, from now until tomorrow, scanned out and back in, so the page shows a result.
		// (A booking each run; once back it leaves the counter screen, and only the calendar lists it.)
		const day = await days(rental);
		await rental.getByLabel('Return').fill(day(1, '17:00'));
		await rental.getByLabel('Return').blur();
		await pickPerson(rental, 'Leo Grant');
		await rental.getByLabel('Headphones', { exact: true }).fill('1');
		await rental.getByRole('button', { name: 'Book it' }).click();
		await rental.waitForURL(/\/bookings\/\d+/);
		const booking = rental.url().replace(/\?.*$/, '');
		let code;
		for (const c of await codes(rental, 'Headphones')) {
			await rental.goto(booking);
			await rental.getByLabel('Scan an item or kit label').fill(c);
			await rental.getByLabel('Scan an item or kit label').press('Enter');
			await rental.locator('[data-result]').waitFor();
			if ((await rental.locator('[data-result]').getAttribute('data-result')) === 'ok') {
				code = c;
				break;
			}
		}
		await rental.goto('/admin/checkin');
		if (code) {
			await rental.getByLabel('Scan an item coming back').fill(code);
			await rental.getByLabel('Scan an item coming back').press('Enter');
			await rental.locator('[data-result]').waitFor();
		}
		await shot(rental, 'core-checkin');
	}
	for (const [name, page, path] of [
		['core-who', rental, '/admin/who'],
		['core-labels', school, '/admin/labels'],
		['core-label-design', school, '/admin/labels/design?format=sheet30&design=look:classic'],
		['core-sheets', school, '/admin/sheets'],
		['core-settings', school, '/admin/settings'],
		['core-borrowers', rental, '/admin/borrowers']
	]) {
		if (!want(name)) continue;
		await page.goto(path);
		await shot(page, name);
	}
	if (want('core-pictures')) {
		// Made-up sites: nothing answers there, so the pictures stay on their way.
		await rental.goto('/admin/settings/pictures');
		if (await pageHas(rental, 'No sites yet')) {
			await rental.goto('/admin/sheets?sheet=models');
			await rental.waitForLoadState('networkidle');
			await rental.locator('input[type=file]').first().setInputFiles({ name: 'models.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Image URL\nCamcorder,https://images.harbor-rentals.example/camcorder.jpg\nTripod,https://images.harbor-rentals.example/tripod.jpg\nHeadphones,https://photos.old-program.example/71.jpg\n') });
			await rental.getByRole('button', { name: 'Check it' }).click();
			await rental.getByRole('checkbox', { name: /harbor-rentals/ }).check();
			await rental.getByRole('button', { name: 'Allow the ticked sites' }).click();
			await rental.getByText('photos.old-program.example isn’t an allowed site yet').waitFor();
			await shot(rental, 'core-picture-check');
			await rental.getByRole('button', { name: /^Apply/ }).first().click();
			await rental.waitForURL(/done=/);
			await rental.goto('/admin/settings/pictures');
		}
		await shot(rental, 'core-pictures');
	}
	if (want('core-model')) {
		await rental.goto('/admin/models');
		await rental.getByRole('link', { name: 'Camcorder', exact: true }).first().click();
		await rental.waitForURL(/\/models\/\d+/);
		await shot(rental, 'core-model');
	}
	if (want('incident-photos')) {
		await step('incident photos', async () => {
			await school.goto('/admin/p/incidents');
			await school.getByRole('row', { name: /Tripod/ }).getByRole('link').first().click();
			await school.waitForURL(/\/p\/incidents\/incident\?id=\d+/);
			await shot(school, 'incident-photos');
		});
	}
	if (want('core-rules')) {
		await step('rules', async () => {
			await school.goto('/admin/settings/rules');
			const longest = school.locator('section', { has: school.locator('#rule-longest') });
			if (!(await longest.getByText(/^Category: Cameras/).count())) {
				await longest.getByLabel('Default (days)').fill('3');
				await longest.getByRole('button', { name: 'Save longest checkout' }).click();
				await school.waitForLoadState('networkidle');
				await longest.locator('summary', { hasText: 'Add an exception' }).click();
				await longest.locator('select[name="for"]').selectOption({ label: 'Cameras' });
				await longest.getByLabel('Exception (days)').fill('1');
				await longest.getByRole('button', { name: 'Add an exception to longest checkout' }).click();
				await school.waitForLoadState('networkidle');
			}
			// Opened again, so nothing the exception's answer redraws clears what is chosen here.
			await school.goto('/admin/settings/rules', { waitUntil: 'networkidle' });
			const tryBox = school.locator('section', { has: school.locator('#try-h') });
			const sel = tryBox.getByLabel('Student', { exact: true });
			const ada = (await sel.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'));
			await sel.selectOption({ label: ada });
			await tryBox.getByLabel('Gear', { exact: true }).selectOption({ label: 'Camcorder' });
			const day = (d) => { const x = new Date(Date.now() + d * 86_400_000); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T10:00`; };
			await tryBox.getByLabel('Pickup', { exact: true }).fill(day(1));
			await tryBox.getByLabel('Return', { exact: true }).fill(day(3));
			await tryBox.getByRole('button', { name: 'Try it' }).click();
			await tryBox.getByText('It would be refused.').waitFor();
			// On a phone the answer is a screen below the form.
			await shot(school, 'core-rules', () => school.evaluate(() => {
				const from = innerWidth < 600 ? [...document.querySelectorAll('strong')].find((s) => s.textContent.startsWith('It would be refused')) : document.querySelector('#try-h');
				window.scrollTo(0, from.getBoundingClientRect().top + window.scrollY - 86);
			}));
		});
	}
	if (want('core-picture-search')) {
		await step('picture search', async () => {
			const samples = ['mirrorless-camera', 'camcorder', 'action-camera', 'cinema-camera-body'];
			const sites = ['photo-store.example', 'maker.example', 'camera-reviews.example', 'rental-house.example'];
			const stub = createServer((req, res) => {
				const u = new URL(req.url, 'http://x');
				const name = samples.find((n) => u.pathname === `/${n}.jpg`);
				if (name) return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(`src/lib/samples/gear/${name}.jpg`));
				if (!u.pathname.startsWith('/brave/')) return res.writeHead(404).end();
				const results = samples.map((n, i) => ({ title: `${n.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())} (drawn sample)`, url: `https://${sites[i]}/${n}`, thumbnail: { src: `http://127.0.0.1:4499/${n}.jpg` }, properties: { url: `http://127.0.0.1:4499/${n}.jpg`, width: 960, height: 720 } }));
				res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results }));
			});
			await new Promise((r) => stub.listen(4499, '127.0.0.1', r));
			try {
				await school.goto('/admin/settings/plugins');
				const on = school.getByRole('button', { name: 'Install Picture search', exact: true });
				if (await on.count()) {
					await on.click();
					await school.waitForURL(/picture-search/);
				}
				await school.goto('/admin/settings/plugins/picture-search');
				await school.getByLabel('API key for Brave', { exact: true }).fill('made-up-for-the-picture');
				await school.getByRole('button', { name: /^Save/ }).click();
				await school.getByText('settings saved').waitFor();
				await school.goto('/admin/models');
				await school.getByRole('link', { name: 'Mirrorless camera', exact: true }).first().click();
				await school.waitForURL(/\/models\/\d+/);
				await school.getByLabel('Look for').fill('camera');
				await school.getByRole('button', { name: 'Search Brave' }).click();
				await school.getByRole('list', { name: 'Pictures found for camera' }).waitFor();
				await shot(school, 'core-picture-search', () => school.evaluate(() => window.scrollTo(0, document.querySelector('#web-h').getBoundingClientRect().top + window.scrollY - 80)));
			} finally {
				stub.close();
			}
		});
	}
}
for (const s of Object.values(sessions)) await s.ctx.close();

// The setup page of a server nobody has set up yet.
if (FRESH && want('core-setup')) {
	const ctx = await browser.newContext({ ...VIEW, baseURL: FRESH });
	const page = await ctx.newPage();
	await page.goto('/admin/setup');
	await shot(page, 'core-setup');
	await ctx.close();
}

await browser.close();
await post.stop();
await Promise.all(shrinking);
console.log(`${made.length} pictures in ${out}`);
