// Brings a fresh, empty server to a rental house for screenshots and a first look (not a test).
// Usage: node scripts/seed-rental.mjs <base url>
// Runs the setup wizard (Rental house template), imports the sample gear, installs Pricing and invoices, CRM, Terms,
// Staffing schedule, Storefront, Kiosks, Counter screen and Calendar, puts day rates on the gear, adds a company with
// a contact and a "Production house 15%" price list, books five rentals for four customers and scans some gear out,
// issues one invoice billed to the company with the damage waiver on it, puts gear on the shop, makes a "Front
// counter" kiosk (Rent gear, Find my booking) and asks Staffing for a week. Prints where to look.
import { chromium } from '@playwright/test';
const B = process.argv[2];
if (!B) throw new Error('Usage: node scripts/seed-rental.mjs <base url>');
const b = await chromium.launch();
const p = await b.newPage();
p.setDefaultTimeout(15000);

await p.goto(B + '/admin/setup');
await p.getByRole('radio', { name: /Rental house/ }).check();
// This script makes its own sample, so the wizard's one is left off.
const sample = p.getByLabel(/Start with sample gear/);
if (await sample.count()) await sample.uncheck();
await p.getByLabel(/^(Shop|Program) name$/).fill('Harbor Rentals');
await p.getByLabel('Your name').fill('Sam Rivera');
await p.getByLabel('Email').fill('owner@example.org');
await p.getByLabel('Password').fill('correct horse battery');
await p.getByRole('button', { name: /^Create my/ }).click();
await p.waitForURL(/welcome/);

await p.goto(B + '/admin/import');
await p.getByLabel('CSV file').setInputFiles('tests/fixtures/high-school-gear.csv');
await p.getByRole('button', { name: 'Check it' }).click();
await p.getByRole('button', { name: /^Import \d+ items$/ }).click();
await p.getByText('Imported.').waitFor();

for (const n of ['Pricing and invoices', 'CRM', 'Terms', 'Staffing schedule', 'Storefront', 'Kiosks', 'Counter screen', 'Calendar']) {
	await p.goto(B + '/admin/settings/plugins');
	const btn = p.getByRole('button', { name: `Install ${n}`, exact: true });
	if (await btn.count()) {
		await btn.click();
		await p.getByText(`${n} is installed.`).waitFor();
	}
}

// The drawn sample pictures for the imported gear, so lists, bookings, the shop and the kiosk show what each model is.
await p.goto(B + '/admin/models');
await p.getByRole('button', { name: 'Add the sample pictures' }).click();
await p.getByText(/Added \d+ sample pictures?\./).waitFor();

// Print the labels (as the owner would), so Today's "Print QR labels" step is done.
const labels = await p.request.get(B + '/admin/labels.pdf?format=sheet30');
if (!labels.ok()) throw new Error('labels.pdf ' + labels.status());

// Day rates and values if lost on the gear.
for (const [model, rate, value] of [
	['Camcorder', '45.00', '1200.00'], ['Tripod', '12.50', '180.00'], ['Mirrorless camera', '85.00', '2400.00'],
	['Action camera', '25.00', '400.00'], ['Gimbal stabilizer', '40.00', '650.00'], ['Slider', '35.00', '500.00'],
	['Shotgun microphone', '20.00', '350.00'], ['Wireless lavalier kit', '30.00', '600.00'], ['Handheld recorder', '15.00', '250.00'],
	['LED light panel', '30.00', '450.00'], ['Light stand', '8.00', '90.00'], ['Boom pole', '10.00', '150.00'],
	['Monopod', '6.00', '80.00'], ['Reflector 5-in-1', '5.00', '40.00'], ['Headphones', '4.00', '60.00'],
	['XLR cable 25 ft', '2.00', '25.00'], ['SD card 64 GB', '3.00', '20.00'], ['Camera battery', '5.00', '70.00'],
	['Battery charger', '4.00', '50.00'], ['Green screen backdrop', '20.00', '180.00']
]) {
	await p.goto(B + '/admin/models');
	await p.getByRole('link', { name: model, exact: true }).first().click();
	await p.getByLabel(/^Day rate/).fill(rate);
	const lost = p.getByLabel(/^Value if lost/);
	if (await lost.count()) await lost.fill(value);
	await p.getByRole('button', { name: 'Save', exact: true }).click();
	await p.getByText('$' + rate).first().waitFor();
}

