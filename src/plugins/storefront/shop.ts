// The Storefront's pure parts (tests/unit/storefront.test.ts): addresses of products, reading the dates a customer
// picks, what "free" is shown, picture checks, and the structured data search engines read. No database, no core.
import { isEmailAddress } from '../../lib/email-address.ts';
import { formatMoney } from '../../lib/money.ts';
import { plainPicture, sniffImage, wrongKind } from '../../lib/images.ts';

/** What a shop line is for: a model, a kit model, or a package (the Packages plugin). */
export type Target = { kind: 'm' | 'k' | 'p'; id: number };
export const targetKey = (t: Target) => `${t.kind}${t.id}`;
export function readTarget(v: unknown): Target | null {
	const m = /^([mkp])(\d{1,9})$/.exec(String(v ?? ''));
	return m ? { kind: m[1] as Target['kind'], id: Number(m[2]) } : null;
}

/** "Cinema Camera Kit" → "cinema-camera-kit" (letters and digits, at most 60). */
export function slugify(name: string): string {
	return (
		name
			.normalize('NFKD')
			.replace(/[̀-ͯ]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60)
			.replace(/-+$/, '') || 'item'
	);
}
/** A product's page under the shop: `m12-cinema-camera` (at /gear/…), `packages/p3-interview-kit` (at /packages/…). */
export const productRest = (t: Target, name: string) => `${t.kind === 'p' ? 'packages/' : ''}${targetKey(t)}-${slugify(name)}`;
/** The product a shop address names (the slug may be stale, and `gear/` stood before it once: the key decides), or null. */
export function readProductRest(rest: string): Target | null {
	const m = /^(?:(?:gear|packages)\/)?([mkp]\d{1,9})(?:-[a-z0-9-]*)?$/.exec(rest);
	return m ? readTarget(m[1]) : null;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export function validDay(v: string): boolean {
	const m = DAY.exec(v);
	if (!m) return false;
	const [y, mo, d] = m.slice(1).map(Number);
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
const dayNumber = (v: string) => Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10))) / 86_400_000;

export interface Dates { from: string; to: string }
/** The pick-up and return dates a customer chose, checked: real dates, pick-up today or later, return on or after
 *  pick-up (the same day only when the return time is after the pick-up time), at most `maxDays` apart. Errors are
 *  keyed `from` and `to`, in plain words. `null` with no errors when neither is filled in (nothing chosen yet). */
