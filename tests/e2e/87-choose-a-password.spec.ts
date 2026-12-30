// New staff choose their own password from a link shown once, and the link works once.
import { expect, test } from '@playwright/test';
import { axe, ready } from './helpers';

test('add someone without a password, and they choose their own', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/people');
	await page.getByText('Add someone', { exact: true }).click();
	await page.getByLabel('Name', { exact: true }).fill('Pat Newcomer');
	await page.getByLabel('Email', { exact: true }).fill('pat@example.org');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Pat Newcomer is added.')).toBeVisible();
	const link = await page.getByLabel('The link').inputValue();
	await axe(page, 'a link to choose a password');
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	await page.goto('/admin/settings/people');
	await expect(page.getByText(/pat@example\.org.*link to choose a password, until/)).toBeVisible();
	await expect(page.getByLabel('The link')).toHaveCount(0);

	// On Pat's own phone, without JavaScript.
	const pat = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 375, height: 700 } }), p = await pat.newPage();
	await p.goto(link);
	await expect(p.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
	await p.getByLabel('New password').fill('gaffer tape and coffee');
	await p.getByLabel('The same again').fill('gaffer tape and tea now');
	await p.getByRole('button', { name: 'Save and sign in' }).click();
	await expect(p.getByText('The two aren’t the same.')).toBeVisible();
	await p.getByLabel('New password').fill('gaffer tape and coffee');
	await p.getByLabel('The same again').fill('gaffer tape and coffee');
	await p.getByRole('button', { name: 'Save and sign in' }).click();
	await expect(p).toHaveURL(/\/admin$/);
	await expect(p.getByText('Pat Newcomer').first()).toBeAttached();
	await p.goto(link);
	await expect(p.getByRole('heading', { name: 'This link doesn’t work any more' })).toBeVisible();
	await pat.close();
	await page.goto(link);
	await axe(page, 'a used link');
	await page.goto('/admin/settings/people');
	await page.getByText('Change Pat Newcomer’s password, role or devices, or remove them').click();
	await page.getByRole('button', { name: /^(Make a link for|Email) Pat Newcomer .*to choose a password$/ }).click();
	const again = await page.getByLabel('The link').inputValue();
	expect(again).not.toBe(link);
	// Opened where somebody else is signed in: it says so.
	await page.goto(again);
	await expect(page.getByText('Sam Rivera is signed in on this computer.')).toBeVisible();
	await axe(page, 'choose your password');
	await page.goto('/admin/settings/people');
	await page.getByText('Change Pat Newcomer’s password, role or devices, or remove them').click();
	await page.getByRole('link', { name: 'Remove Pat Newcomer' }).click();
	await page.getByLabel('Yes, remove Pat Newcomer').check();
	await page.getByRole('button', { name: 'Remove Pat Newcomer' }).click();
	await expect(page.getByText('Pat Newcomer is removed and signed out everywhere.')).toBeVisible();
	await page.goto(again);
	await expect(page.getByRole('heading', { name: 'This link doesn’t work any more' })).toBeVisible();
});
