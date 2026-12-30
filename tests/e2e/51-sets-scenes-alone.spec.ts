// The plugins that cross, in a browser. Each crossing plugin installed on its own opens its page with no error and
// works without its partners. A student worker sends a two-scene production on the "Student film" form; a fire
// answer flags it, and the administrator ticks that flag before Approve works. One press installs the School set
// and its plugin count shows; a rental house isn't offered school plugins on a card. Every plugin this file installs
// is uninstalled at the end, so later files book on a plain program.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready, workerPage } from './helpers';

test.describe.configure({ mode: 'serial' });

const installed = async (page: Page) => page.locator('li.plugin button[aria-label^="Uninstall "]').count();
async function installId(page: Page, id: string) {
	await page.goto('/admin/settings/plugins');
	const b = page.locator(`#plugin-${id} button[aria-label^="Install "]`);
	if (await b.count()) {
		await b.click();
		await expect(page.locator(`#plugin-${id} button[aria-label^="Uninstall "]`)).toBeVisible();
	}
}
/** Uninstall everything on, so the next file starts plain. */
async function uninstallAll(page: Page) {
	for (let i = 0; i < 60; i++) {
		await page.goto('/admin/settings/plugins');
		const b = page.locator('li.plugin button[aria-label^="Uninstall "]').first();
		if (!(await b.count())) return;
		await b.click();
		const anyway = page.getByRole('button', { name: 'Uninstall anyway' }).first();
		await expect(page.getByText(/is uninstalled/).or(anyway).first()).toBeVisible();
		if (await anyway.isVisible()) await anyway.click();
	}
}

const ALONE = ['productions', 'semesters', 'rosters', 'certifications', 'lab-checkin', 'calendar', 'holds', 'portal', 'projects', 'hours'];

test('each crossing plugin installed alone opens its page and works without its partners', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await uninstallAll(page);
	for (const id of ALONE) {
		await installId(page, id);
		expect(await installed(page), `${id} alone`).toBe(1);
		const r = await page.goto(`/admin/p/${id}`);
		expect(r?.status(), id).toBe(200);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await expect(page.getByText(/Something went wrong|Internal Error/)).toHaveCount(0);
		await uninstallAll(page);
	}
});

test('a student worker sends a two-scene production; a fire answer flags it, and Approve needs that flag ticked', async ({ page, browser }) => {
	await ready(page);
	await installId(page, 'productions');
	await page.goto('/admin/p/productions/form');
	await page.getByLabel('Set', { exact: true }).selectOption({ label: 'Student film, with a safety check per scene' });
	await page.getByRole('button', { name: 'Add these questions' }).click();
	await expect(page.getByText('Where is this scene shot?').first()).toBeVisible();

	const w = await workerPage(browser, page);
	await w.goto('/admin/p/productions');
	await w.getByLabel('Title').fill('Night Bus');
	await w.getByLabel('Student in charge', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await w.getByLabel('Course', { exact: true }).fill('Video 2');
	await w.getByLabel('Director', { exact: true }).fill('Ada Park');
	await w.getByRole('button', { name: 'Next: add its scenes' }).click();
	await expect(w).toHaveURL(/\/p\/productions\/draft\?id=\d+/);
	for (const [scene, fire] of [['Bus stop', 'No'], ['Rooftop', 'Yes']] as const) {
		await w.getByLabel('Scene', { exact: true }).fill(scene);
		for (const q of ['Stunts or fights?', 'Weapons or replicas?', 'Moving vehicles?', 'Anyone under 18 on set?']) await w.getByLabel(q, { exact: true }).selectOption('No');
		await w.getByLabel('Water, fire, smoke or heights?', { exact: true }).selectOption(fire);
		if (fire === 'Yes') await w.getByLabel('Which, and who is the safety lead?', { exact: true }).fill('Fog machine; Sam Rivera');
		await w.getByLabel('Where is this scene shot?', { exact: true }).selectOption('On campus');
		await w.getByRole('button', { name: /^Add scene \d$/ }).click();
		await expect(w.getByRole('cell', { name: new RegExp(scene) }).first()).toBeVisible();
	}
	await axe(w, 'draft with two scenes');
	// A third scene typed and not added stops Send, and stays in the box.
	await w.getByLabel('Scene', { exact: true }).fill('Roof fire');
	await w.getByRole('button', { name: 'Send it with 2 scenes' }).click();
	await expect(w.getByText('Scene 3 isn’t added yet. Add it, or clear it, then send.').first()).toBeVisible();
	await expect(w.getByLabel('Scene', { exact: true })).toHaveValue('Roof fire');
	await w.getByLabel('Scene', { exact: true }).fill('');
	await w.getByRole('button', { name: 'Send it with 2 scenes' }).click();
	await expect(w.getByText('Sent for approval.')).toBeVisible();
	await expect(w.getByText(/Scene 2, Rooftop/).first()).toBeVisible();
	const view = w.url().replace(/&sent=1$/, '');
	await w.context().close();

	await page.goto(view);
	await expect(page.getByText('1 answer is flagged for review')).toBeVisible();
	await page.getByRole('button', { name: 'Approve and give it a number' }).click();
	// Not ticked: the browser stops it (required), and without JavaScript the server would too.
	await expect(page.getByText(/Approved\. Its number is/)).toHaveCount(0);
	await page.getByRole('checkbox', { name: /Reviewed: Scene 2, Rooftop, Water, fire, smoke or heights\?/ }).check();
	await page.getByRole('button', { name: 'Approve and give it a number' }).click();
	await expect(page.getByText(/Approved\. Its number is P-\d\d-\d{4}\./)).toBeVisible();
	await axe(page, 'approved flagged production');
	await uninstallAll(page);
});

test('one press installs the School set; its plugins show as installed', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await uninstallAll(page);
	await page.goto('/admin/settings/plugins');
	// With fewer than three plugins on, the sets are open at the top.
	await page.getByRole('button', { name: /^Install all of the School set$/ }).click();
	// Shown once, in the sets box, not again at the top of the page.
	const done = page.getByRole('status').filter({ hasText: /School set: 13 plugins installed\./ });
	await expect(done).toHaveCount(1);
	await expect(done).toBeVisible();
	expect(await installed(page)).toBe(13);
	await axe(page, 'plugins after the School set');
	// The rental set is folded away on a school's site, and only the School set's button is the main one.
	await expect(page.locator('#sets details.sets-other')).not.toHaveAttribute('open', '');
	// "Turn these off again" takes back exactly what the press installed.
	await page.getByRole('button', { name: /^Turn these off again/ }).click();
	// A plugin with things in use (certifications granted by an earlier file) stays on and is named; the rest go.
	await expect(page.getByRole('status').filter({ hasText: /\b1[23] plugins turned off again\./ })).toHaveCount(1);
	await uninstallAll(page);
	expect(await installed(page)).toBe(0);
	// On a phone each row is its name, two lines and one button; axe in light and dark.
	await page.setViewportSize({ width: 320, height: 568 });
	await page.goto('/admin/settings/plugins');
	// On a phone a row keeps one button; what a plugin adds and works with is on its own page.
	await expect(page.locator('#plugin-rosters .acts :is(a, button):visible')).toHaveCount(1);
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `plugins at 320 px (${scheme})`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 720 });
	await uninstallAll(page);
	expect(await installed(page)).toBe(0);
});

