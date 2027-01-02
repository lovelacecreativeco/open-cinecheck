// Tags (opencinecheck.com/docs/plugins/tags) with a made-up phone reader: put a tag on a kit and an item, write its link, tap at check-out, and
// what the link shows to staff and to a stranger. No real tag or reader takes part in any test here.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, looseCodes, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });
const TAG = '04:a2:2b:6a:11:5c:80';

/** A stand-in for the browser's NDEFReader (Chrome on Android): `touch(number, link)` holds a tag to it. */
async function phone(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, unknown>;
		// No camera, whatever this computer has: with one, the next label is asked for with the camera.
		if (navigator.mediaDevices) navigator.mediaDevices.enumerateDevices = async () => [];
		w.wrote = [];
		w.NDEFReader = class extends EventTarget {
			constructor() { super(); w.reader = this; }
			async scan() { w.listening = true; }
			async write(m: { records: Array<{ data: string }> }) { (w.wrote as string[]).push(m.records[0].data); }
		};
		w.touch = (number: string, link = '') => (w.reader as EventTarget).dispatchEvent(Object.assign(new Event('reading'), { serialNumber: number, message: { records: link ? [{ recordType: 'url', data: new DataView(new TextEncoder().encode(link).buffer) }] : [] } }));
	});
}
const touch = (page: Page, number: string, link = '') => page.evaluate(([n, l]) => (window as unknown as { touch(n: string, l: string): void }).touch(n, l), [number, link]);
const wrote = (page: Page) => page.evaluate(() => (window as unknown as { wrote: string[] }).wrote);

