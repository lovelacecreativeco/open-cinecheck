// The Items list and an item's page (DESIGN.md, Lists and Records): 17 rows on a small laptop, two-line rows on a
// phone, ticked rows bring their own bar, and an item's page says who has it and saves a section at a time, with
// JavaScript or without.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, axe, borrowerNamed, looseCodes, ready } from './helpers';

const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('the list fits a screen of rows, narrows by status, and fits a phone', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/items');
	const rows = await page.locator('tbody tr').count();
	const whole = await page.locator('tbody tr').evaluateAll((all) => all.map((r) => r.getBoundingClientRect()).filter((r) => r.bottom <= innerHeight).length);
	// The views have a line of their own at this width, so none is cut off: one row less.
	expect(whole).toBeGreaterThanOrEqual(Math.min(rows, 16));

	await page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: /^In service/ }).click();
	await expect(page).toHaveURL(/status=in_service/);
	await expect(page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: /^In service/ })).toHaveAttribute('aria-current', 'page');
	// A search keeps the status.
	await page.getByLabel('Code, serial, model or kit').fill('nothing is called this');
	await page.getByRole('button', { name: 'Find', exact: true }).click();
	await expect(page).toHaveURL(/status=in_service/);
	await expect(page.getByText('No item matches.')).toBeVisible();

	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		for (const width of [320, 768, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			await page.goto('/admin/items');
			expect(await wide(page), `${width}`).toBeLessThanOrEqual(1);
			await axe(page, `items ${width} ${scheme}`);
		}
	}
});

test('ticking rows brings their bar without moving the rows', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/items');
	const first = page.locator('tbody tr').first();
	const y = (await first.boundingBox())!.y;
	await page.locator('input[name="ids"]').nth(0).check();
	await page.locator('input[name="ids"]').nth(1).check();
	const bar = page.getByRole('group', { name: 'With the ticked items' });
	await expect(bar).toContainText('2 ticked');
	expect((await first.boundingBox())!.y).toBe(y);
	await axe(page, 'items ticked');
	await bar.getByRole('button', { name: 'Change them' }).click();
	await expect(page.locator('#bulk')).toBeVisible();
	await bar.getByRole('button', { name: 'Clear' }).click();
	await expect(bar).toHaveCount(0);
	await expect(page.locator('#bulk')).toBeHidden();
	await expect(page.locator('input[name="ids"]:checked')).toHaveCount(0);

	// Once a change is saved the ticks are gone, and the search and chips are back. On a phone the bar stays in view.
	await page.setViewportSize({ width: 390, height: 800 });
	const last = page.locator('input[name="ids"]').last();
	await last.check();
	await expect(bar.getByRole('button', { name: 'Change them' })).toBeInViewport();
	await bar.getByRole('button', { name: 'Change them' }).click();
	await page.locator('#bulk').getByLabel('Location').fill('Shelf 58');
	await page.locator('#bulk').getByRole('button', { name: /^Change/ }).click();
	await expect(page.getByText('Changed 1 item.')).toBeVisible();
	await expect(bar).toHaveCount(0);
	await expect(page.getByRole('navigation', { name: 'Show' })).toBeVisible();
	await page.getByLabel('Code, serial, model or kit').fill('x');
});

test('a list with several columns of the program’s own still shows who has it', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/items');
	// The real page's rules with extra columns put in, so no fields are left behind for the files after this one.
	const width = await page.evaluate(() => {
		const t = document.querySelector('.flat table')!;
		t.classList.add('many');
		t.closest('.table-wrap')!.classList.add('scrolls');
		for (let n = 0; n < 4; n++) {
			t.querySelector('colgroup')!.append(Object.assign(document.createElement('col'), { className: 'wide' }));
			for (const r of t.querySelectorAll('tr')) r.append(Object.assign(document.createElement('td'), { className: 'wide', textContent: 'Value' }));
		}
		return document.querySelector('tbody td.where')!.getBoundingClientRect().width;
	});
	expect(width).toBeGreaterThan(200);
	expect(await wide(page)).toBeLessThanOrEqual(1);
});

test('an item says who has it, and a section saves on its own', async ({ page, browser }) => {
	await ready(page);
	await borrowerNamed(page, 'Record Tester');
	const [code] = await looseCodes(page, '', 1);
	await page.goto(`/admin/items?q=${code}`);
	await page.locator('tbody a.code').click();
	await expect(page).toHaveURL(/\/items\/\d+$/);
	const item = page.url();
	await expect(page.locator('.whereabouts')).toContainText(/^\s*In\b/);

	// Notes, then details: neither empties the other.
	await page.getByRole('link', { name: /^(Add|Edit) notes$/ }).click();
	await page.getByRole('textbox', { name: 'Notes' }).fill('Tested by hand');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	// Said once: a reload doesn't say it again.
	await expect(page).toHaveURL(item);
	await page.reload();
	await expect(page.getByText('Saved.')).toHaveCount(0);

	// Without JavaScript the same links and forms work.
	const plain = await browser.newContext({ javaScriptEnabled: false });
	const p = await plain.newPage();
	await p.goto('/admin/signin');
	await p.getByLabel('Email').fill(ADMIN.email);
	await p.getByLabel('Password').fill(ADMIN.password);
	await p.getByRole('button', { name: 'Sign in' }).click();
	await p.goto(item);
	await p.getByRole('link', { name: 'Edit details' }).click();
	await p.getByLabel('Location').fill('Shelf 58');
	await p.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(p.getByText('Saved.')).toBeVisible();
	await expect(p.locator('.whereabouts')).toContainText('In, at Shelf 58');
	await expect(p.getByRole('region', { name: 'Notes' })).toContainText('Tested by hand');
	await plain.close();

	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			for (const at of [item, `${item}?edit=details`, `${item}?edit=notes`]) {
				await page.goto(at);
				expect(await wide(page), `${at} ${width}`).toBeLessThanOrEqual(1);
				await axe(page, `item ${width} ${scheme}`);
			}
		}
	}
});