test('two follow-ups with the same words: each shows once its answer is picked, and the production page stays whole', async ({ page, browser }) => {
	await ready(page);
	await installId(page, 'productions');
	await page.goto('/admin/p/productions/form');
	// Start from an empty form (the questions of the last test are kept while the plugin is off).
	if (await page.getByRole('checkbox', { name: /^Yes, remove all \d+ questions/ }).count()) {
		await page.getByRole('checkbox', { name: /^Yes, remove all \d+ questions/ }).check();
		await page.getByRole('button', { name: 'Remove every question' }).click();
		await expect(page.getByText(/Every question is removed/)).toBeVisible();
	}
	const add = async (label: string, kind: string, follow?: string, flag?: string) => {
		const f = page.locator('form#add');
		await f.getByLabel('Question', { exact: true }).fill(label);
		await f.getByLabel('Answer', { exact: true }).selectOption(kind);
		await f.getByLabel('Asked', { exact: true }).selectOption('scene');
		if (follow) await f.getByLabel('Ask it', { exact: true }).selectOption({ label: follow });
		if (flag) await f.getByLabel('Flag the production when the answer is').fill(flag);
		await f.getByRole('button', { name: 'Add the question' }).click();
		await expect(page.getByText(`Added “${label}”.`)).toBeVisible();
	};
	await add('Stunts?', 'yesno', undefined, 'Yes');
	await add('Explain', 'text', 'Only when “Stunts?” is Yes (each scene)');
	await add('Weapons?', 'yesno', undefined, 'Yes');
	await add('Explain', 'text', 'Only when “Weapons?” is Yes (each scene)');

	const w = await workerPage(browser, page);
	await w.goto('/admin/p/productions');
	await w.getByLabel('Title').fill('Two Explains');
	await w.getByLabel('Student in charge', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await w.getByRole('button', { name: 'Next: add its scenes' }).click();
	await expect(w.getByText('Add a scene first: then it can be sent for approval.')).toBeVisible();
	await expect(w.getByRole('button', { name: 'Send for approval' })).toHaveCount(0);
	await w.getByLabel('Scene', { exact: true }).fill('Alley');
	// With JavaScript, a follow-up waits for its answer.
	await expect(w.getByLabel('Explain', { exact: true })).toHaveCount(0);
	await w.getByLabel(/^Stunts\?/).selectOption('Yes');
	await expect(w.getByLabel('Explain', { exact: true })).toHaveCount(1);
	await w.getByLabel(/^Weapons\?/).selectOption('Yes');
	await expect(w.getByLabel('Explain', { exact: true })).toHaveCount(2);
	await w.getByLabel('Explain', { exact: true }).first().fill('A fall onto mats');
	await w.getByLabel('Explain', { exact: true }).last().fill('A rubber knife');
	await w.getByRole('button', { name: 'Add scene 1' }).click();
	await w.getByRole('button', { name: 'Send it with 1 scene' }).click();
	await expect(w.getByText('Sent for approval.')).toBeVisible();
	const view = w.url().replace(/&sent=1$/, '');
	await w.context().close();

	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto(view);
	await expect(page.getByRole('heading', { level: 1, name: 'Two Explains' })).toBeVisible();
	await expect(page.getByText('2 answers are flagged for review')).toBeVisible();
	await expect(page.getByText('A fall onto mats')).toBeVisible();
	await expect(page.getByText('A rubber knife')).toBeVisible();
	await expect(page.getByText('Flagged', { exact: true })).toHaveCount(2);
	expect(errors).toEqual([]);
	await axe(page, 'production with two Explains');

	// Clean up: an empty form, and nothing installed.
	await page.goto('/admin/p/productions/form');
	await page.getByRole('checkbox', { name: /^Yes, remove all \d+ questions/ }).check();
	await page.getByRole('button', { name: 'Remove every question' }).click();
	await expect(page.getByText(/Every question is removed/)).toBeVisible();
	await uninstallAll(page);
});
