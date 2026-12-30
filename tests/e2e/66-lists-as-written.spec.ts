// Lists the way people really have them: a gear list with inch marks and prices, a class list that doesn't say which
// class it is, and one whose headings the program doesn't know.
import { expect, test } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

test('a gear list with inch marks and prices keeps every line and every count', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('Paste your gear list').fill('2 Field monitor 7"\n12 Flag 18" x 24"\n10 5/8" baby pins\nVista dolly - $150\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByText(/Adds 25 items/)).toBeVisible();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('25 items added')).toBeVisible();
	await page.goto('/admin/models?q=Vista');
	await expect(page.getByRole('link', { name: 'Vista dolly', exact: true }).first()).toBeVisible();
});

test('a class list with no class column asks for the class; an unknown heading is said once', async ({ page }) => {
	await ready(page);
	await install(page, 'Class rosters');
	const check = async (text: string) => {
		await page.goto('/admin/p/rosters');
		await page.getByLabel('Or paste the roster').fill(text);
		await page.getByRole('button', { name: 'Check the roster' }).click();
	};
	await check('Name,Email\n"Lopez, Ana",ana.lopez@example.edu\n');
	await expect(page.getByRole('heading', { name: 'Which class is this list?' })).toBeVisible();
	await axe(page, 'which class');
	await page.getByRole('textbox', { name: 'Class', exact: true }).fill('Film History');
	await page.getByRole('button', { name: 'Check the roster' }).first().click();
	await page.getByRole('button', { name: 'Import 1 row' }).click();
	await expect(page.getByText(/1 person added/)).toBeVisible();
	await page.goto('/admin/borrowers?q=Lopez');
	await expect(page.getByRole('link', { name: 'Ana Lopez' }).first()).toBeVisible();

	const text = 'Sec,Name,Email\nFilm History,Ana Lopez,ana.lopez@example.edu\n';
	await check(text);
	await page.getByLabel('Read “Sec” as').selectOption({ label: 'Class' });
	await axe(page, 'what a column is');
	await page.getByLabel('Or paste the same rows').fill(text);
	await page.getByRole('button', { name: 'Check the roster' }).nth(1).click();
	await expect(page.getByText('Read as you said before')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Import 1 row' })).toBeVisible();
	await uninstall(page, 'Class rosters');
});
