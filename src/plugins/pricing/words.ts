// Words and marks that every page about an invoice shares.
import type { Block } from '../../lib/plugin-api.ts';
import { notice } from '../kit.ts';
import { madeUpRef } from './cash-rules.ts';
import type { Core } from './invoices.ts';
import { money } from './price.ts';
import { roundToCurrency } from '../pay-kit.ts';

export const KINDS: Record<string, string> = {
	rental: 'Rental', late: 'Late fee', damage: 'Damage', loss: 'Lost gear', other: 'Other', discount: 'Discount', service: 'Service',
	waiver: 'Damage waiver'
};
export const STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = {
	draft: { text: 'Draft', tone: 'info' },
	open: { text: 'Open', tone: 'warn' },
	paid: { text: 'Paid', tone: 'ok' },
	void: { text: 'Void', tone: 'danger' }
};
/** "Sat, Dec 5, 2026": paper someone keeps says the year. */
export const fullDay = (iso: string, tz: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: tz });

/** Said beside a PDF download when something on it is in a script the PDF fonts don't have (Greek, Chinese…): those
 *  characters print as "?" on the PDF, though the page shows them. Nothing when all print. */
export async function printNote(core: Core, texts: string[]): Promise<Block | null> {
	const bad = (await core.unprintable?.(texts)) ?? [];
	if (!bad.length) return null;
	return notice('warn', 'Some characters can’t print on the PDF', `${bad.slice(0, 12).join(' ')}${bad.length > 12 ? ' and others' : ''} print as “?” on the PDF. This page shows them as they are.`);
}
/** A payment's reference as shown: "—" when nobody typed one (the record keeps a made-up one, "cash-a25dd39fa912",
 *  only so each payment is unique). */
export const shownRef = (provider: string, ref: string) => (madeUpRef(provider, ref) ? '—' : ref);

/** How a payment came, as people write it ("stripe" read as a word in the list). */
export const PROVIDER: Record<string, string> = {
	stripe: 'Stripe', paypal: 'PayPal', cash: 'Cash', check: 'Check', card: 'Card at the counter', transfer: 'Bank transfer', other: 'Other',
	refund: 'Refund'
};
/** Said when an amount has more decimal places than the currency (¥12.50). */
export const fractionWords = (cur: string) => `${cur} amounts are whole numbers here, like ${money(roundToCurrency(2500, cur), cur)}.`;
