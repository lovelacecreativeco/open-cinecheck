// Brings a fresh server to a realistic state for screenshots (not a test).
// Usage: node scripts/seed-demo.mjs <base url>
// Runs the setup wizard (High school template), imports the fixture CSV, prints the labels, adds two made-up borrowers,
// books two camcorders to Ada Park and scans one out. Prints the booking URL, the code that went out and the next one.
import { chromium } from '@playwright/test';
const B = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage();
await p.goto(B + '/admin/setup');
await p.getByLabel('Program name').fill('Northside High Media');
await p.getByLabel(/High school media program/).check();
await p.getByLabel('Your name').fill('Sam Rivera');
await p.getByLabel('Email').fill('teacher@example.org');
await p.getByLabel('Password').fill('correct horse battery');
await p.getByRole('button', { name: 'Create my program' }).click();
await p.waitForURL(/welcome/);
await p.goto(B + '/admin/import');
await p.getByLabel('CSV file').setInputFiles('tests/fixtures/high-school-gear.csv');
await p.getByRole('button', { name: 'Check it' }).click();
await p.getByRole('button', { name: /^Import \d+ items$/ }).click();
await p.getByText('Imported.').waitFor();
// The drawn sample pictures, so the gear list, bookings and kiosk show what each model is.
await p.goto(B + '/admin/models');
await p.getByRole('button', { name: 'Add the sample pictures' }).click();
await p.getByText(/Added \d+ sample pictures?\./).waitFor();
// Print the labels (as the teacher would), so Today's "Print QR labels" step is done.
const pdf = await p.request.get(B + '/admin/labels.pdf?format=sheet30');
if (!pdf.ok()) throw new Error('labels.pdf ' + pdf.status());
for (const n of ['Ada Park', 'Ben Ortiz']) {
	await p.goto(B + '/admin/borrowers/new');
	await p.getByLabel('Name').fill(n);
	await p.getByLabel('Class or group').fill('Video 1');
	await p.getByRole('button', { name: 'Add', exact: true }).click();
	await p.waitForURL(/created/);
}
await p.goto(B + '/admin/bookings/new');
const sel = p.getByLabel('Student');
const val = await sel.locator('option', { hasText: 'Ada Park' }).first().getAttribute('value');
await sel.selectOption(val);
await p.getByLabel('Camcorder').fill('2');
await p.getByRole('button', { name: 'Book it', exact: true }).click();
await p.waitForURL(/created/);
const url = p.url().replace(/\?.*/, '');
const html = await (await p.request.get(B + '/admin/items?q=Camcorder')).text();
// Loose camcorders only: an item inside a kit goes out with its kit's label.
const codes = html.split('<tr').filter((r) => /Camcorder/.test(r) && !/Camera kit/.test(r)).map((r) => /class="code[^"]*"[^>]*>([0-9A-Z]{6})</.exec(r)?.[1]).filter(Boolean);
await p.goto(url);
await p.keyboard.type(codes[0]);
await p.keyboard.press('Enter');
await p.locator('[data-result]').waitFor();
console.log(JSON.stringify({ booking: url.replace(B, ""), code: codes[0], next: codes[1] }));
await b.close();
