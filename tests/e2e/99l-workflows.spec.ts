import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

// A workflow built the way somebody would: chosen, filled in, tried, turned on, started, answered and looked back on.
test('a workflow is built from nothing, asks a person, and its page says what every step did', async ({ page, browser }) => {
	const shot = async (name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }); };
	const saved = () => expect(page.locator('.said:not(.muted)')).toHaveText('Saved');
	const wrong: string[] = [];
	page.on('pageerror', (e) => wrong.push(e.message));
	await signIn(page);
	await install(page, 'Shift notes');
	await install(page, 'Workflows');
	await page.goto('/admin/p/workflows');
	await axe(page, 'workflows, none yet');
	await page.locator('main').getByRole('link', { name: 'New workflow', exact: true }).click();
	await page.getByLabel('Its name', { exact: false }).fill('Ask before a visit');
	await axe(page, 'a new workflow');
	await page.getByRole('button', { name: /^On a schedule/ }).click();
	await expect(page).toHaveURL(/workflows\/edit\?id=\d+/);
	await expect(page.locator('main')).toContainText('Ask before a visit');
	// The bar over the drawing stays whole at every width: each button on one line, and inside the window.
	const size = page.viewportSize()!;
	for (const width of [320, 768, 1023, 1024, 1070, 1180, 1280]) {
		await page.setViewportSize({ width, height: size.height });
		const squeezed = await page.locator('.bar').evaluate((bar) => [...bar.querySelectorAll('a, button')].map((e) => ({ name: e.textContent?.trim(), at: e.getBoundingClientRect() }))
			.filter(({ at }) => at.width > 0 && (at.height > 48 || at.right > innerWidth + 1)).map(({ name }) => name));
		expect(squeezed, `squeezed at ${width}`).toEqual([]);
	}
	await page.setViewportSize(size);
	const id = new URL(page.url()).searchParams.get('id')!;

	// Another way to start it than the one chosen first.
	await page.goto(`/admin/p/workflows/edit?id=${id}&step=trigger`);
	await page.getByText('Start it another way').click();
	await page.getByRole('button', { name: /By hand/ }).click();
	await expect(page).toHaveURL(/step=trigger/);
	await page.locator('textarea[name="b.form"]').fill('Reason | text | needed');
	await page.keyboard.press('Tab');
	await saved();
	await page.locator('.add').first().click();
	await page.locator('#find').fill('ask');
	await page.getByRole('button', { name: /Ask a person/ }).click();
	await expect(page).toHaveURL(/step=s1/);
	await page.locator('#b-s1-title').click();
	await page.keyboard.type('All right? ');
	await page.getByRole('button', { name: /Put in\s+a value: The question/ }).click();
	await page.getByRole('button', { name: /^Reason/ }).click();
	await saved();
	await axe(page, 'a step of a workflow');
	await shot('workflow-step');
	await page.locator('[data-step="s1"] ~ .ways .add').first().click();
	await page.locator('#find').fill('leave a note');
	await page.locator('.pick').first().click();
	await expect(page).toHaveURL(/step=s2/);
	await page.locator('#b-s2-text').click();
	await page.keyboard.type('Somebody said yes');
	await saved();

	// Tried, it writes nothing down.
	await page.goto(`/admin/p/workflows/edit?id=${id}&panel=try&go=1`);
	await expect(page.locator('main')).toContainText('Ask a person');
	await axe(page, 'a workflow tried');
	await page.goto(`/admin/p/workflows/edit?id=${id}`);
	await page.getByRole('button', { name: 'Publish' }).click();
	await expect(page.locator('main')).toContainText('Version 1 is on');

	// Started without JavaScript, on a phone.
	const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState() });
	const p = await plain.newPage();
	await p.goto(`/admin/p/workflows/start?id=${id}`);
	await p.getByRole('button', { name: 'Start it' }).click();
	await expect(p.locator('.field-error')).toBeVisible();
	await p.getByLabel('Reason').fill('A school visit');
	await p.getByRole('button', { name: 'Start it' }).click();
	await expect(p).toHaveURL(/workflows\/run\?id=\d+/);
	await expect(p.locator('main')).toContainText('Waiting for an answer');
	expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	const run = new URL(p.url()).searchParams.get('id')!;
	await p.goto(`/admin/p/workflows/edit?id=${id}`);
	await expect(p.locator('main')).toContainText('Ask a person');
	expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await plain.close();

	await page.goto('/admin/p/workflows');
	await expect(page.locator('main')).toContainText('All right? A school visit');
	await axe(page, 'workflows with a question');
	await shot('workflows-list');
	await page.getByRole('button', { name: 'Yes', exact: true }).click();
	await page.goto(`/admin/p/workflows/run?id=${run}`);
	await expect(page.locator('main')).toContainText('Done');
	await axe(page, 'a run');
	await shot('workflow-run');
	await page.goto('/admin/p/shift-notes');
	await expect(page.locator('main')).toContainText('Somebody said yes');
	await page.goto('/admin/p/workflows/templates');
	await axe(page, 'ready-made workflows');
	await page.goto('/admin/p/workflows/runs');
	await axe(page, 'runs');
	expect(wrong).toEqual([]);
	await uninstall(page, 'Workflows');
	await uninstall(page, 'Shift notes');
});
