// After seed-demo.mjs: installs the department plugins, Kiosks and Dashboards, and gives each something to show (not
// a test): a lab with Ada checked in, a room, an open shift, and a "Camera basics" certification the mirrorless
// cameras need, held by Ada.
// It leaves out the two agreements: once they are on, every scan waits for a signature, and the scripts that take pictures scan.
// Usage: node scripts/seed-plugins.mjs <base url>
import { chromium } from '@playwright/test';
const B = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage();
await p.goto(B + '/admin/signin');
await p.getByLabel('Email').fill('teacher@example.org');
await p.getByLabel('Password').fill('correct horse battery');
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/admin/signin'));

const names = ['Room bookings', 'Productions', 'Lab check in and out', 'Time tracking', 'Reports and dashboards', 'Insights', 'Kiosks', 'Quick checkout', 'Walk-in checkout', 'Equipment handoff', 'Training and certifications'];
for (const n of names) {
	await p.goto(B + '/admin/settings/plugins');
	const btn = p.getByRole('button', { name: `Install ${n}`, exact: true });
	if (await btn.count()) {
		await btn.click();
		await p.getByText(`${n} is installed.`).waitFor();
	}
}

// A lab with three rules, and Ada checked in.
await p.goto(B + '/admin/p/lab-checkin');
await p.getByRole('link', { name: 'Add a lab' }).click();
await p.getByLabel('Name', { exact: true }).fill('Edit lab');
await p.getByRole('button', { name: 'Add the lab' }).click();
await p.waitForURL(/manage\?lab=\d+/);
for (const [icon, title, line] of [
	['Food and drink', 'No food or drink', 'Keep the keyboards and desks clean.'],
	['Clean up', 'Log out when you leave', 'Your projects stay on the shared drive.'],
	['Quiet', 'Use headphones', 'Other people are editing too.']
]) {
	const opt = p.getByLabel('Icon').locator('option', { hasText: icon });
	if (await opt.count()) await p.getByLabel('Icon').selectOption({ label: icon });
	await p.getByLabel('Title', { exact: true }).fill(title);
	await p.locator('#rule-text').fill(line);
	await p.getByRole('button', { name: 'Add the rule' }).click();
	await p.getByText(`Added “${title}”.`).waitFor();
}
const lab = /lab=(\d+)/.exec(p.url())[1];
await p.goto(`${B}/p/lab-checkin/kiosk?lab=${lab}`);
await p.getByLabel('Type your name').fill('Ada');
await p.getByRole('button', { name: 'Find my name' }).click();
await p.getByLabel('Your name', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
await p.getByLabel(/I agree/).check();
await p.getByRole('button', { name: 'Check in' }).click();
await p.getByText(/Welcome,/).waitFor();

// A room, and a request for it.
await p.goto(B + '/admin/p/rooms/manage');
const roomName = p.getByLabel('Name', { exact: true });
if (await roomName.count()) {
	await roomName.fill('Studio A');
	await p.getByRole('button', { name: 'Add it' }).click();
	await p.waitForLoadState();
}

// Clock in, so Time tracking has an open shift.
await p.goto(B + '/admin/p/time-tracking');
const clockIn = p.getByRole('button', { name: 'Clock in' });
if (await clockIn.count()) await clockIn.click();

// A certification the mirrorless cameras need, held by Ada.
await p.goto(B + '/admin/p/certifications');
const add = p.locator('#add');
await add.getByLabel('Name').fill('Camera basics');
await add.getByLabel('Valid for (months)').fill('12');
await add.getByRole('button', { name: 'Add the certification' }).click();
await p.getByRole('status').filter({ hasText: 'Added Camera basics.' }).waitFor();
// The gear that needs it says so on its own page.
await p.goto(B + '/admin/models');
await p.getByRole('link', { name: 'Mirrorless camera', exact: true }).first().click();
await p.waitForURL(/\/models\/\d+/);
await p.getByLabel('Needs: Camera basics').check();
await p.getByLabel('Needs: Camera basics').locator('xpath=ancestor::form').getByRole('button', { name: /^Save/ }).click();
await p.getByText('Saved.').first().waitFor();
// And who holds it, on theirs.
await p.goto(B + '/admin/borrowers');
await p.getByRole('link', { name: 'Ada Park', exact: true }).first().click();
const given = p.locator('details', { hasText: 'Grant a certification' });
if (!(await given.evaluate((d) => d.open))) await given.locator('summary').click();
const grant = given.locator('form');
const cert = grant.getByLabel('Certification');
await cert.selectOption({ label: (await cert.locator('option').allTextContents()).find((o) => o.startsWith('Camera basics')) });
await grant.getByLabel('Note').fill('Passed the camera workshop');
await grant.getByRole('button', { name: 'Grant it' }).click();
await p.getByRole('status').filter({ hasText: /Granted Camera basics/ }).waitFor();

console.log(JSON.stringify({ lab }));
await b.close();
