// Home's figures count everything that is late or due back, not the ten rows the list under them starts with.
import { expect, test } from '@playwright/test';
import { borrowerNamed, ready } from './helpers';

test('with more than ten late, Needs attention says how many there are, not how many it lists', async ({ page }) => {
	test.skip(!!process.env.E2E_PG, 'Makes bookings overdue by writing to the SQLite test database.');
	await ready(page);
	await borrowerNamed(page, 'Late Lee');
	const { default: Database } = await import('better-sqlite3');
	const db = new Database(process.env.E2E_DB ?? 'test-data/e2e.db');
	const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
	const who = (db.prepare(`SELECT id FROM borrowers WHERE name = 'Late Lee'`).get() as { id: number }).id;
	const add = db.prepare(`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (?, ?, ?, 'out', ?)`);
	const made: number[] = [];
	try {
		for (let i = 0; i < 11; i++) made.push(Number(add.run(who, at(-72), at(-24 - i), at(-72)).lastInsertRowid));
		const all = (db.prepare(`SELECT count(*) AS n FROM bookings WHERE status = 'out' AND return_at < ?`).get(at(0)) as { n: number }).n;
		expect(all).toBeGreaterThan(10);
		await page.goto('/admin');
		await expect(page.locator('main').getByText(new RegExp(`\\b${all.toLocaleString('en-US')} \\S+ overdue`)).first()).toBeVisible();
	} finally {
		for (const id of made) db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
		db.close();
	}
});
