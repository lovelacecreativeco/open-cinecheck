// The left bar and the area's menu on a laptop with every plugin installed, and a fold opened before the page's
// script has loaded stays open.
import { test, expect } from '@playwright/test';
import { ready } from './helpers';

test('with every plugin on, the area menu fits a laptop and the current page is always in view', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	for (;;) {
		const btn = page.locator('li.plugin button[aria-label^="Install "]').first();
		if (!(await btn.count())) break;
		const name = ((await btn.getAttribute('aria-label')) ?? (await btn.textContent()) ?? '').replace(/^Install /, '').trim();
		await btn.click();
		await expect(page.getByText(`${name} is installed.`)).toBeVisible();
		// One that needs a key says which, and its settings are open there.
		if (name === 'Stripe payments') {
			await expect(page.getByText('Stripe payments is installed. Add its secret key below to switch it on.')).toBeVisible();
			await expect(page.locator('#plugin-stripe').getByLabel('Secret key', { exact: true })).toBeVisible();
		}
		// One that needs something filled in opens on its own page: back to the list for the next.
		if (!page.url().endsWith('/admin/settings/plugins')) await page.goto('/admin/settings/plugins');
	}
	// Installed or not, plugins stay under a heading per kind.
	await expect(page.getByRole('heading', { name: /^Money: prices, invoices and payments/, level: 2 })).toBeVisible();
	await expect(page.getByRole('heading', { name: /^Installed/, level: 2 })).toHaveCount(0);
	if (process.env.SHOTS_DIR) {
		for (const [w, h] of [[320, 568], [1920, 1080]]) {
			await page.setViewportSize({ width: w, height: h });
			await page.goto('/admin/settings/plugins');
			await page.screenshot({ path: `${process.env.SHOTS_DIR}/plugins-all-${w}x${h}.png`, fullPage: true });
			await page.goto('/admin');
			await page.screenshot({ path: `${process.env.SHOTS_DIR}/today-all-${w}x${h}.png`, fullPage: true });
		}
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/admin');
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/menu-1440x900.png` });
	}
	// The left bar lists the areas, all of them in sight; the menu beside it shows only the current area's links, with
	// the parts of a long area folded and only the current page's own views open, so the current page is always in sight.
	// Home has no menu beside it.
	const state = () =>
		page.evaluate(() => {
			const nav = document.querySelector('.nav')!;
			const nb = nav.getBoundingClientRect();
			const links = [...nav.querySelectorAll<HTMLElement>('.nav-list a')].filter((a) => a.offsetParent && !a.closest('details:not([open])'));
			const out = links.filter((a) => { const r = a.getBoundingClientRect(); return r.bottom > nb.bottom + 1 || r.top < nb.top - 1; }).length;
			const cur = nav.querySelector<HTMLElement>('a[aria-current=page]');
			const r = cur?.offsetParent ? cur.getBoundingClientRect() : null;
			const bar = [...document.querySelectorAll<HTMLElement>('.rail a')].filter((a) => a.offsetParent);
			const hidden = bar.filter((a) => a.getBoundingClientRect().bottom > innerHeight + 1).length;
			return { links: links.length, out, areas: bar.length, hidden, current: r ? r.top >= nb.top - 1 && r.bottom <= nb.bottom + 1 : null };
		});
	for (const [w, h] of [[1280, 600], [1366, 768], [1440, 900], [1920, 1080]]) {
		await page.setViewportSize({ width: w, height: h });
		for (const path of ['/admin/bookings', '/admin/settings', '/admin/p/rooms', '/admin/p/dashboards', '/admin/p/productions', '/admin/models']) {
			await page.goto(path);
			await expect(async () => {
				const s = await state();
				expect(s.areas, `${w}x${h} ${path}`).toBeGreaterThanOrEqual(11);
				expect(s.hidden, `${w}x${h} ${path}: areas out of view`).toBe(0);
				expect(s.links, `${w}x${h} ${path}`).toBeGreaterThanOrEqual(1);
				expect(s.links, `${w}x${h} ${path}: one area at a time`).toBeLessThanOrEqual(26);
				expect(s.current, `${w}x${h} ${path}`).toBe(true);
				// A short window may scroll the menu, but never past the page somebody is on.
				if (h >= 900) expect(s.out, `${w}x${h} ${path}: links out of view ${JSON.stringify(s)}`).toBe(0);
			}).toPass({ timeout: 3000 });
		}
	}
	await page.setViewportSize({ width: 1280, height: 720 });
});

test('folds opened before the script has loaded are still open after', async ({ page }) => {
	await ready(page);
	// The script is held back until the folds are open, however fast or slow this computer is.
	for (const [path, name] of [['/admin/settings/people', 'Add someone'], ['/admin/settings/rules', 'Add an exception'], ['/admin/borrowers', '']]) {
		let go = () => {};
		const gate = new Promise<void>((ok) => (go = ok));
		await page.route('**/_app/immutable/**/*.js', async (r) => {
			await gate;
			// A request the page dropped while it waited is already handled: nothing to continue.
			await r.continue().catch(() => undefined);
		});
		await page.goto(path, { waitUntil: 'commit' });
		if (name) {
			await page.locator('main summary', { hasText: name }).first().click();
			expect(await page.locator('html.js').count(), `${path}: opened before the script`).toBe(0);
		}
		// Every other plain fold on the page too. (A question before something is removed becomes a window of its own.)
		const opened = await page.evaluate(() => {
			const all = [...document.querySelectorAll<HTMLDetailsElement>('main details:not(.ui-confirm-fold)')];
			for (const d of all) d.open = true;
			return all.length;
		});
		if (name) expect(opened, path).toBeGreaterThan(0);
		go();
		await page.waitForFunction(() => document.documentElement.classList.contains('js'), null, { timeout: 20_000 });
		await page.waitForTimeout(300);
		const shut = await page.evaluate(() => [...document.querySelectorAll<HTMLDetailsElement>('main details:not(.ui-confirm-fold)')].filter((d) => !d.open).map((d) => d.querySelector('summary')?.textContent?.trim()));
		expect(shut, path).toEqual([]);
		await page.unroute('**/_app/immutable/**/*.js');
	}
});

test('text typed in a plugin form before the script has loaded is kept', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/p/rooms');
	if (!(await page.getByLabel('Who it’s for: a name', { exact: true }).count())) test.skip(true, 'Room bookings is not installed here');
	await page.route('**/_app/immutable/**', async (r) => {
		await new Promise((ok) => setTimeout(ok, 1500));
		await r.continue();
	});
	await page.goto('/admin/p/rooms', { waitUntil: 'commit' });
	const box = page.getByLabel('Who it’s for: a name', { exact: true });
	await box.fill('Typed early');
	await page.waitForFunction(() => document.documentElement.classList.contains('js'), null, { timeout: 20_000 });
	await page.waitForTimeout(500);
	await expect(box).toHaveValue('Typed early');
	await page.unroute('**/_app/immutable/**');
});

test('afterwards: every plugin uninstalled again, so later files book on a plain program', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins');
	expect(await page.getByRole('button', { name: /^Uninstall / }).count()).toBeGreaterThan(20);
	for (let i = 0; i < 200; i++) {
		const b = page.getByRole('button', { name: /^Uninstall / }).first();
		if (!(await b.count())) break;
		const name = ((await b.getAttribute('aria-label')) ?? '').replace(/^Uninstall /, '');
		await b.click();
		const anyway = page.getByRole('button', { name: 'Uninstall anyway' }).first();
		await expect(page.getByText(`${name} is uninstalled`).first().or(anyway)).toBeVisible();
		if (await anyway.isVisible()) await anyway.click();
		await expect(page.getByText(`${name} is uninstalled`).first()).toBeVisible();
	}
	expect(await page.getByRole('button', { name: /^Uninstall / }).count()).toBe(0);
});
