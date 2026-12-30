// Label designs in a browser: start from a look, let a line print only when there is something to say, save it as what
// prints for items; one for kits; print a kit and an item together, each with its own; and the same on a phone and
// without scripts. What was printed is read back out of the PDF.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';
import { pdfText } from '../helpers/pdf-text';

const elements = (page: Page) => page.evaluate(() => JSON.parse((document.querySelector('input[name=template]') as HTMLInputElement).value).elements as Array<{ type: string; part?: string; text?: string; when?: string; x: number }>);
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).first().click();

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('a design for items and one for kits, each printing by itself, and changing it once', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/kits');
	if (!(await page.locator('a[href^="/admin/kits/"]').evaluateAll((l) => l.some((a) => /\/\d+$/.test(a.getAttribute('href')!))))) {
		const made = await page.request.post('/admin/kits?/create', { form: { name: 'LD Interview kit' }, headers: { origin: new URL(page.url()).origin } });
		expect(made.status()).toBeLessThan(400);
		await page.goto('/admin/kits');
	}
	const kit = await page.locator('a[href^="/admin/kits/"]').evaluateAll((l) => l.map((a) => /\/(\d+)$/.exec(a.getAttribute('href')!)?.[1]).find(Boolean));
	await page.goto('/admin/items');
	const item = await page.locator('a[href^="/admin/items/"]').evaluateAll((l) => l.map((a) => /\/(\d+)$/.exec(a.getAttribute('href')!)?.[1]).find(Boolean));

	// From the Labels page to a look, with the label of the thing that was chosen.
	await page.goto(`/admin/labels?item=${item}&format=sheet30`);
	await page.getByRole('link', { name: 'Design labels' }).first().click();
	await expect(page).toHaveURL(/labels\/design\?.*item=/);
	await page.goto(`/admin/labels/design?format=sheet30&design=look:large&item=${item}`);
	await axeBoth(page, 'the label designer');
	expect((await elements(page)).some((e) => e.type === 'qr')).toBe(true);

	// Words of its own, with a field from the list, printed only when there is something to say.
	await page.getByRole('button', { name: 'Add text' }).click();
	await page.getByLabel('Words', { exact: true }).first().fill('Lives at ');
	await page.getByText('Put something from the gear in the words').click();
	await page.getByLabel('Find a field').fill('where');
	await page.getByRole('button', { name: /^Location/ }).click();
	await page.getByLabel('Print it').selectOption('location');
	expect((await elements(page)).at(-1)).toMatchObject({ type: 'text', text: 'Lives at {{location}}', when: 'location' });

	await page.getByLabel('Name', { exact: true }).fill('LD Large');
	await page.getByLabel('For', { exact: true }).selectOption('item');
	await page.getByLabel(/^Prints by itself for/).check();
	await save(page);
	await expect(page.getByText(/^Saved\. .*prints it by itself for items from now on/)).toBeVisible();
	const mine = new URL(page.url()).searchParams.get('design')!;

	// One for kits from the ready-made look.
	await page.goto(`/admin/labels/design?format=sheet30&design=look:case&kit=${kit}`);
	await page.getByLabel('Name', { exact: true }).fill('LD Case');
	await page.getByLabel(/^Prints by itself for/).check();
	await save(page);
	await expect(page.getByText(/prints it by itself for kits from now on/)).toBeVisible();

	// Ticked on the list of kits, with an item put beside it by its code: one print, each with its own design.
	await page.goto('/admin/kits');
	await page.locator(`input[name=ids][value="${kit}"]`).check();
	await page.getByRole('button', { name: 'Print their labels' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/labels\\?kits=${kit}$`));
	await expect(page.getByRole('heading', { name: '1 label: the 1 kit you picked' })).toBeVisible();
	await page.getByLabel(/^Add another/).fill('No such thing');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Nothing has the code or the kit name “No such thing”.')).toBeVisible();
	await page.goto(`/admin/items/${item}`);
	const code = (await page.locator('.code').first().innerText()).trim();
	await page.goto(`/admin/labels?kits=${kit}&format=sheet30`);
	await page.getByLabel(/^Add another/).fill(code.toLowerCase());
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('heading', { name: '2 labels: the 1 kit and 1 item you picked' })).toBeVisible();
	await expect(page.locator('.cards li').first()).toContainText('LD Case for kits, LD Large for items');
	const [both] = await Promise.all([page.context().waitForEvent('response', (r) => r.url().includes('/labels.pdf')), page.getByRole('button', { name: 'Print the usual way' }).click()]);
	expect(both.url()).toContain(`kits=${kit}&ids=${item}`);
	// The address that prints a design once, opened by hand: the designer.
	expect((await page.request.get(`/admin/labels/design/print?format=sheet30&item=${item}`)).url()).toContain('/admin/labels/design?format=sheet30&item=');
	// Nothing there, or a sheet with more labels used than it has: said in words, not a blank page.
	for (const q of ['ids=999999999', `item=${item}&skip=-5`, `item=${item}&skip=30`]) expect((await page.request.get(`/admin/labels.pdf?format=sheet30&${q}`)).status()).toBe(400);

	// Both print by themselves, each for its own kind, and the pictures say so.
	await page.goto(`/admin/labels?kit=${kit}&format=sheet30`);
	await expect(page.locator('.cards li').first()).toContainText('LD Case');
	await page.goto(`/admin/labels?item=${item}&format=sheet30`);
	await expect(page.locator('.cards li').first()).toContainText('LD Large');
	await axeBoth(page, 'printing with a design');
	const words = (await pdfText(await (await page.request.get(`/admin/labels.pdf?item=${item}&format=sheet30`)).body())).flat();
	expect(words.join(' ')).not.toContain('Lives at {{');

	// Once, unsaved: what is on the screen is printed, and the saved one is as it was.
	await page.goto(`/admin/labels/design?format=sheet30&design=${mine}&item=${item}`);
	const before = await elements(page);
	await page.getByRole('button', { name: 'Add text' }).click();
	await page.getByLabel('Words', { exact: true }).first().fill('ONLY TODAY');
	const [once] = await Promise.all([page.context().waitForEvent('response', (r) => r.url().includes('/design/print')), page.getByRole('button', { name: /this print only/ }).click()]);
	expect([once.status(), once.headers()['content-type']]).toEqual([200, 'application/pdf']);
	for (const other of page.context().pages()) if (other !== page) await other.close();
	page.once('dialog', (d) => void d.accept());
	await page.goto(`/admin/labels/design?format=sheet30&design=${mine}`);
	expect(await elements(page)).toEqual(before);

	// Without JavaScript, 320 px wide: a look is laid out, saved and deleted.
	const plain = await (await browser.newContext({ storageState: await page.context().storageState(), javaScriptEnabled: false, viewport: { width: 320, height: 800 }, baseURL: new URL(page.url()).origin })).newPage();
	await plain.goto('/admin/labels/design?format=roll2x1&design=look:classic');
	await plain.locator('input[name=look][value=code]').check({ force: true });
	await plain.getByRole('button', { name: 'Show it' }).click();
	await expect(plain.locator('input[name=look][value=code]')).toBeChecked();
	await plain.getByLabel('Name', { exact: true }).fill('LD Plain');
	await plain.getByLabel(/^Prints by itself for/).uncheck();
	await save(plain);
	await expect(plain.getByRole('heading', { level: 1, name: 'LD Plain' })).toBeVisible();
	const wide = await plain.locator('body').evaluate((b) => [b.ownerDocument.documentElement.scrollWidth, b.ownerDocument.defaultView!.innerWidth]);
	expect(wide[0]).toBeLessThanOrEqual(wide[1]);
	await plain.context().close();

	// Deleted: it says what prints now, and the labels print the built-in way again.
	for (const name of ['LD Large', 'LD Case']) {
		await page.goto('/admin/labels/design?format=sheet30');
		await page.getByRole('navigation', { name: 'Designs' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
		await page.getByRole('button', { name: 'Delete', exact: true }).click();
		await expect(page.getByRole('dialog')).toContainText('The built-in layout prints in its place');
		await page.getByRole('button', { name: 'Delete the design' }).click();
		await expect(page.getByText('The design is deleted.', { exact: false })).toBeVisible();
	}
	expect((await page.request.get(`/admin/labels.pdf?item=${item}&format=sheet30`)).status()).toBe(200);
});