/** The last day a rental can start, the same day two years on: a year typed wrong is a mistake, not a plan. */
const lastStart = (today: string) => `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
export function readDates(from: string, to: string, today: string, o: { maxDays: number; sameDay: boolean }): { ok: true; dates: Dates } | { ok: false; errors: Record<string, string> } | null {
	const f = from.trim(), t = to.trim();
	if (!f && !t) return null;
	const errors: Record<string, string> = {};
	if (!f) errors.from = 'Choose the day you will pick the gear up.';
	else if (!validDay(f)) errors.from = 'Choose a pick-up date from the calendar, like 2027-03-14.';
	else if (f < today) errors.from = 'That pick-up date has passed. Choose today or a later day.';
	else if (f > lastStart(today)) errors.from = 'That is more than two years away. Choose an earlier pick-up date.';
	if (!t) errors.to = 'Choose the day you will bring the gear back.';
	else if (!validDay(t)) errors.to = 'Choose a return date from the calendar, like 2027-03-16.';
	if (!errors.from && !errors.to) {
		const span = dayNumber(t) - dayNumber(f);
		if (span < 0) errors.to = 'The return date is before the pick-up date. Choose a later return date.';
		else if (span === 0 && !o.sameDay) errors.to = 'Bring it back on a later day than the pick-up. Choose the next day or later.';
		else if (span > o.maxDays) errors.to = `A rental can be at most ${o.maxDays} days. Choose an earlier return date.`;
	}
	return Object.keys(errors).length ? { ok: false, errors } : { ok: true, dates: { from: f, to: t } };
}

/** How many a customer is told are free: what the core says is free (never more), less what is already in this cart,
 *  never below 0, at most 99 (a shop doesn't count its shelves out loud past that). */
export function shownFree(available: number, inCart = 0): number {
	const a = Number.isFinite(available) ? Math.floor(available) : 0;
	return Math.max(0, Math.min(99, a - Math.max(0, Math.floor(inCart))));
}
/** What a page is given of it: the number, or with the shop's numbers hidden only 1 (free) or 0 (not). */
export const toldFree = (n: number, counts: boolean) => (counts ? n : Math.min(1, n));
export function freeWords(n: number, counts = true): string {
	if (!counts) return n > 0 ? 'Free for these dates' : 'Not free for these dates';
	if (n <= 0) return 'None free for these dates';
	return n >= 99 ? '99 or more free for these dates' : `${n} free for these dates`;
}

// The picture sniffer lives in src/lib/images.ts now (pictures of gear and damage photos use it too); kept here for the shop.
export { plainPicture, sniffImage };
export const PHOTO_MAX = 2 * 1024 * 1024;
export const PHOTO_SIDE_MAX = 6000;
/** Why a picture can't be kept, in words, or null. */
export function photoProblem(b: Uint8Array): string | null {
	if (!b.length) return 'Choose a picture to upload.';
	if (b.length > PHOTO_MAX) return 'That picture is over 2 MB. Save a smaller copy (1600 pixels wide is plenty) and upload that.';
	const s = sniffImage(b);
	if (!s) return wrongKind(b, 'Upload a JPEG, PNG or WebP picture.');
	if (!s.w || !s.h || s.w > PHOTO_SIDE_MAX || s.h > PHOTO_SIDE_MAX) return `That picture is ${s.w} × ${s.h} pixels; keep each side under ${PHOTO_SIDE_MAX}.`;
	return null;
}

// ---- Structured data (schema.org), plain objects the core escapes into data blocks. ----

export interface Place { name: string; street: string; city: string; region: string; postal: string; country: string; phone: string; lat: number | null; lng: number | null }
export type WeekHours = Partial<Record<number, { opens: string; closes: string }>>;
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** openingHoursSpecification from the Hours plugin's week (1 Monday … 7 Sunday), days with the same hours together. */
export function openingHours(week: WeekHours | null): Array<Record<string, unknown>> {
	if (!week) return [];
	const groups = new Map<string, string[]>();
	for (let d = 1; d <= 7; d++) {
		const s = week[d];
		if (!s) continue;
		const k = `${s.opens}-${s.closes === '24:00' ? '23:59' : s.closes}`;
		groups.set(k, [...(groups.get(k) ?? []), `https://schema.org/${DAYS[d - 1]}`]);
	}
	return [...groups].map(([k, days]) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens: k.split('-')[0], closes: k.split('-')[1] }));
}

export function localBusinessLd(p: Place, o: { company: string; url: string; image?: string | null; week: WeekHours | null }): Record<string, unknown> {
	return {
		'@context': 'https://schema.org',
		'@type': 'LocalBusiness',
		name: p.name ? `${o.company}, ${p.name}` : o.company,
		url: o.url,
		...(o.image ? { image: o.image } : {}),
		...(p.phone ? { telephone: p.phone } : {}),
		address: { '@type': 'PostalAddress', streetAddress: p.street, addressLocality: p.city, addressRegion: p.region, postalCode: p.postal, addressCountry: p.country },
		...(p.lat !== null && p.lng !== null ? { geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng } } : {}),
		...(o.week ? { openingHoursSpecification: openingHours(o.week) } : {})
	};
}

