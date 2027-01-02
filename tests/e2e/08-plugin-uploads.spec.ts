import { test, expect } from '@playwright/test';
import { axe, ready } from './helpers';

// Settings → Plugins (src/lib/plugin-api.md): install in one press, and an administrator's own plugin file uploaded,
// installed and used with no restart.
test('an uploaded plugin installs with one press and its page works, with no restart', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
	// Uploading is folded away at the end of the list.
	await page.locator('#upload > summary').click();
	await expect(page.getByText('An uploaded plugin runs inside Open CineCheck with all of its rights')).toBeVisible();
	await axe(page, 'plugins page');
	// The guide and the example are served by the app.
	const g = await page.request.get('/admin/settings/plugins/guide/plugins.md');
	expect(g.status()).toBe(200);
	expect(await g.text()).toContain('Pages as data');
	expect((await page.request.get('/admin/settings/plugins/guide/notice-board.mjs')).headers()['content-disposition']).toMatch(/attachment/);
	await page.getByLabel('Plugin file').setInputFiles('examples/plugins/notice-board.mjs');
	await page.getByRole('button', { name: 'Upload' }).click();
	await expect(page.getByText('Notice board is uploaded.')).toBeVisible();
	const card = page.locator('#plugin-notice-board');
	await expect(card.getByText('Uploaded', { exact: true })).toBeVisible();
	await card.getByRole('button', { name: 'Install Notice board' }).click();
	await expect(page.getByText('Notice board is installed.')).toBeVisible();
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Notice board' }).click();
	await expect(page).toHaveURL(/\/p\/notice-board$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Notice board' })).toBeVisible();
	// A refusal shows on the form, with what was typed kept.
	await page.getByLabel('More detail').fill('lamp out');
	await page.getByLabel('Headline').fill('  ');
	await page.getByLabel('Headline').evaluate((el) => el.removeAttribute('required'));
	await page.getByRole('button', { name: 'Post it' }).click();
	await expect(page.getByText('Write a headline.').first()).toBeVisible();
	await expect(page.getByLabel('More detail')).toHaveValue('lamp out');
	await page.getByLabel('Headline').fill('Projector in Room 2 is out');
	await page.getByRole('button', { name: 'Post it' }).click();
	await expect(page.getByText('Posted.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Projector in Room 2 is out' })).toBeVisible();
	await axe(page, 'notice board');
	await page.getByRole('button', { name: 'Take down' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Take down' }).click();
	await expect(page.getByText('Taken down.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Projector in Room 2 is out' })).toHaveCount(0);

	// A file that breaks the rules is refused with the reasons.
	await page.goto('/admin/settings/plugins');
	await page.locator('#upload > summary').click();
	await page.getByLabel('Plugin file').setInputFiles({ name: 'bad.mjs', mimeType: 'text/javascript', buffer: Buffer.from("export default { id: 'maintenance', name: 'x', description: 'x', version: 1, migrations: [{ name: 'a', sql: 'DROP TABLE bookings' }] };") });
	await page.getByRole('button', { name: 'Upload' }).click();
	await expect(page.getByText('That file can’t be used')).toBeVisible();
	await expect(page.getByText(/comes with Open CineCheck/)).toBeVisible();

	// Deleting the file uninstalls it; its page goes.
	await page.goto('/admin/settings/plugins/notice-board');
	await page.locator('#plugin-notice-board').getByRole('button', { name: 'Delete the uploaded file' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Delete the file' }).click();
	await expect(page.getByText('The plugin’s file is deleted.')).toBeVisible();
	expect((await page.request.get('/admin/p/notice-board')).status()).toBe(404);
});