// Where it lives, in the order to walk it, so a pull list says where to go.
for (const [place, ...models] of [
	['Cage, shelf 1', 'Camcorder', 'Mirrorless camera', 'Action camera'], ['Cage, shelf 2', 'Shotgun microphone', 'Wireless lavalier kit', 'Handheld recorder'],
	['Cage, shelf 3', 'LED light panel', 'Gimbal stabilizer', 'Slider'], ['Grip room, left wall', 'Tripod', 'Light stand', 'Boom pole', 'Monopod']
]) for (const model of models) {
	await p.goto(B + '/admin/items?q=' + encodeURIComponent(model));
	for (const tick of await p.locator('input[form="bulk"][name="ids"]').all()) await tick.evaluate((e) => { e.checked = true; });
	const moved = await p.evaluate(async (place) => {
		const f = new FormData();
		for (const e of document.querySelectorAll('input[form="bulk"][name="ids"]:checked')) f.append('ids', e.value);
		f.set('location', place);
		return (await fetch('/admin/items?/bulk', { method: 'POST', body: f, headers: { accept: 'application/json' } })).json();
	}, place);
	if (moved.type !== 'success') throw new Error(`${model} did not move to ${place}: ${JSON.stringify(moved)}`);
}

// And the kits', each rented as one thing.
await p.goto(B + '/admin/kits/models');
for (const href of await p.locator('td.lead a[href^="/admin/kits/models/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
	await p.goto(B + href);
	await p.getByLabel(/^Day rate/).fill('95.00');
	await p.getByRole('button', { name: 'Save', exact: true }).first().click();
	await p.getByText('$95.00').first().waitFor();
}

// Four customers.
for (const n of ['Ada Park', 'Ben Ortiz', 'Maya Chen', 'Leo Grant']) {
	await p.goto(B + '/admin/borrowers/new');
	await p.getByLabel('Name').fill(n);
	const group = p.getByLabel(/group/i).first();
	if (await group.count()) await group.fill('Productions');
	await p.getByRole('button', { name: 'Add', exact: true }).click();
	await p.waitForURL(/created/);
}

// A company, with Ada as its producer.
await p.goto(B + '/admin/p/crm');
await p.getByRole('link', { name: 'Add a company' }).click();
await p.getByLabel('Company name').fill('Harbor Light Films');
await p.getByLabel(/^Billing address/).fill('12 Harbor St\nPort Ellis CA 90000');
await p.getByLabel(/^Tax ID/).fill('12-3456789');
await p.getByLabel(/^Email/).fill('billing@harborlight.example');
await p.getByRole('button', { name: 'Add the company' }).click();
await p.waitForURL(/\/p\/crm\/company\?id=\d+/);
const company = p.url().replace(/&saved=.*$/, '');
await p.getByRole('link', { name: 'Add a person at Harbor Light Films' }).click();
await p.getByLabel('Name', { exact: true }).fill('Ada Park');
await p.getByLabel(/^Role or title/).fill('Producer');
const who = p.locator('select[name="borrower"]');
const ada = (await who.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'));
if (ada) await who.selectOption({ label: ada });
await p.getByRole('button', { name: 'Add the contact' }).click();
await p.waitForURL(/\/p\/crm\/contact\?id=\d+/);

// A damage waiver of 10% (Pricing's settings), and a price list given to the company.
await p.goto(B + '/admin/settings/plugins/pricing');
const waiver = p.locator('#ps-pricing-waiver_pct');
await waiver.fill('10');
await p.locator('#ps-pricing-tax_pct').fill('9.5');
await p.locator('#ps-pricing-contact').fill('hello@harbor-rentals.example');
await p.getByRole('button', { name: 'Save Pricing and invoices settings' }).click();
await p.getByText(/settings saved/).first().waitFor();
await p.goto(B + '/admin/p/pricing/price-lists');
const make = p.locator('details').filter({ has: p.locator('summary', { hasText: 'Make a price list' }) }).first();
if ((await make.getAttribute('open')) === null) await make.locator('summary').first().click();
await p.getByLabel('Name', { exact: true }).fill('Production house 15%');
await p.getByLabel('Percent off the day rates').fill('15');
await p.getByRole('button', { name: 'Make the price list' }).click();
await p.waitForURL(/\/p\/pricing\/price-lists\?id=\d+/);
await p.goto(company);
await p.getByRole('link', { name: 'Give it a price list' }).click();
const forCompany = p.locator('form:has(input[name="holder"][value="company"])');
await forCompany.getByLabel('Price list (optional)', { exact: true }).selectOption({ label: 'Production house 15%' });
await forCompany.getByRole('button', { name: 'Save' }).click();
await p.getByText('Saved. New invoices and quotes for them are priced with it.').waitFor();

// Five rentals: three picked up today (one already out), one out and due back tonight, one tomorrow.
// Times are the program's own, from the date the booking form starts on.
await p.goto(B + '/admin/bookings/new');
const today = (await p.getByLabel('Pickup').inputValue()).slice(0, 10);
const day = (n, time) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) + 'T' + time;
// Due back tonight, whatever hour this runs at: a return that has passed is refused.
const tonight = new Date().getHours() < 17 ? '18:00' : '23:45';
const bookings = [];
for (const [who, lines, from, to] of [
	['Ada Park', [['Camcorder', '2'], ['Shotgun microphone', '1'], ['Handheld recorder', '1'], ['LED light panel', '1'], ['Light stand', '2']], day(0, '09:00'), day(1, '17:00')],
	['Ada Park', [['Tripod', '2']], day(0, '10:30'), day(2, '17:00')],
	['Ben Ortiz', [['Camcorder', '1'], ['Shotgun microphone', '1'], ['Boom pole', '1']], day(0, '14:00'), day(3, '12:00')],
	['Maya Chen', [['Mirrorless camera', '1'], ['LED light panel', '2'], ['Light stand', '2']], day(0, '08:00'), day(0, tonight)],
	['Leo Grant', [['Gimbal stabilizer', '1'], ['Wireless lavalier kit', '1']], day(1, '09:30'), day(4, '17:00')]
]) {
	await p.goto(B + '/admin/bookings/new');
	await p.getByLabel('Pickup').fill(from);
	await p.getByLabel('Return').fill(to);
	await p.getByLabel('Return').blur();
	const sel = p.locator('select[name="borrower"]');
	const opt = (await sel.locator('option').allTextContents()).find((o) => o.startsWith(who));
	await sel.selectOption({ label: opt });
	for (const [model, qty] of lines) await p.getByLabel(model, { exact: true }).fill(qty);
	await p.getByRole('button', { name: 'Book it', exact: true }).click();
	await p.waitForURL(/\/bookings\/\d+/);
	bookings.push(p.url().replace(/\?.*/, ''));
}

/** Scan the first free label of a model out on a booking. */
async function scanOut(booking, model) {
	const html = await (await p.request.get(B + '/admin/items?q=' + encodeURIComponent(model))).text();
	const codes = html.split('<tr').filter((r) => r.includes(model) && !/Camera kit/.test(r)).map((r) => /class="code"[^>]*>([0-9A-Z]{6})</.exec(r)?.[1]).filter(Boolean);
	for (const code of codes) {
		await p.goto(booking);
		await p.getByLabel('Scan an item or kit label').fill(code);
		await p.getByLabel('Scan an item or kit label').press('Enter');
		const result = p.locator('[data-result]');
		await result.waitFor();
		if ((await result.getAttribute('data-result')) === 'ok') return code;
	}
	throw new Error(`No ${model} was free to scan out`);
}

// At the counter: most of Ada's first rental goes out, so its invoice says which pieces, and Maya's camera and lights.
for (const model of ['Camcorder', 'Shotgun microphone', 'Handheld recorder', 'LED light panel']) await scanOut(bookings[0], model);
await scanOut(bookings[3], 'Mirrorless camera');
await scanOut(bookings[3], 'LED light panel');
await scanOut(bookings[3], 'LED light panel');

// An invoice for the first rental, billed to the company, issued and left unpaid.
await p.goto(bookings[0]);
await p.getByRole('link', { name: 'Make an invoice' }).click();
await p.getByRole('button', { name: 'Make an invoice' }).click();
await p.waitForURL(/\/p\/pricing\/invoice\?id=\d+/);
const billInstead = p.getByRole('link', { name: 'Bill Harbor Light Films instead' });
if (await billInstead.count()) {
	await billInstead.click();
	await p.getByRole('button', { name: 'Save who it is billed to' }).click();
	await p.waitForURL(/\/p\/pricing\/invoice\?id=\d+/);
}
const fold = p.locator('details').filter({ has: p.locator('summary', { hasText: 'Damage waiver' }) }).first();
if ((await fold.getAttribute('open')) === null) await fold.locator('summary').first().click();
await p.getByRole('button', { name: 'Add the damage waiver' }).click();
await p.getByText(/Damage waiver \(10% of the rental/).first().waitFor();
await p.getByRole('button', { name: /^Issue (and email )?it/ }).click();
await p.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).waitFor();
const invoice = p.url().replace(/&.*$/, '');


// The shop: its name, and six models on it.
await p.goto(B + '/admin/settings/plugins/storefront');
const shop = p.locator('#plugin-storefront');
await shop.getByLabel('Company name on the shop').fill('Harbor Rentals');
await shop.getByLabel('Tagline').fill('Cameras, grip and sound for crews in Port Ellis');
await shop.getByLabel('About the company').fill('We rent cameras, tripods and sound kits to local crews and students.');
await shop.getByLabel('How customers reach you').fill('hello@harbor-rentals.example');
await shop.getByRole('button', { name: 'Save Storefront settings' }).click();
await p.getByText('Storefront: settings saved.').waitFor();
for (const [model, text] of [
	['Camcorder', 'A compact HD camcorder with a battery, charger and a 64 GB card.'],
	['Mirrorless camera', 'A full-frame mirrorless body with two batteries and a 128 GB card.'],
	['Tripod', 'A fluid-head tripod for cameras up to 8 kg, with a quick-release plate.'],
	['Shotgun microphone', 'A short shotgun microphone with a shock mount and windscreen.'],
	['LED light panel', 'A bi-color LED panel with a stand mount and a battery plate.'],
	['Gimbal stabilizer', 'A three-axis gimbal for mirrorless cameras, with a quick-release plate.']
]) {
	await p.goto(B + '/admin/p/storefront');
	const add = p.locator('form#add');
	// Once something is on the shop, the form lies in a fold.
	await add.evaluate((f) => { for (let d = f.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true; });
	await add.getByLabel('Gear', { exact: true }).selectOption({ label: model });
	const desc = add.getByLabel('Description for customers');
	if (await desc.count()) await desc.fill(text);
	await add.getByRole('button', { name: 'Put it on the shop' }).click();
	await p.getByText('It’s on the shop.').waitFor();
}

// A kiosk for the front counter: Rent gear and Find my booking.
await p.goto(B + '/admin/p/kiosks');
await p.locator('form#add').getByLabel('Name').fill('Front counter');
await p.getByRole('button', { name: 'Add the kiosk' }).click();
await p.waitForURL(/\/p\/kiosks\/setup\?k=\d+/);
const kiosk = new URL(p.url()).searchParams.get('k');
await p.getByRole('group', { name: /^Rent gear/ }).getByLabel('Show on this kiosk').check();
await p.getByRole('group', { name: /^Find my booking/ }).getByLabel('Show on this kiosk').check();
await p.getByRole('button', { name: 'Save the choices' }).click();
await p.getByText('Saved. The start screen shows 2 choices.').waitFor();

// A week: Sam can work weekdays 9 to 5, the counter needs one person Monday to Friday 9 to 5.
await p.goto(B + '/admin/p/staffing/availability');
for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
	for (const t of ['9:00 am', '9:30 am', '10:00 am', '10:30 am', '11:00 am', '11:30 am', '12:00 pm', '12:30 pm', '1:00 pm', '1:30 pm', '2:00 pm', '2:30 pm', '3:00 pm', '3:30 pm', '4:00 pm', '4:30 pm']) {
		const box = p.getByLabel(`${d} ${t}`, { exact: true });
		if (await box.count()) await box.check();
	}
const wish = p.getByLabel(/Hours you.d like a week/);
if (await wish.count()) await wish.fill('20');
await p.getByRole('button', { name: 'Save my availability' }).first().click();
await p.goto(B + '/admin/p/staffing/schedule');
for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
	const fold = p.locator('summary', { hasText: 'Add a need' }).first();
	if (await fold.count()) await fold.evaluate((s) => s.parentElement.setAttribute('open', ''));
	const need = p.locator('form#add-need-form');
	await need.getByLabel('Where').selectOption({ label: 'The counter' });
	await need.getByLabel('Day').selectOption({ label: day });
	await need.getByLabel('From').selectOption({ label: '9:00 am' });
	await need.getByLabel('Until').selectOption({ label: '5:00 pm' });
	await need.getByRole('button', { name: 'Add the need' }).click();
	await p.getByText(`Added: The counter, ${day}`).waitFor();
}
const max = p.locator('form#max');
if (await max.count()) {
	await max.getByLabel('Who').selectOption({ label: 'Sam Rivera' });
	await max.getByLabel('Hours a week').fill('20');
	await max.getByRole('button', { name: 'Save' }).click();
}

console.log(JSON.stringify({ kiosk: `/admin/p/kiosks/open?k=${kiosk}`, shop: '/', company: company.replace(B, ''), invoice: invoice.replace(B, ''), bookings: bookings.map((u) => u.replace(B, '')), staffing: '/admin/p/staffing/schedule?suggest=1' }));
await b.close();
