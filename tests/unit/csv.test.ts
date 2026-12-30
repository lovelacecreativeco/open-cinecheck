import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { kitModelName, parseCsv, planImport, readGearCsv } from '../../src/lib/csv';

describe('csv', () => {
	it('parses quotes and commas', async () => {
		expect(parseCsv('a,b\n"x, y","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"']]);
	});
	it('reads rows and reports problems by line', async () => {
		const { rows, problems } = readGearCsv('Name,Category,Serial,Qty,Kit\nTripod,Grip,,3,\n,Audio,,1,\nCamcorder,Cameras,SN1,2,\n');
		expect(rows).toHaveLength(1);
		expect(problems.map((p) => p.line)).toEqual([3, 4]);
	});
	it('kit model names drop the kit’s own number', async () => {
		expect(kitModelName('Camera kit 2')).toBe('Camera kit');
		expect(kitModelName('Audio kit B')).toBe('Audio kit');
		expect(kitModelName('Doc kit')).toBe('Doc kit');
	});
	it('one file adds so many items at most, however few its rows', () => {
		const file = (rows: number) => readGearCsv(`name,quantity\n${Array.from({ length: rows }, (_, i) => `Lamp ${i},200`).join('\n')}`);
		expect(file(25).rows).toHaveLength(25);
		expect(file(26)).toMatchObject({ rows: [], problems: [{ message: 'The file adds 5,200 items, and one file adds at most 5,000. Split it into smaller files.' }] });
	});
	it('plans the fixture', async () => {
		const { rows, problems } = readGearCsv(readFileSync('tests/fixtures/high-school-gear.csv', 'utf8'));
		expect(problems).toEqual([]);
		const plan = planImport(rows, { categories: ['Cameras'], models: ['Camcorder'], kits: [] });
		expect(plan.items).toBeGreaterThan(40);
		expect(plan.categories).not.toContain('Cameras');
		expect(plan.models.find((m) => m.name === 'Camcorder')?.isNew).toBe(false);
		expect(plan.kits.length).toBeGreaterThan(0);
	});
});
