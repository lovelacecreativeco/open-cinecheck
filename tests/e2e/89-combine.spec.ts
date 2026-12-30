// The same gear typed in twice: two models, then two kinds of kit, made one from their pages, with JavaScript and without.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('a model that is here twice becomes one, and its old address and name still find it', async ({ page }) => {
	await ready(page);
	const add = async (name: string, n: number) => {
		await page.goto('/admin/models');
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByLabel(/^How many/).fill(String(n));
		await page.getByRole('button', { name: 'Add model' }).click();
		await expect(page.getByText('Model added.')).toBeVisible();
		return page.url().split('?')[0];
	};
	const keep = await add('Bounce board', 2), other = await add('Bounce boards', 3);
	await page.goto(keep);
	await page.getByRole('link', { name: 'Is this model here twice? Combine the two' }).click();
	await expect(page.getByRole('heading', { name: 'Names like it' })).toBeVisible();
	await axe(page, 'choosing the other model');
	await page.getByRole('link', { name: 'Bounce boards', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Make Bounce boards part of Bounce board' })).toBeVisible();
	await expect(page.getByRole('row', { name: /^Gear/ })).toContainText('5 items');
	await expect(page.getByText(/Moves over: items \(3\)\./)).toBeVisible();
	await axe(page, 'what combining moves');
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.getByLabel('What it is called from now on').fill('Bounce board 4 × 4');
	await page.getByRole('checkbox', { name: /^Yes, make them one/ }).check();
	await page.getByRole('button', { name: 'Combine them' }).click();
	await expect(page.getByText('Combined. Everything of both is here now.')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: 'Bounce board 4 × 4' })).toBeVisible();
	await expect(page.getByText('5 items')).toBeVisible();
	await page.goto(other);
	await expect(page).toHaveURL(new RegExp(`${new URL(keep).pathname}$`));
});

test('without JavaScript: a kit model, and two that can’t be one are refused in words', async ({ browser, baseURL }) => {
	const signedIn = await browser.newPage({ baseURL });
	await ready(signedIn);
	const state = await signedIn.context().storageState();
	await signedIn.close();
	const page = await browser.newPage({ baseURL, javaScriptEnabled: false, storageState: state });
	const add = async (name: string) => {
		await page.goto('/admin/kits');
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByRole('button', { name: 'Add kit' }).click();
		await expect(page.getByText('Kit added.')).toBeVisible();
	};
	await add('Boom bag 1');
	await add('Boom bags 1');
	await page.goto('/admin/kits/models');
	await page.getByRole('link', { name: 'Boom bag', exact: true }).click();
	await page.getByRole('link', { name: 'Is this kit model here twice? Combine the two' }).click();
	await page.getByLabel('Look for another one').fill('boom bags');
	await page.getByRole('button', { name: 'Find' }).click();
	await page.getByRole('link', { name: 'Boom bags', exact: true }).click();
	await expect(page.getByRole('row', { name: /^Kits/ })).toContainText('2 kits');
	await page.getByRole('checkbox', { name: /^Yes, make them one/ }).check();
	// Another kit model has that name.
	await page.getByLabel('What it is called from now on').fill('Sound bag');
	await page.getByRole('button', { name: 'Combine them' }).click();
	await expect(page.getByText('Another kit model is already called Sound bag.')).toBeVisible();
	await page.getByLabel('What it is called from now on').fill('Boom bag');
	await page.getByRole('checkbox', { name: /^Yes, make them one/ }).check();
	await page.getByRole('button', { name: 'Combine them' }).click();
	await expect(page.getByText('Combined. Everything of both is here now.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Boom bags 1' })).toBeVisible();
	await page.close();
});
