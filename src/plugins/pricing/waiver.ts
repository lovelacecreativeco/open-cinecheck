// The damage waiver (Pricing): a line worth a percent of an invoice's rental lines, taxed with the rest. One rule for
// every invoice: one made at the counter (the Pricing setting, added by staff or by itself for a customer with no
// certificate of insurance) and one made by the Storefront's checkout (its own percent and name). The line's kind is
// `waiver`; it is worked out again from the rental lines whenever a draft's totals are, and an issued invoice keeps
// what it printed. Pure: tests/unit/waiver.test.ts.
import { bpPercent } from './totals.ts';
import { money } from './price.ts';

/** A percent kept in hundredths (1000 is 10%), held between 0 and 100%. */
export const cleanBp = (v: unknown) => (Number.isFinite(v) ? Math.round(Math.min(10000, Math.max(0, v as number))) : 0);

/** A waiver of `bp` hundredths of a percent of a rental, rounded to the cent. */
export const waiverCents = (rental: number, bp: number) => Math.round((Math.max(0, Math.round(rental)) * cleanBp(bp)) / 10000);

/** The waiver's name as a person typed it, or "Damage waiver". */
export const waiverName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Damage waiver';

/** The line's words: "Damage waiver (10% of the rental, $270.00)". */
export const waiverLabel = (name: string, bp: number, rental: number, currency: string) => `${waiverName(name)} (${bpPercent(cleanBp(bp))} of the rental, ${money(Math.max(0, rental), currency)})`;

/** The Pricing setting's waiver: its percent in hundredths (0 when off) and its name. */
export function waiverSetting(s: Record<string, unknown>): { bp: number; name: string; auto: boolean } {
	const pct = Number(s.waiver_pct ?? 0);
	return { bp: cleanBp(Math.round((Number.isFinite(pct) ? pct : 0) * 100)), name: waiverName(s.waiver_label), auto: s.waiver_auto === true };
}

/** Whether a new invoice gets the waiver by itself: the setting is on, set to add it, and the customer has no valid
 *  certificate of insurance on file (`certificate` is null when the Insurance plugin isn't installed: no certificate). */
export const autoWaiver = (setting: { bp: number; auto: boolean }, certificate: boolean | null) => setting.bp > 0 && setting.auto && certificate !== true;
