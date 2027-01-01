// Things line up (DESIGN.md, Rhythm): boxes side by side start on one line whatever the length of the words over them, no box,
// label or button lies over another or out of its card, and nothing runs off the side. On a desk and on a phone, every fold open.
import { expect, test, type Page } from '@playwright/test';
import { ready } from './helpers';

const PAGES = ['/admin', '/admin/bookings/new', '/admin/models', '/admin/items', '/admin/kits', '/admin/borrowers', '/admin/import', '/admin/paper', '/admin/labels/design', '/admin/me',
	'/admin/settings', '/admin/settings/home', '/admin/settings/rules', '/admin/settings/people', '/admin/settings/roles', '/admin/settings/email', '/admin/settings/activity', '/admin/settings/locations',
	'/admin/p/hours', '/admin/p/incidents', '/admin/p/holds', '/admin/p/dashboards/tracking', '/admin/p/crew/add', '/admin/p/staffing/schedule', '/admin/p/pricing/price-lists', '/admin/p/notify/choices'];

/** What doesn't line up on the page that is open, in words. */
const wrong = (page: Page) => page.evaluate(() => {
	const main = document.querySelector('main')!, out: string[] = [];
	for (const d of main.querySelectorAll<HTMLDetailsElement>('details:not([name])')) if (!d.querySelector(':scope > summary.btn')) d.open = true;
	const name = (e: Element) => `${e.tagName.toLowerCase()} “${(e.getAttribute('aria-label') || (e as HTMLInputElement).name || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}”`;
	// A menu that opens over the page (a filter, the columns) may lie over it.
	const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().height > 3 && e.getBoundingClientRect().width > 3
		&& !e.closest('svg, table, dialog, [popover], .page-head, details[open]:has(> summary.btn), .visually-hidden, .sr-only');
	// A row of buttons that is scrolled sideways on purpose runs on past its card.
	const slides = (e: Element): boolean => !!e.parentElement && (/auto|scroll/.test(getComputedStyle(e.parentElement).overflowX) || slides(e.parentElement));
	const all = [...main.querySelectorAll('.field > label, .field > legend, input:not([type=hidden]), select, textarea, .btn')].filter(seen).map((e) => ({ e, r: e.getBoundingClientRect() }));
	all.forEach(({ e, r }, i) => {
		for (const b of all.slice(i + 1)) {
			if (e.contains(b.e) || b.e.contains(e)) continue;
			if (Math.min(r.right, b.r.right) - Math.max(r.left, b.r.left) > 2 && Math.min(r.bottom, b.r.bottom) - Math.max(r.top, b.r.top) > 2) out.push(`${name(e)} lies over ${name(b.e)}`);
		}
		const card = e.closest('.card, .panel')?.getBoundingClientRect();
		if (card && r.right > card.right + 1 && !slides(e)) out.push(`${name(e)} sticks out of its card`);
	});
	for (const set of main.querySelectorAll('.field-set, .fields-grid, .row')) {
		const boxes = [...set.querySelectorAll(':scope > .field > :is(input:not([type=hidden], [type=checkbox], [type=radio]), select)')].filter(seen).map((e) => ({ e, r: e.getBoundingClientRect() }));
		boxes.slice(1).forEach((b, i) => {
			const a = boxes[i];
			if (Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 4 && Math.abs(a.r.top - b.r.top) > 1) out.push(`${name(b.e)} starts ${Math.round(b.r.top - a.r.top)} px off ${name(a.e)} beside it`);
		});
	}
	if (document.documentElement.scrollWidth > innerWidth) out.push(`runs ${document.documentElement.scrollWidth - innerWidth} px off the side`);
	return [...new Set(out)];
});

for (const [size, width, height] of [['a desk', 1440, 900], ['a phone', 390, 844]] as const) {
	test(`boxes, labels and buttons line up on ${size}`, async ({ page }) => {
		test.setTimeout(120_000);
		await page.setViewportSize({ width, height });
		await ready(page);
		const found: string[] = []; let read = 0;
		for (const url of PAGES) {
			const r = await page.goto(url);
			if (!r?.ok()) continue; // a plugin no earlier spec left installed
			read++;
			found.push(...(await wrong(page)).map((w) => `${url}: ${w}`));
		}
		expect(read, 'pages read').toBeGreaterThanOrEqual(18);
		expect(found).toEqual([]);
	});
}
test('a label that wraps doesn’t push its box below the next one', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/rules');
	const set = page.locator('.field-set.try');
	await set.locator('label').nth(1).evaluate((l) => { l.textContent = 'A name over a box that is far too long to stand on one line, as other languages and other people write them'; });
	const tops = await set.locator('.field > :is(select, input)').evaluateAll((b) => b.slice(0, 2).map((x) => Math.round(x.getBoundingClientRect().top)));
	expect(tops[0]).toBe(tops[1]);
});
