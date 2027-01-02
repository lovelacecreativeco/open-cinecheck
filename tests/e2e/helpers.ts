import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

export const ADMIN = { email: 'teacher@example.org', password: 'correct horse battery' };

let file = '';
/** At a file's first sign-in, every plugin an earlier file left on goes off. A file that fails halfway never gets to
 *  its own tidying up, and one plugin with a rule of its own (opening hours, productions) then fails all that follow. */
async function plain(page: Page) {
	const mine = test.info().file;
	if (file === mine) return;
	file = mine;
	// The first files are one story: what 07 installs, 09 takes off again.
	if (parseInt(mine.split(/[\\/]/).pop()!, 10) < 10) return;
	const html = await (await page.request.get('/admin/settings/plugins')).text();
	for (const part of html.split(/<li[^>]* id="plugin-/).slice(1)) {
		if (!part.includes('aria-label="Uninstall ')) continue;
		const r = await page.request.post('/admin/settings/plugins?/uninstall', { form: { id: /^[\w-]+/.exec(part)![0], sure: 'yes' }, headers: { origin: new URL(page.url()).origin } });
		expect(r.ok()).toBe(true);
	}
}

export async function signIn(page: Page) {
	await page.goto('/admin/signin');
	if (!page.url().includes('/admin/signin')) return plain(page);
	await page.getByLabel('Email').fill(ADMIN.email);
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).not.toHaveURL(/signin/);
	await plain(page);
}

