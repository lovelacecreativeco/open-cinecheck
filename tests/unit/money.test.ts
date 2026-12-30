// The one money parser and formatter (src/lib/money.ts), and every plugin's form path through it
// ("12,50" was once read as 1,250.00 in Projects and Suppliers, and "$" printed whatever the currency).
import { describe, expect, it } from 'vitest';
import { formatMoney, isCurrencyCode, moneyInputText, parseMoney } from '../../src/lib/money.ts';
import { moneyCents } from '../../src/lib/record-fields.ts';
import { parseMoney as pricingParse, money as pricingMoney } from '../../src/plugins/pricing/price.ts';
import { parseCents as projectsParse, money as projectsMoney } from '../../src/plugins/projects/rules.ts';
import { parseMoney as supplyParse, money as supplyMoney } from '../../src/plugins/supply/rules.ts';
import { readMoney as insuranceParse, certProblem } from '../../src/plugins/insurance/index.ts';
import { centsOf as incidentsParse, dollars } from '../../src/plugins/incidents/rules.ts';
import { money as crmMoney } from '../../src/plugins/crm/crm.ts';
import { money as shopMoney } from '../../src/plugins/storefront/shop.ts';

const CASES: [string, number][] = [
	['12,50', 1250],
	['0,5', 50],
	['€85,00', 8500],
	['1 234,56', 123456],
	['1 234,56', 123456], // no-break space
	['1 234,56', 123456], // narrow no-break space
	['1,234.56', 123456],
	['1.234,56', 123456],
	["1'234.56", 123456],
	['12.5', 1250],
	['$85', 8500],
	['85,00 €', 8500],
	['EUR 12.50', 1250],
	['.50', 50],
	['1,234', 123400]
];
const REFUSED = ['', 'abc', '-5', '1e3', '12.345', '12,345,6', '12 50', '1 23,45', '=1+1', '$', '1,2345'];

const parsers: [string, (v: string) => number | null][] = [
	['shared', (v) => parseMoney(v)],
	['record fields', moneyCents],
	['pricing', pricingParse],
	['projects', (v) => projectsParse(v)],
	['suppliers and consignments', supplyParse],
	['insurance', insuranceParse],
	['incidents', (v) => {
		const c = incidentsParse(v);
		return c === 'bad' ? null : c;
	}]
];

describe('typed money', () => {
	for (const [name, parse] of parsers) {
		it(`${name} reads decimal commas, points and grouped thousands the same`, () => {
			for (const [text, cents] of CASES) expect(parse(text), `${name}: ${text}`).toBe(cents);
		});
		it(`${name} refuses what isn't an amount`, () => {
			for (const text of REFUSED) if (text !== '' || name !== 'incidents') expect(parse(text), `${name}: ${JSON.stringify(text)}`).toBeNull();
		});
	}
	it('incidents keeps empty as "not known" and anything else wrong as bad', () => {
		expect(incidentsParse('')).toBeNull();
		expect(incidentsParse('  ')).toBeNull();
		expect(incidentsParse('12,3,4')).toBe('bad');
	});
	it('a limit refuses more than it', () => {
		expect(parseMoney('100.00', 9_999)).toBeNull();
		expect(parseMoney('99.99', 9_999)).toBe(9_999);
		expect(pricingParse('10 000 000,00')).toBeNull(); // over Pricing's 9,999,999.99
		expect(pricingParse('9 999 999,99')).toBe(999_999_999);
	});
});

describe('currency codes', () => {
	it('strips only a real code', () => {
		expect(parseMoney('EUR 12.50')).toBe(1250);
		expect(parseMoney('12,50 eur')).toBe(1250);
		expect(parseMoney('85 CHF')).toBe(8500);
		expect(parseMoney('USD12')).toBe(1200);
	});
	it('refuses words that are not currencies', () => {
		expect(parseMoney('100 off')).toBeNull();
		expect(parseMoney('5 pcs')).toBeNull();
		expect(parseMoney('abc 5')).toBeNull();
		expect(isCurrencyCode('off')).toBe(false);
		expect(isCurrencyCode('gbp')).toBe(true);
	});
});

describe('shown money', () => {
	it('follows the currency', () => {
		expect(formatMoney(125050)).toBe('$1,250.50');
		expect(formatMoney(125050, 'EUR')).toBe('€1,250.50');
		expect(formatMoney(1250, 'eur')).toBe('€12.50');
		expect(formatMoney(1250, 'XYZ')).toMatch(/12\.50/);
		expect(formatMoney(1250, 'not a code')).toBe('$12.50');
		expect(moneyInputText(1250)).toBe('12.50');
		expect(moneyInputText(null)).toBe('');
	});
	it('is the same function in every plugin', () => {
		for (const f of [pricingMoney, projectsMoney, supplyMoney, crmMoney, shopMoney]) expect(f(25000000, 'EUR')).toBe('€250,000.00');
		expect(dollars(25000000, 'EUR')).toBe('€250,000.00');
		expect(dollars(null, 'EUR')).toBe('');
		expect(certProblem({ expires_on: '2099-01-01', coverage_cents: 100 }, '2026-01-01', 500, 'EUR')).toContain('€1.00, less than the €5.00');
		expect(certProblem({ expires_on: '2099-01-01', coverage_cents: 100 }, '2026-01-01', 500)).toContain('$1.00');
	});
});
