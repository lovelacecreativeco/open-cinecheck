// Every bundled plugin, installed in one go: each one's menu pages open (no error page), carry a heading, and pass
// axe; uninstalled again, its pages and menu links are gone. The outcome table is opencinecheck.com/docs/developers/notes/plugin-outcomes.
import { expect, test } from '@playwright/test';
import { axe, signIn } from './helpers';

test('install every plugin, open every page it adds, uninstall it again', async ({ page }) => {
	test.setTimeout(1_800_000); // minutes when alone, far more on a busy computer
	await signIn(page);
	await page.goto('/admin/settings/plugins');
	const ids = await page.locator('li.plugin[id^="plugin-"]').evaluateAll((els) => els.map((e) => e.id.slice(7)));
	expect(ids.length).toBeGreaterThanOrEqual(24);
	// Install until nothing is left to install (one needs others first: Student workers after Time tracking and Staffing).
	for (let round = 0; round < 3; round++) {
		const btns = page.locator('li.plugin button[aria-label^="Install "]');
		const n = await btns.count();
		if (!n) break;
		for (let i = 0; i < n; i++) {
			const b = page.locator('li.plugin button[aria-label^="Install "]').first();
			if (!(await b.count())) break;
			const name = (await b.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent ?? '')).replace(/^Install /, '');
			await b.click();
			await expect(page.getByText(`${name} is installed`).first()).toBeVisible();
			// One that needs something filled in opens on its own page: back to the list for the next.
			if (!page.url().endsWith('/admin/settings/plugins')) await page.goto('/admin/settings/plugins');
		}
	}
	expect(await page.locator('li.plugin button[aria-label^="Install "]').count()).toBe(0);

	await page.goto('/admin');
	const links = [...new Set(await page.locator('a[href^="/admin/p/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href')!)))];
	expect(links.length).toBeGreaterThanOrEqual(15);
	for (const href of links) {
		const r = await page.goto(href);
		expect(r?.status(), href).toBeLessThan(400);
		await expect(page.locator('h1').first(), href).toBeVisible();
		await expect(page.getByText('Something went wrong'), href).toHaveCount(0);
		await axe(page, href);
	}

	// Uninstalled: the menu links go, and a page answers 404, its records kept.
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Terms', exact: true }).click();
	await expect(page.getByText('Terms is uninstalled.')).toBeVisible();
	await page.goto('/admin');
	expect(await page.locator('a[href="/admin/p/terms"]').count()).toBe(0);
	expect((await page.goto('/admin/p/terms'))?.status()).toBe(404);

	// Leave the program as it was found: every plugin uninstalled again, so later files book on a plain program
	// (Hours, Holds and the rest would otherwise refuse their bookings).
	await page.goto('/admin/settings/plugins');
	expect(await page.getByRole('button', { name: /^Uninstall / }).count()).toBeGreaterThan(20);
	for (let i = 0; i < ids.length; i++) {
		const b = page.getByRole('button', { name: /^Uninstall / }).first();
		if (!(await b.count())) break;
		const name = (await b.evaluate((el) => el.getAttribute('aria-label') ?? '')).replace(/^Uninstall /, '');
		await b.click();
		const anyway = page.getByRole('button', { name: 'Uninstall anyway' }).first();
		await expect(page.getByText(`${name} is uninstalled`).first().or(anyway)).toBeVisible();
		if (await anyway.isVisible()) await anyway.click();
		await expect(page.getByText(`${name} is uninstalled`).first()).toBeVisible();
	}
	expect(await page.getByRole('button', { name: /^Uninstall / }).count()).toBe(0);
});