export async function axe(page: Page, label: string) {
	// Let color transitions finish (a scheme switch fades buttons; axe would read a colour halfway).
	await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((x) => x.effect?.getComputedTiming().iterations !== Infinity).map((x) => x.finished.catch(() => null))), new Promise((ok) => setTimeout(ok, 2000))]));
	// From the top: a row that happens to sit under the phone's sticky bar after a post isn't a target that is too small.
	await page.evaluate(() => window.scrollTo(0, 0));
	const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
	const bad = r.violations.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target} — ${(v.nodes[0]?.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
	expect(bad, bad.join('\n')).toEqual([]);
}

/** Signed in on a program that exists: runs the setup wizard first when the database is empty, so a spec file can
 *  run on its own as well as after the others. Gear comes from the high-school fixture when there is none. */
export async function ready(page: Page) {
	await page.goto('/admin');
	if (page.url().includes('/admin/setup')) {
		await page.getByLabel('Program name').fill('Northside High Media');
		await page.getByLabel(/High school media program/).check();
		await page.getByLabel('Your name').fill('Sam Rivera');
		await page.getByLabel('Email').fill(ADMIN.email);
		await page.getByLabel('Password').fill(ADMIN.password);
		await page.getByRole('button', { name: 'Create my program' }).click();
		await expect(page).toHaveURL(/\/admin\?welcome=1/);
	}
	await signIn(page);
	await page.goto('/admin/items');
	if (await page.locator('a.code').count()) return;
	await page.goto('/admin/import');
	await page.getByLabel('CSV file').setInputFiles('tests/fixtures/high-school-gear.csv');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
}

/** The plugin tests' own gear (tests/fixtures/plugin-gear.csv), imported once, so earlier tests holding the
 *  shared Tripods can't leave them with nothing free. */
export async function pluginGear(page: Page) {
	await page.goto('/admin/items?q=Plugin%20tripod');
	if (await page.locator('a.code').count()) return;
	await page.goto('/admin/import');
	await page.getByLabel('CSV file').setInputFiles('tests/fixtures/plugin-gear.csv');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
}

export const WORKER = { name: 'Jo Worker', email: 'worker@example.org', password: 'student worker pass' };

/** A student worker (staff, not an administrator), signed in on a page of its own. Made once, by the admin page. */
export async function workerPage(browser: import('@playwright/test').Browser, admin: Page): Promise<Page> {
	await admin.goto('/admin/settings/people');
	if (!(await admin.getByText(WORKER.email).count())) {
		await admin.locator('summary', { hasText: 'Add someone' }).click();
		await admin.getByLabel('Name', { exact: true }).fill(WORKER.name);
		await admin.getByLabel('Email', { exact: true }).fill(WORKER.email);
		await admin.getByLabel(/^Password/).fill(WORKER.password);
		await admin.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(admin.getByText('Added. Give them their password in person.')).toBeVisible();
	}
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await page.goto('/admin/signin');
	await page.getByLabel('Email').fill(WORKER.email);
	await page.getByLabel('Password').fill(WORKER.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page).not.toHaveURL(/signin/);
	return page;
}

/** Email off, whatever an earlier test set up: what is offered to a customer depends on it. */
export async function noEmail(page: Page) {
	await page.goto('/admin/settings/email');
	const off = page.getByRole('radio', { name: 'Don’t send email' });
	if (await off.isChecked()) return;
	await off.check();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
}

/** A borrower by name, added once. */
export async function borrowerNamed(page: Page, name: string, group = 'Video 1') {
	// Asked for by name: the list shows the first 25, and a whole run adds more than that.
	await page.goto(`/admin/borrowers?q=${encodeURIComponent(name)}`);
	if (await page.getByRole('link', { name, exact: true }).count()) return;
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Class or group').fill(group);
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await expect(page).toHaveURL(/\/bookings\/new\?borrower=\d+/);
}

/** Loose items' codes of a model (not in a kit), as if read off their labels. */
/** Ticks rights for a key by their names. They lie in folds by area, so the fold of each is opened first. */
export async function tickRights(page: Page, rights: string[]) {
	await page.locator('form#make').evaluate((f) => f.querySelectorAll('details').forEach((d) => { d.open = true; }));
	for (const r of rights) await page.getByLabel(r, { exact: true }).check();
}

/** A form behind a fold, with the fold open: `#add` on the shop's page is one once something is on the shop. */
export async function opened(page: Page, form: string) {
	const f = page.locator(`form#${form}`);
	await f.evaluate((e) => { for (let d = e.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true; });
	return f;
}

export async function looseCodes(page: Page, model: string, n: number): Promise<string[]> {
	await page.goto(`/admin/items?q=${encodeURIComponent(model)}`);
	const rows = page.locator('tbody tr').filter({ hasNotText: 'kit' });
	const out: string[] = [];
	for (let i = 0; i < (await rows.count()) && out.length < n; i++) {
		const t = (await rows.nth(i).innerText()).toLowerCase();
		if (!t.includes('in service') || t.includes('out with')) continue;
		out.push((await rows.nth(i).locator('a.code').innerText()).trim());
	}
	return out;
}

/** Gear only this test uses, made on the spot: what is shared can all be out by the time a late file runs. */
export async function ownGear(page: Page, name: string, n: number): Promise<string[]> {
	await page.goto('/admin/models');
	await page.locator('input#name').fill(name);
	await page.locator('input#category').fill('Lighting');
	await page.locator('input#count').fill(String(n));
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page.locator('main')).toContainText(name);
	const codes = await looseCodes(page, name, n);
	expect(codes).toHaveLength(n);
	return codes;
}

export async function install(page: Page, name: string) {
	await page.goto('/admin/settings/plugins');
	const btn = page.getByRole('button', { name: `Install ${name}`, exact: true });
	if (await btn.count()) {
		await btn.click();
		await expect(page.getByText(`${name} is installed.`)).toBeVisible();
	}
}

/** Uninstall a plugin again at the end of a file, so later files book on a plain program. */
export async function uninstall(page: Page, name: string) {
	await page.goto('/admin/settings/plugins');
	const btn = page.getByRole('button', { name: `Uninstall ${name}`, exact: true });
	if (await btn.count()) {
		await btn.click();
		const anyway = page.getByRole('button', { name: 'Uninstall anyway' }).first();
		await expect(page.getByText(`${name} is uninstalled`).first().or(anyway)).toBeVisible();
		if (await anyway.isVisible()) await anyway.click();
		await expect(page.getByText(`${name} is uninstalled`).first()).toBeVisible();
	}
}

/** Takes all the gear there is now off the shop, many at once from its lists: earlier files leave gear, and gear is on the
 *  shop by itself. */
export async function emptyShop(page: Page) {
	for (const [url, word] of [['/admin/models?f_storefront__online=yes', 'model'], ['/admin/kits/models?f_storefront__online=yes', 'kit model']] as const) {
		await page.goto(url);
		if (!(await page.locator('input[name="ids"]').count())) continue;
		await page.locator('input[data-bulk-all]').first().check();
		const every = page.getByRole('button', { name: /^All [\d,]+ that match$/ });
		if (await every.count()) await every.click();
		await page.getByRole('button', { name: 'Change them' }).click();
		await page.locator('#bulk-f_storefront__online').selectOption('no');
		await page.getByRole('button', { name: /^Change (all )?[\d,]+/ }).click();
		await expect(page.getByRole('status').filter({ hasText: new RegExp(`Changed [\\d,]+ ${word}s?\\.`) }).first()).toBeVisible();
	}
}

/** Puts gear on the shop from its own page, with the words customers read there. */
export async function onShop(page: Page, name: string, words = '') {
	await page.goto(`/admin/models?q=${encodeURIComponent(name)}`);
	await page.getByRole('link', { name, exact: true }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	const form = page.locator('form[action="?/save"]');
	await form.getByLabel('On the shop', { exact: true }).check();
	if (words) await form.getByLabel('Shop description').fill(words);
	await form.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.').first()).toBeVisible();
}

/** A fold on a record's page, open. */
export async function unfolded(page: Page, title: string) {
	const fold = page.locator('details').filter({ has: page.locator('summary', { hasText: title }) }).last();
	if (!(await fold.evaluate((d: HTMLDetailsElement) => d.open))) await fold.locator('summary').first().click();
	return fold;
}
