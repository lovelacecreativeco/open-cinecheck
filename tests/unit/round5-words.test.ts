// The site's own words on our pages and small wording: the program's terms reach plugin pages and
// descriptions (never codes or what people typed), a payment nobody gave a reference shows "—", a time zone reads as
// a place.
import { describe, expect, it } from 'vitest';
import { fillTerms, groupLabel, siteWords, takeVerb } from '../../src/lib/terms';
import { inSiteWords, zoneWords } from '../../src/plugins/kit';
import { shownRef } from '../../src/plugins/pricing/index';
import { templateFor } from '../../src/lib/templates';
import type { PageContext } from '../../src/lib/plugin-api';

const school = templateFor('high_school')!.terms;
const rental = templateFor('rental')!.terms;

describe('siteWords', () => {
	it('puts the program’s words in for booking, borrower and gear, each case and number', () => {
		expect(siteWords('Pass a booking from one borrower to another.', rental)).toBe('Pass a rental from one customer to another.');
		expect(siteWords('Before a booking’s first item goes out, the borrower signs. Bookings and Borrowers.', school)).toBe('Before a checkout’s first item goes out, the student signs. Checkouts and Students.');
		expect(siteWords('Gear goes out; the gear comes back.', templateFor('theater')!.terms)).toBe('Props goes out; the props comes back.');
	});
	it('leaves codes, addresses, placeholders and the verb alone', () => {
		const t = 'booking.created at /bookings/12 for {{borrower}} (borrower_id); people borrow';
		expect(siteWords(t, rental)).toBe(t);
	});
	it('says a word once when both come out the same', () => {
		expect(siteWords('Self-service screens for customers and borrowers', rental)).toBe('Self-service screens for customers');
		// What somebody wrote themselves keeps its words, beside one of ours too.
		expect(siteWords('Saved for the borrower: it goes on and on.', rental)).toBe('Saved for the customer: it goes on and on.');
	});
});

describe('menu labels, group and verb', () => {
	it('fills a menu label’s braces with the program’s words', () => {
		expect(fillTerms('{borrower} portal', school)).toBe('Student portal');
		expect(fillTerms('{borrower} portal', rental)).toBe('Customer portal');
		expect(fillTerms('Slack alerts', rental)).toBe('Slack alerts');
	});
	it('a class at a school, a company at a rental house, a group elsewhere; a rental house rents', () => {
		expect(groupLabel(school)).toBe('Class or group');
		expect(groupLabel(rental)).toBe('Company or group');
		expect(groupLabel(templateFor('library')!.terms)).toBe('Group');
		expect(takeVerb(rental)).toBe('rent');
		expect(takeVerb(school)).toBe('borrow');
	});
});

describe('a plugin’s pages in the site’s words', () => {
	const pages = inSiteWords({
		'': {
			load: () => ({
				title: 'Bookings this week',
				intro: 'Each booking and its borrower.',
				blocks: [
					{ type: 'table', caption: 'Bookings', columns: ['Booking', 'Borrower'], rows: [{ cells: ['Booking light kit', 'Ada'] }] },
					{ type: 'facts', items: [{ label: 'Gear out', value: 'A booking typed by someone' }] },
					{ type: 'bars', title: 'Most booked gear', items: [{ label: 'Gear bag', value: 2 }] },
					{ type: 'form', action: 'x', submit: 'Make the booking', fields: [{ name: 'booking', label: 'Which booking', type: 'text', value: 'booking' }] }
				]
			}),
			actions: { x: () => ({ ok: true, message: 'The booking is saved.' }) }
		}
	});
	const ctx = { terms: rental } as unknown as PageContext;
	it('changes our words, never the records', async () => {
		const r = (await pages[''].load!(ctx)) as { title: string; intro: string; blocks: Array<Record<string, unknown>> };
		expect(r.title).toBe('Rentals this week');
		expect(r.intro).toBe('Each rental and its customer.');
		expect(r.blocks[0]).toMatchObject({ caption: 'Rentals', columns: ['Rental', 'Customer'], rows: [{ cells: ['Booking light kit', 'Ada'] }] });
		expect(r.blocks[1]).toMatchObject({ items: [{ label: 'Gear out', value: 'A booking typed by someone' }] });
		expect(r.blocks[2]).toMatchObject({ title: 'Most booked gear', items: [{ label: 'Gear bag', value: 2 }] });
		expect(r.blocks[3]).toMatchObject({ submit: 'Make the rental', fields: [{ name: 'booking', label: 'Which rental', value: 'booking' }] });
		expect(await pages[''].actions!.x({ ...ctx, form: new FormData() })).toMatchObject({ message: 'The rental is saved.' });
	});
});

describe('small wording', () => {
	it('a time zone reads as a place', () => {
		expect(zoneWords('America/Los_Angeles')).toBe('Los Angeles time');
		expect(zoneWords('UTC')).toBe('UTC');
	});
	it('a payment with no reference typed shows a dash, a typed one shows as typed', () => {
		expect(shownRef('cash', 'cash-a25dd39fa912')).toBe('—');
		expect(shownRef('m_card', 'm_card-0123456789ab')).toBe('—');
		expect(shownRef('cash', 'RC-1042')).toBe('RC-1042');
		expect(shownRef('check', 'cash-a25dd39fa912')).toBe('cash-a25dd39fa912');
	});
});