export function productLd(
	p: { name: string; description: string; url: string; image?: string | null; sku: string; brand: string; dayCents: number | null; currency: string; available: boolean | null }
): Record<string, unknown> {
	return {
		'@context': 'https://schema.org',
		'@type': 'Product',
		name: p.name,
		sku: p.sku,
		...(p.description ? { description: p.description } : {}),
		...(p.image ? { image: p.image } : {}),
		url: p.url,
		brand: { '@type': 'Brand', name: p.brand },
		// A day's rental is the offer: its price per day (unitCode DAY), when Pricing knows one.
		...(p.dayCents !== null
			? {
					offers: {
						'@type': 'Offer',
						url: p.url,
						priceCurrency: p.currency,
						price: (p.dayCents / 100).toFixed(2),
						priceSpecification: {
							'@type': 'UnitPriceSpecification', price: (p.dayCents / 100).toFixed(2), priceCurrency: p.currency, unitCode: 'DAY',
							referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'DAY' }
						},
						businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut',
						...(p.available === null ? {} : { availability: p.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' })
					}
				}
			: {})
	};
}

export function organizationLd(
	o: { company: string; url: string; description: string; founders: Array<{ name: string; role: string }>; staff: Array<{ name: string; role: string }> }
): Record<string, unknown> {
	const person = (x: { name: string; role: string }) => ({ '@type': 'Person', name: x.name, ...(x.role ? { jobTitle: x.role } : {}) });
	return {
		'@context': 'https://schema.org',
		'@type': 'Organization',
		name: o.company,
		url: o.url,
		...(o.description ? { description: o.description } : {}),
		...(o.founders.length ? { founder: o.founders.map(person) } : {}),
		...(o.staff.length ? { employee: o.staff.map(person) } : {})
	};
}

export const money = formatMoney;
/** A short description for search results: the first sentence or two, at most 155 characters, cut at a word. */
export function snippet(text: string, max = 155): string {
	const t = text.replace(/\s+/g, ' ').trim();
	if (t.length <= max) return t;
	const cut = t.slice(0, max - 1);
	return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[,.;:]$/, '')}…`;
}

/** The checkout's details about the customer, every problem at once (the core checks them again when it adds the
 *  borrower). Keys are the form's field names. `mails`: the program can send email. */
export function checkCustomer(f: { name: string; email: string; phone: string; company: string }, mails = false): Record<string, string> {
	const e: Record<string, string> = {};
	const name = f.name.trim(), email = f.email.trim(), phone = f.phone.trim(), company = f.company.trim();
	if (!name) e.name = 'Enter your name.';
	else if (name.length > 120) e.name = 'Keep your name under 120 characters.';
	if (!email) e.email = mails ? 'Enter your email address, so we can send your confirmation.' : 'Enter your email address, so we can reach you about your booking.';
	else if (email.length > 120 || !isEmailAddress(email)) e.email = 'That doesn’t look like an email address. It should look like name@example.com.';
	if (phone && (phone.length > 40 || !/^[+\d\s().-]+$/.test(phone) || (phone.match(/\d/g) ?? []).length < 7)) e.phone = 'Enter a phone number of digits, like 555 010 0199, or leave it empty.';
	if (company.length > 80) e.company = 'Keep the company name under 80 characters.';
	return e;
}

/** "10:00" → "10 AM", "16:30" → "4:30 PM". */
export function clockWords(hm: string): string {
	const m = /^(\d{2}):(\d{2})$/.exec(hm);
	if (!m) return hm;
	const h = Number(m[1]), mi = m[2];
	const h12 = h % 12 || 12;
	return `${h12}${mi === '00' ? '' : `:${mi}`} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "2027-03-14" → "Sunday, March 14, 2027". */
export function dayWords(d: string): string {
	const [y, m, dd] = d.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, dd, 12)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
/** Days counted on the calendar from pick-up to return (a same-day rental is 1). */
export function calendarDays(d: Dates): number {
	return Math.max(1, dayNumber(d.to) - dayNumber(d.from));
}

/** How long the email link that confirms a held order works. */
export const HELD_HOURS = 24;