async function everyLook(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label}: no sideways scroll`).toBeLessThanOrEqual(320);
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

/** The page says it hears the reader: nothing on it has to be pressed first. */
const listening = (page: Page) => expect(page.getByText('Listening. Hold the trigger')).toBeVisible();
const heard = (page: Page) => page.locator('.heard');

let code = '', second = '', itemUrl = '';

test('off, there is no trace of it: no link on an item, no button at a scan box', async ({ page }) => {
	await phone(page);
	await ready(page);
	await page.goto('/admin/import');
	await page.getByLabel('CSV file').setInputFiles({ name: 'tags.csv', mimeType: 'text/csv', buffer: Buffer.from('name,category,serial,quantity,kit\nTag test lens,Lenses,TT-1,1,\nTag test lens,Lenses,TT-2,1,\nTag test lens,Lenses,TT-3,1,\nTag light,Lighting,TT-4,1,Tag case 1\nTag light,Lighting,TT-5,1,Tag case 1\nTag stand,Lighting,TT-6,1,Tag case 1\n') });
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
	[code, second] = await looseCodes(page, 'Tag test lens', 2);
	await page.goto('/admin/scan');
	await expect(page.getByRole('button', { name: 'Tap tags' })).toHaveCount(0);
	expect((await page.request.get('/admin/p/tags')).status()).toBe(404);
});

test('a phone puts a tag on an item, one after another, and writes its link', async ({ page, baseURL }) => {
	await phone(page);
	await ready(page);
	await install(page, 'Tags (NFC and RFID)');
	await page.goto(`/g/${code}`);
	await expect(page).toHaveURL(/\/admin\/items\/\d+$/);
	itemUrl = new URL(page.url()).pathname;
	await page.getByRole('link', { name: 'Add a tag' }).click();
	await expect(page.getByText('No tag on it yet.')).toBeVisible();
	await page.getByRole('button', { name: 'Hold the phone to its tag' }).click();
	await touch(page, TAG);
	await expect(page.getByText(`The tag is on Tag test lens (${code}).`)).toBeVisible();
	await expect(page.getByText('Its link is written')).toBeVisible();
	expect(await wrote(page)).toEqual([`${baseURL}/g/${code}`]);
	await everyLook(page, 'Add a tag');

	// The next one: its label, then a tag with somebody else's words on it, which is left alone until a person says so.
	// One thing to press now: the box and the phone's own button are folded away until then.
	await expect(page.getByRole('button', { name: 'Hold the phone to its tag' })).toHaveCount(0);
	await expect(page.locator('#code')).toBeHidden();
	await page.getByRole('link', { name: 'Next: scan a label' }).click();
	await page.getByLabel('Scan the next label').fill(second);
	await page.keyboard.press('Enter');
	await expect(page.getByText(`Tag test lens (${second}) is in hand.`)).toBeVisible();
	await touch(page, '04:11:22:33:44:55:66', 'https://somebody.example/card');
	await expect(page.getByText('Something else is written on this tag')).toBeVisible();
	expect(await wrote(page)).toHaveLength(1);
	await page.getByRole('button', { name: 'Write our link over it' }).click();
	await page.waitForTimeout(1300);
	await touch(page, '04:11:22:33:44:55:66', 'https://somebody.example/card');
	await expect.poll(() => wrote(page)).toHaveLength(2);
	// The first tag never moves by itself. The phone rests once this one has its tag, until it is asked for another.
	await page.getByRole('button', { name: 'Add another tag to this' }).click();
	await page.waitForTimeout(1300);
	await touch(page, TAG);
	await expect(page.getByText(/This tag is on Tag test lens .* already\. Take it off there first/)).toBeVisible();
});

test('Tap tags at a scan box reads the tag as its label would', async ({ page }) => {
	await phone(page);
	await ready(page);
	await page.goto('/admin/scan');
	const tap = page.getByRole('button', { name: 'Tap tags' });
	await tap.click();
	await expect(page.getByRole('button', { name: 'Stop tapping' })).toHaveAttribute('aria-pressed', 'true');
	await everyLook(page, 'Scan, tapping');
	await touch(page, TAG);
	await expect(page.locator('.scan-answer').first()).toContainText(`Tag test lens (${code}) isn’t out`);
});

test('the link: a stranger learns whose it is and nothing about it; staff signing in there land on the gear', async ({ browser }) => {
	const out = await browser.newContext();
	const p = await out.newPage();
	await p.goto(`/g/${code}`);
	await expect(p.getByRole('heading', { level: 1 })).toContainText('This belongs to');
	await expect(p.locator('body')).not.toContainText('Tag test lens');
	await everyLook(p, 'Found gear');
	const known = (await p.locator('.tag-page').innerText()).replaceAll(code, 'X');
	await p.goto('/g/NOSUCH');
	expect((await p.locator('.tag-page').innerText()).replaceAll('NOSUCH', 'X')).toBe(known);
	await p.goto(`/g/${code}`);
	await p.getByRole('link', { name: 'Staff: sign in to open its page' }).click();
	await p.getByLabel('Email').fill('teacher@example.org');
	await p.getByLabel('Password').fill('correct horse battery');
	await p.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(p).toHaveURL(new RegExp(`${itemUrl}$`));
	await out.close();
});

test('RFID: hidden until a reader is chosen in the settings, then a read is sorted before anything changes', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/p/tags');
	await expect(page.getByRole('link', { name: 'Read many at once' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Say which kind in the settings' }).click();
	await page.getByLabel('RFID reader that reads many tags at once').selectOption({ label: 'It types like a keyboard' });
	await everyLook(page, 'Tags settings');
	await page.getByRole('button', { name: /^Save/ }).click();
	await expect(page.getByText('settings saved')).toBeVisible();
	await page.goto('/admin/p/tags');
	await page.getByRole('link', { name: 'Read many at once' }).click();
	await expect(page.getByLabel('Your reader')).toHaveValue('keyboard');

	// Just look: two of ours, one of nobody's.
	await page.getByRole('link', { name: 'Just look' }).click();
	await listening(page);
	await page.keyboard.type(`${TAG.replaceAll(':', '')}\n${TAG}\n${second}\nE28011700000020FAAAAAAAA\n`);
	await expect(page.locator('.count strong')).toHaveText('3');
	// Said while it reads, before anything is pressed; the raw numbers stay folded away.
	await expect(heard(page).locator('.n')).toHaveText('2');
	await expect(heard(page).getByRole('listitem').filter({ hasText: code })).toBeVisible();
	await expect(heard(page)).toContainText('1 tag not yours, or not known.');
	await expect(page.locator('#tags')).toBeHidden();
	// Another box to type in keeps its keys, and the page says it isn't hearing the reader.
	await page.getByRole('button', { name: 'Show the numbers' }).click();
	await page.getByLabel('Your reader').focus();
	await page.getByRole('button', { name: 'Press here to listen' }).click();
	await listening(page);
	await everyLook(page, 'Read many tags');
	await page.getByRole('button', { name: 'See what was read' }).click();
	await expect(page.getByRole('heading', { level: 2, name: '2 pieces of yours read.' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Not yours, or not known' })).toBeVisible();
	await everyLook(page, 'What was read');

	// This device uses another kind: kept here, and nobody else's changes.
	await page.goto('/admin/p/tags/read');
	await page.getByLabel('Your reader').selectOption('file');
	await page.reload();
	await expect(page.getByLabel('Your reader')).toHaveValue('file');
	await page.getByLabel('The list it made').setInputFiles({ name: 'read.csv', mimeType: 'text/csv', buffer: Buffer.from(`Time,EPC,RSSI\n10:02,${TAG.replaceAll(':', '')},-41\n`) });
	await expect(page.locator('.count strong')).toHaveText('1');

	// Without JavaScript: the same page, a file and a plain post.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const p = await plain.newPage();
	await p.goto('/admin/p/tags/read?way=look');
	await expect(p.getByLabel('Your reader')).toHaveValue('keyboard');
	await p.getByLabel('The list it made').setInputFiles({ name: 'read.txt', mimeType: 'text/plain', buffer: Buffer.from(`${second}\n`) });
	await p.getByRole('button', { name: 'See what was read' }).click();
	await expect(p.getByRole('heading', { level: 2, name: '1 piece of yours read.' })).toBeVisible();
	await plain.close();
});

test('RFID: a whole case out in one read, and back with one piece missing', async ({ page }) => {
	await ready(page);
	await borrowerNamed(page, 'Tess Tagger');
	const epc = (n: number) => `E28011700000020F0000${1000 + n}`;
	// Tag the case and all but one of its pieces, as a USB reader types it: label, tag, label, tag.
	await page.goto('/admin/items?q=Tag%20light');
	const lights = (await page.locator('tbody tr a.code').allInnerTexts()).map((c) => c.trim());
	await page.goto('/admin/kits');
	await page.getByRole('link', { name: 'Tag case 1' }).first().click();
	await page.getByRole('link', { name: 'Add a tag' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Tags on Tag case 1' })).toBeVisible();
	const box = page.locator('#code');
	const enter = async (what: string, says: string) => {
		await box.fill(what);
		await page.keyboard.press('Enter');
		await expect(page.locator('.answer')).toContainText(says);
	};
	await enter(epc(0), 'The tag is on Tag case 1');
	for (const [i, c] of lights.entries()) {
		await enter(c, 'is in hand');
		await enter(epc(i + 1), 'The tag is on Tag light');
	}

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Tess Tagger (Video 1)' });
	await page.getByLabel(/^Tag case/).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const url = page.url().replace(/\?.*$/, '');

	// The trigger pulled at the ordinary scan box, where the cursor is: nothing goes out, and one press opens the list with
	// what was read in it.
	await page.goto(url);
	await expect(page.locator('#code')).toBeFocused();
	await page.keyboard.type(`${epc(0)}\n${epc(1)}\n${epc(2)}\nE28011700000020F0000CAFE\n`);
	const heardHere = page.locator('.scan-answer[data-result=calm]');
	await expect(heardHere).toContainText('Nothing has changed yet');
	await expect(heardHere).toContainText('3 tags so far.');
	await expect(page.locator('.scan-answer')).toHaveCount(2);
	await everyLook(page, 'Tags read at the scan box');
	await page.goto(url);
	await expect(page.getByText('1 still to go out')).toBeVisible();
	await page.locator('#code').fill(epc(0));
	await page.keyboard.press('Enter');
	await page.getByRole('link', { name: 'See what was read' }).click();
	await expect(heard(page).locator('.title')).toHaveText('Tag case 1');
	await expect(heard(page).locator('.n')).toHaveText('0 of 3');

	// One light didn't answer: the case isn't ticked, and says which. It was said while the trigger was held, too.
	await page.goto(url);
	await page.getByRole('link', { name: 'Read tags to check out' }).click();
	await listening(page);
	await page.keyboard.type(`${epc(0)}\n${epc(1)}\n`);
	await expect(heard(page).locator('.title')).toHaveText('Tag case 1');
	await expect(heard(page).locator('.n')).toHaveText('1 of 3');
	await page.getByRole('button', { name: 'Next: check out' }).click();
	await expect(page.locator('.verdict h2')).toHaveText('Tag case 1: 1 of 3 pieces read. 1 didn’t answer, 1 to check by eye.');
	// Left for something else: the booking and the page that reads both lead back to it.
	await page.goto(url);
	await page.getByRole('link', { name: /^Open the list of 2 tags read at/ }).click();
	await expect(page.locator('.verdict')).toContainText('Nothing has changed yet.');
	await expect(page.locator('input[name=take]')).not.toBeChecked();
	await expect(page.locator('.look')).toContainText(lights[1]);
	await everyLook(page, 'A case with one not read');
	// Read again into the same list: now only the stand, which has no tag, is for the eye.
	await page.getByText('Read again', { exact: true }).click();
	await page.keyboard.type(`${epc(2)}\n`);
	await expect(heard(page).locator('.n')).toHaveText('2 of 3');
	await page.getByRole('button', { name: 'Add these' }).click();
	await expect(page.locator('.verdict h2')).toHaveText('Tag case 1: all 2 pieces with an RFID tag are here. Check 1 by eye.');
	await expect(page.locator('input[name=take]')).toBeChecked();
	await expect(page.getByText('No RFID tag, so check by eye: Tag stand')).toBeVisible();
	await page.getByRole('button', { name: 'Check out 1' }).click();
	await expect(page.getByText('Tag case 1 is checked out.')).toBeVisible();

	// Back: one light missing, the stand ticked by hand.
	await page.goto(url);
	await page.getByRole('link', { name: 'Read tags to check in' }).click();
	// This reader has worked here before: its steps are folded.
	await expect(page.getByText('Turn off anything else it adds')).toBeHidden();
	await listening(page);
	await expect(heard(page).locator('.n')).toHaveText('0 of 3');
	await page.keyboard.type(`${epc(0)}\n${epc(1)}\n`);
	await page.getByRole('button', { name: 'Next: check in' }).click();
	await expect(page.locator('.verdict h2')).toHaveText('1 of 3 pieces is here. 1 didn’t answer, 1 to check by eye.');
	await expect(page.getByRole('heading', { name: 'Not read (1)' })).toBeVisible();
	await page.getByRole('checkbox', { name: /Tag stand/ }).check();
	await everyLook(page, 'Coming back');
	await page.getByRole('button', { name: 'Check in 2' }).click();
	await expect(page.getByText('2 pieces checked in. 1 still out.')).toBeVisible();
	await page.goto(url);
	await expect(page.locator('body')).toContainText(lights[1]);
	await page.goto('/admin/scan');
	// A tag on nothing yet: put it on something from here.
	await page.locator('#code').fill('E28011700000020F0000CAFE');
	await page.keyboard.press('Enter');
	await expect(page.locator('.scan-answer').first()).toContainText('No item or kit has the tag E28011700000020F0000CAFE.');
	await expect(page.locator('.scan-answer').first()).not.toContainText('Add it on the page');
	await page.getByRole('link', { name: 'Put this tag on something' }).click();
	await expect(page.getByText('This tag waits for it:')).toBeVisible();
	await everyLook(page, 'A tag that waits for a label');
	await page.getByLabel('Scan a label').fill(second);
	await page.keyboard.press('Enter');
	await expect(page.getByText(`The tag is on Tag test lens (${second}).`)).toBeVisible();
	await page.goto('/admin/scan');
	await page.locator('#code').fill(epc(2));
	await page.keyboard.press('Enter');
	await expect(page.locator('.scan-answer[data-result=calm]').first()).toContainText('Nothing has changed yet');
	await page.locator('#code').fill(lights[1]);
	await page.keyboard.press('Enter');
	await expect(page.locator('.scan-answer[data-result=ok]')).toContainText('Tag light');
	// All of it is back: the case's own tag is good news, and leads to reading it.
	await page.locator('#code').fill(epc(0));
	await page.keyboard.press('Enter');
	const calm = page.locator('.scan-answer[data-result=calm]').first();
	await expect(calm).toContainText('On record: all 3 pieces are in. Nothing is out.');
	await everyLook(page, 'A case with nothing out');
	await calm.getByRole('link', { name: 'Read this case' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Read Tag case 1' })).toBeVisible();
	await expect(heard(page).locator('.n')).toHaveText('0 of 3');
});

test('Tag gear on a phone: the camera reads the label, then the phone reads the tag', async ({ page }) => {
	await phone(page);
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, unknown>;
		w.label = '';
		w.BarcodeDetector = class { static async getSupportedFormats() { return ['qr_code', 'code_128']; } async detect() { return w.label ? [{ rawValue: w.label }] : []; } };
		Object.defineProperty(navigator, 'mediaDevices', { value: { enumerateDevices: async () => [{ kind: 'videoinput' }], getUserMedia: async () => {
			// A picture that moves, as a camera's does.
			const c = document.createElement('canvas'), d = c.getContext('2d')!;
			setInterval(() => d.fillRect(0, 0, 9, 9), 50);
			return c.captureStream();
		} } });
	});
	await ready(page);
	await page.goto('/admin/p/tags/add');
	await page.getByRole('button', { name: 'Use camera' }).click();
	await expect(page.getByRole('dialog', { name: 'Scan with the camera' })).toBeVisible();
	await page.evaluate((c) => void ((window as unknown as { label: string }).label = c), second);
	// One label, and the camera is out of the way of the tag.
	await expect(page.getByText(`Tag test lens (${second}) is in hand.`)).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Scan with the camera' })).toBeHidden();
	await expect(page.getByRole('button', { name: 'Hold the phone to its tag' })).toBeVisible();
	await everyLook(page, 'Tag gear with a camera');
});

test('a phone on its side: the count comes to the top at the first tag, with nothing over it', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 844, height: 390 });
	await page.goto('/admin/p/tags/read?way=look');
	await listening(page);
	await expect(page.getByRole('navigation', { name: 'What the read is for' })).toBeVisible();
	const top = async () => Math.round((await heard(page).boundingBox())!.y);
	expect(await top()).toBeGreaterThan(200);
	await page.keyboard.type(`${second}\n`);
	await expect(heard(page).locator('.n')).toHaveText('1');
	await expect.poll(top).toBeLessThan(110);
	await expect(heard(page).locator('.n')).toBeInViewport({ ratio: 1 });
	await expect(heard(page).locator('.title')).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole('navigation', { name: 'What the read is for' })).toBeHidden();
	await page.getByRole('button', { name: 'Start over' }).click();
	await expect(page.getByRole('navigation', { name: 'What the read is for' })).toBeVisible();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test('Tag gear keeps up with a reader that is faster than its answers', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/p/tags/add');
	const box = page.getByLabel('Scan a label');
	await box.click();
	// Each answer takes a moment, and the reader doesn't wait for it.
	await page.route('**/p/tags/add?/read', async (r) => {
		await new Promise((go) => setTimeout(go, 400));
		await r.continue();
	});
	await page.keyboard.type(`${second}\nE28011700000020F0000BEEF\n${code}\n`);
	await expect(page.getByText(`Tag test lens (${code}) is in hand.`)).toBeVisible();
	await expect(page.getByText('1 thing tagged just now.')).toBeVisible();
	await page.keyboard.type(`${second}\n`);
	await page.getByRole('button', { name: 'Take off tag E28011700000020F0000BEEF' }).click();
	await expect(page.getByText('Taken off.')).toBeVisible();
	// Two tags in a row: the second is asked about, since the next piece's label may have been forgotten.
	await page.unroute('**/p/tags/add?/read');
	await page.goto('/admin/p/tags/add');
	await page.getByLabel('Scan a label').click();
	await page.keyboard.type(`${second}\nE28011700000020F0000BEEF\nE28011700000020F0000F00D\n`);
	await expect(page.getByText(/That is another tag, and Tag test lens/)).toBeVisible();
	await everyLook(page, 'A second tag');
	await page.getByRole('button', { name: 'Put it on Tag test lens too' }).click();
	await expect(page.getByText('2 tags on Tag test lens just now.')).toBeVisible();
});

test('Tap tags at check-out and at check-in: the lens goes out and comes back by its tag alone', async ({ page }) => {
	await phone(page);
	await ready(page);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Tess Tagger (Video 1)' });
	await page.getByLabel(/^Tag test lens/).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const out = page.locator('.scan-panel');
	await out.getByRole('button', { name: 'Tap tags' }).click();
	await touch(page, TAG);
	await expect(out.locator('.scan-answer').first()).toContainText('Tag test lens');
	await expect(out).toContainText('Everything booked is out.');
	await everyLook(page, 'Tapped out');
	await page.reload();
	await page.locator('section').filter({ has: page.locator('#incode') }).getByRole('button', { name: 'Tap tags' }).last().click();
	await touch(page, TAG);
	await expect(page.locator('body')).toContainText('Returned');
});

test('an audit: its page leads to the reader, one read of the shelf goes in at once, and the next shelf is one press away', async ({ page }) => {
	await ready(page);
	await install(page, 'Inventory audits');
	// Nothing to read into yet, so nothing listens.
	await page.goto('/admin/p/tags/read?way=audit');
	await expect(page.getByText('No audit is open.')).toBeVisible();
	await expect(page.getByText('Listening.')).toHaveCount(0);
	await page.getByRole('link', { name: 'Start one' }).click();
	await page.locator('select[name="scope"]').selectOption({ label: 'Model: Tag test lens' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page.getByRole('heading', { name: 'Audit: Model: Tag test lens' })).toBeVisible();
	await page.getByRole('link', { name: 'Read tags' }).click();
	await expect(page.getByLabel('Which audit')).toContainText('Model: Tag test lens');
	await expect(page.getByText('Listening. Hold the trigger and walk the room.')).toBeVisible();
	await page.keyboard.type(`${TAG.replaceAll(':', '')}\n04112233445566\n`);
	await page.getByRole('button', { name: 'See what was read' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Audit by tags' })).toBeVisible();
	await everyLook(page, 'Audit by tags');
	await page.getByRole('button', { name: /^Record 2 in “Model: Tag test lens”/ }).click();
	await expect(page.locator('.verdict h2')).toHaveText('2 more found, 1 still to find.');
	await everyLook(page, 'Recorded in an audit');
	await page.getByRole('link', { name: 'Read the next shelf' }).click();
	await listening(page);
	await page.getByRole('link', { name: 'Model: Tag test lens' }).click();
	await expect(page.locator('li').filter({ hasText: 'of 3' })).toHaveText(/Found\s*2\s*of 3/);
	await expect(page.getByRole('table', { name: 'Not scanned yet' }).locator('tbody tr')).toHaveCount(1);
	await uninstall(page, 'Inventory audits');
});

test('RFID over a serial port: a made-up reader sends lines, and the list fills by itself', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, unknown>;
		Object.defineProperty(navigator, 'serial', { value: {
			requestPort: async () => ({
				open: async (o: { baudRate: number }) => void (w.speed = o.baudRate),
				close: async () => void (w.shut = true),
				readable: new ReadableStream({ start: (c) => void (w.send = (t: string) => c.enqueue(new TextEncoder().encode(t))) })
			})
		} });
	});
	await ready(page);
	await page.goto('/admin/p/tags/read?way=look&reader=serial');
	await page.getByRole('button', { name: 'Connect the reader' }).click();
	await expect(page.getByText('Connected. Read away.')).toBeVisible();
	expect(await page.evaluate(() => (window as unknown as { speed: number }).speed)).toBe(115200);
	const send = (t: string) => page.evaluate((x) => (window as unknown as { send(t: string): void }).send(x), t);
	// Split anywhere, as a port does.
	await send('E28011700000020F');
	await send('00000001\r\nE28011700000020F000000');
	await expect(page.locator('.count strong')).toHaveText('1');
	await send('02\r\n');
	await expect(page.locator('.count strong')).toHaveText('2');
	await page.getByRole('button', { name: 'Disconnect' }).click();
	await expect.poll(() => page.evaluate(() => (window as unknown as { shut?: boolean }).shut)).toBe(true);
});

test('without JavaScript a USB reader types the tag, and it comes off again', async ({ page, browser }) => {
	await ready(page);
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const p = await plain.newPage();
	await p.goto('/admin/p/tags');
	await expect(p.getByRole('heading', { level: 1, name: 'Tags' })).toBeVisible();
	await p.goto(itemUrl);
	await p.getByRole('link', { name: 'Its tags' }).click();
	await p.getByLabel('Read its tag, or scan the next label').fill('0477889900AABB');
	await p.getByRole('button', { name: 'Enter', exact: true }).click();
	await expect(p.getByText(/The tag is on Tag test lens/)).toBeVisible();
	await p.getByRole('button', { name: 'Take off tag 0477889900AABB' }).click();
	await expect(p.getByText('Taken off.')).toBeVisible();
	await expect(p.getByText('0477889900AABB')).toHaveCount(0);
	await plain.close();
	await page.goto('/admin/p/tags?show=items');
	await everyLook(page, 'Tags');
	await uninstall(page, 'Tags (NFC and RFID)');
	// The tag is the core's: it still scans with the plugin gone.
	await page.goto(`/g/${encodeURIComponent(TAG)}`);
	await expect(page).toHaveURL(new RegExp(`${itemUrl}$`));
});
