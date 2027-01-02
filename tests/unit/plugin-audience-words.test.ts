// The audience audit (opencinecheck.com/docs/developers/notes/plugin-audiences): a plugin both kinds of program use speaks each one's words. Its main
// page, opened at a rental house, never says student, class, teacher or school; opened at a school, never customer,
// rental or shop. School-only and rental-only plugins speak their own audience's words and aren't checked here.
import { beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { TEMPLATES } from '../../src/lib/templates';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const termsOf = (id: string) => TEMPLATES.find((t) => t.key === id)!.terms as unknown as Record<string, string>;
const SCHOOL_WORDS = /\b(students?|class(es)?|classroom|teachers?|instructors?|schools?|semesters?)\b/i;
const RENTAL_WORDS = /\b(customers?|rentals?|shop)\b/i;
// The API's page documents its own resources (bookings, borrowers) for programmers: names, not wording.
const RESOURCE_NAMES = new Set(['api']);
const shared = PLUGINS.filter((p) => p.pages?.[''] && (p.bestFor?.includes('everyone') || (p.bestFor?.includes('education') && p.bestFor?.includes('rental'))));

let s: Store;
beforeAll(async () => {
	s = await openStore(await freshWhere('audwords'));
	setPluginSource(() => PLUGINS);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'admin@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	for (const p of shared) await setEnabled(p.id, true, 1, s);
});
const open = async (id: string, terms: Record<string, string>) => {
	const p = PLUGINS.find((x) => x.id === id)!;
	const ctx: PageContext = { db: pluginDb(s), url: new URL(`http://x/p/${id}`), settings: {}, staffId: 1, staffRole: 'admin', terms, zone: 'UTC', now: new Date(), core: coreFor(1, s), can: () => true };
	const r = (await p.pages![''].load!(ctx)) as Record<string, unknown>;
	// Only words the page says: its title, intro and blocks, never the addresses of links.
	// Placeholders ({{borrower}}), event and code names (booking.created) are code, not wording.
	return JSON.stringify({ title: r.title, intro: r.intro, blocks: r.blocks }).replace(/"(href|action|id|name)":"[^"]*"/g, '').replace(/\{\{\w+\}\}/g, '').replace(/\b\w+\.\w+\b/g, '');
};

describe('shared plugins speak each audience’s words', () => {
	it.each(shared.map((p) => p.id))('%s at a rental house says nothing of schools', async (id) => {
		const text = await open(id, termsOf('rental'));
		expect(text.match(SCHOOL_WORDS)?.[0], text.slice(Math.max(0, text.search(SCHOOL_WORDS) - 80), text.search(SCHOOL_WORDS) + 80)).toBeUndefined();
	});
	it.each(shared.filter((p) => !RESOURCE_NAMES.has(p.id)).map((p) => p.id))('%s at a school says checkout and student, not booking and borrower', async (id) => {
		const text = await open(id, termsOf('high_school'));
		const re = /\b(bookings?|borrowers?)\b/i;
		expect(text.match(re)?.[0], text.slice(Math.max(0, text.search(re) - 80), text.search(re) + 80)).toBeUndefined();
	});
	it.each(shared.map((p) => p.id))('%s at a school says nothing of rentals', async (id) => {
		const text = await open(id, termsOf('high_school'));
		expect(text.match(RENTAL_WORDS)?.[0], text.slice(Math.max(0, text.search(RENTAL_WORDS) - 80), text.search(RENTAL_WORDS) + 80)).toBeUndefined();
	});
});

// Every plugin's card and settings, as Settings → Plugins shows them through the site's words: no placeholder left in
// braces, and at a school never "borrower" or "booking" (the swap reached every word it should).
describe('every plugin’s card and settings in the site’s words', () => {
	const cardText = (p: (typeof PLUGINS)[number]) => [p.description, ...(p.adds ?? []), ...(p.settings ?? []).flatMap((x) => [x.label, x.hint ?? '', ...((x as { options?: Array<{ label: string }> }).options ?? []).map((o) => o.label)])].join('\n');
	it.each(PLUGINS.filter((p) => !RESOURCE_NAMES.has(p.id)).map((p) => p.id))('%s', async (id) => {
		const { siteWords } = await import('../../src/lib/terms');
		const p = PLUGINS.find((x) => x.id === id)!;
		// {{borrower}} is a placeholder people type, not wording.
		const text = siteWords(cardText(p), termsOf('high_school')).replace(/\{\{\w+\}\}/g, '');
		expect(text.match(/(?<!\{)\{[a-z]+\}(?!\})/)?.[0], text).toBeUndefined();
		const re = /\b(bookings?|borrowers?)\b/i;
		expect(text.match(re)?.[0], text.slice(Math.max(0, text.search(re) - 80), text.search(re) + 80)).toBeUndefined();
	});
});

// Our own pages that describe rules and spreadsheets speak the site's words too, through the same siteWords the
// plugin cards use: the Rules page, Spreadsheets and the short gear list. Only what the page says is read (no tags,
// attributes or addresses), and names people type are never changed.
describe('Rules, Spreadsheets and Import in the site’s words', () => {
	// A column key in <code> is a name a file uses, not wording.
	const said = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<code[^>]*>[^<]*<\/code>/g, '').replace(/<[^>]+>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\s+/g, ' ');
	const BOOKING_WORDS = /\b(bookings?|borrowers?)\b/i;
	const near = (text: string, re: RegExp) => text.slice(Math.max(0, text.search(re) - 80), text.search(re) + 80);
	const sites = [['high_school', 'school'], ['rental', 'rental house']] as const;

	it.each(sites)('the Rules page at a %s', async (key) => {
		const { render } = await import('svelte/server');
		const Rules = (await import('../../src/routes/admin/settings/rules/+page.svelte')).default;
		const { RULES, valueWords } = await import('../../src/lib/rules');
		const terms = termsOf(key);
		const data = {
			terms, program: { name: 'Northside' }, canEdit: true, groups: [{ id: 1, name: 'Video 1', borrowers: 2 }], groupRows: { rows: [{ id: 1, name: 'Video 1', borrowers: 2 }], more: { key: 'more-groups', first: 25, step: 25, shown: 1, total: 1 } }, categories: [], models: [{ id: 1, name: 'Camera' }], kits: [], borrowers: [],
			rules: RULES.map((d) => ({ ...d, value: null, words: valueWords(d, null), exceptions: [], on: true })),
			only: [{ scope: 'model', scopeId: 1, name: 'Camera', groups: [{ id: 1, name: 'Video 1' }] }],
			tried: { errors: {}, ok: false, rows: RULES.map((d) => ({ label: d.label, value: valueWords(d, 3), why: 'The default for everyone', lost: '', ok: false, message: 'Not asked: staff are making it at the counter, and notice is asked only of borrowers.', skipped: true })), plugins: [] },
			tryValues: { t_borrower: '', t_gear: '', t_qty: '1', t_pickup: '', t_return: '', t_by: 'staff' },
			refusals: [{ id: 1, at: new Date().toISOString(), times: 1, bookingId: 3, borrower: '', staff: '', data: { rules: 'Longest checkout', said: 'Too long.' } }], allowed: [],
			alsoAsked: PLUGINS.filter((p) => p.hooks?.beforeBooking).map((p) => ({ id: p.id, name: p.name, about: p.description ?? '' }))
		};
		const text = said(render(Rules, { props: { data: data as never, form: null } }).body);
		expect(text).toContain('Try a checkout');
		expect(text.match(BOOKING_WORDS)?.[0], near(text, BOOKING_WORDS)).toBeUndefined();
		expect(text).not.toMatch(/shop or portal|group value/);
	});

	it.each(sites)('Spreadsheets at a %s: every sheet', async (key) => {
		const { render } = await import('svelte/server');
		const { useStore } = await import('../../src/lib/server/db');
		const { setSetting } = await import('../../src/lib/server/settings');
		const Sheets = (await import('../../src/routes/admin/sheets/+page.svelte')).default;
		const { load } = await import('../../src/routes/admin/sheets/+page.server');
		const { SHEETS } = await import('../../src/lib/sheets');
		useStore(s);
		await setSetting('terms', JSON.stringify(termsOf(key)), s);
		for (const sheet of SHEETS.map((x) => x.key)) {
			const data = await load({ url: new URL(`http://x/sheets?sheet=${sheet}`), locals: { staff: { id: 1, all: true, perms: [] } } } as never);
			// "Also read from:" lists header names a file may use: names, not wording.
			const text = said(render(Sheets, { props: { data: { ...data, terms: termsOf(key), program: { name: 'Northside' } } as never, form: null } }).body).replace(/Also read from: [^.]*\./g, '');
			expect(text.match(BOOKING_WORDS)?.[0], `${sheet}: ${near(text, BOOKING_WORDS)}`).toBeUndefined();
		}
	});

	it.each(sites)('the short gear list at a %s', async (key) => {
		const { render } = await import('svelte/server');
		const Import = (await import('../../src/routes/admin/import/+page.svelte')).default;
		const text = said(render(Import, { props: { data: { terms: termsOf(key), program: { name: 'Northside' }, done: null, undone: false, recent: [] } as never, form: null } }).body);
		expect(text).toContain('Spreadsheets');
		expect(text.match(BOOKING_WORDS)?.[0], near(text, BOOKING_WORDS)).toBeUndefined();
	});
});
