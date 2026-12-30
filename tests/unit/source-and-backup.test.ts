// The footer's source link, the Backup card on each database, and small wording on Today and uninstall questions.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Today from '../../src/routes/admin/+page.svelte';
import { openStore } from '../../src/lib/server/db';
import { backupWay, DEFAULT_SOURCE_URL, docsUrl, sourceUrl } from '../../src/lib/server/source';
import { siteWords } from '../../src/lib/terms';
import { templateFor } from '../../src/lib/templates';
import { freshWhere } from '../fresh-db';

describe('where the source code is', () => {
	it('is the project’s repository unless SOURCE_URL names a fork', () => {
		expect(sourceUrl({})).toBe(DEFAULT_SOURCE_URL);
		expect(sourceUrl({ SOURCE_URL: '  ' })).toBe(DEFAULT_SOURCE_URL);
		expect(sourceUrl({ SOURCE_URL: 'https://git.example.org/us/gear/' })).toBe('https://git.example.org/us/gear');
		// Only a plain web address: anything else falls back rather than putting a script or a stray quote in a link.
		expect(sourceUrl({ SOURCE_URL: 'javascript:alert(1)' })).toBe(DEFAULT_SOURCE_URL);
		expect(sourceUrl({ SOURCE_URL: 'https://x.org/"><b>' })).toBe(DEFAULT_SOURCE_URL);
	});
	it('links a doc to its page on GitHub, or to the source elsewhere', () => {
		expect(docsUrl('database.md')).toBe(`${DEFAULT_SOURCE_URL}/blob/main/docs/database.md`);
		expect(docsUrl('database.md', 'https://git.example.org/us/gear')).toBe('https://git.example.org/us/gear');
	});
});

describe('Backup on each database', () => {
	it('SQLite downloads one file', () => {
		expect(backupWay('sqlite')).toEqual({ kind: 'download' });
	});
	it('Postgres offers no download: the pg_dump and pg_restore lines and the docs instead', () => {
		const w = backupWay('postgres');
		expect(w.kind).toBe('pg_dump');
		if (w.kind !== 'pg_dump') return;
		expect(w.backup).toBe('pg_dump -Fc "$DATABASE_URL" > cinecheck.dump');
		expect(w.restore).toContain('pg_restore');
		expect(w.docs).toBe(`${DEFAULT_SOURCE_URL}/blob/main/docs/database.md`);
	});
	it('the database these tests run on gets its own way (TEST_PG runs Postgres)', async () => {
		const s = await openStore(await freshWhere('cc-backup-way'));
		expect(backupWay(s.dialect).kind).toBe(s.dialect === 'sqlite' ? 'download' : 'pg_dump');
		expect(s.dialect).toBe(process.env.TEST_PG ? 'postgres' : 'sqlite');
	});
});

/** Home with nothing on it: these tests read what stands above the widgets. */
const home = { hello: 'Good morning', edit: null, own: false, widgets: [], shortcuts: [], offered: [], pages: [], group: '', q: '', firstIsOurs: false };

describe('wording', () => {
	const rental = templateFor('rental')!.terms;
	const today = (invoiceStatus: string | null) =>
		render(Today, {
			props: {
				data: {
					program: { name: 'Harbor Rentals' }, timeZone: 'UTC', terms: rental, staff: { all: true, perms: [] }, menu: [], waiting: [],
					counts: { items: 16, borrowers: 1, bookings: 1, out: 0, scans: 1, labels: 1 }, home,
					money: null, sample: { booking: 1, invoice: 1, invoiceStatus, company: null }, shop: true, welcome: false
				} as never,
				form: null
			}
		}).body;
	it('the sample card words its invoice by the invoice’s state', () => {
		expect(today('open')).toContain('take a payment on it');
		const paid = today('paid');
		expect(paid).toContain('The paid invoice');
		expect(paid).not.toContain('take a payment on it');
	});
	it('an uninstall question is said in the site’s own words', () => {
		const crm = 'One invoice is billed to a company: drafts go back to showing the borrower under Bill to until you install it again.';
		expect(siteWords(crm, rental)).toContain('showing the customer under Bill to');
		expect(siteWords('2 open invoices stop opening for their borrowers.', rental)).toBe('2 open invoices stop opening for their customers.');
	});
});
