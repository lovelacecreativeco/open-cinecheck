import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsvFull, readGearCsv } from '../../src/lib/csv';

// Spreadsheets from the real world come in with semicolons, tabs, odd headers and the odd mistake.
describe('reading spreadsheets with any separator', () => {
	it('detects semicolons and tabs', async () => {
		expect(detectDelimiter('Name;Category;Qty\nTripod;Grip;2\n')).toBe(';');
		expect(detectDelimiter('Name\tCategory\tQty\nTripod\tGrip\t2\n')).toBe('\t');
		expect(readGearCsv('Name;Category;Qty\nTripod;Grip;2\n').rows).toHaveLength(1);
		expect(readGearCsv('Name\tCategory\tQty\nTripod\tGrip\t2\n').rows).toHaveLength(1);
	});
	it('says where a quote was never closed', async () => {
		expect(parseCsvFull('Name,Category\n"Tripod,Grip\nSlate,Grip\n').unclosed).not.toBeNull();
	});
	it('skips the row with the open quote instead of importing it, and says which columns were left out', async () => {
		const r = readGearCsv('Name,Category,Purchase Date\nSlate,Grip,2024\n"Lens 50mm,Lenses,,1,\n');
		expect(r.rows.map((x) => x.name)).toEqual(['Slate']);
		expect(r.columns?.ignored).toEqual(['Purchase Date']);
	});
	it('says a file starting PK is a spreadsheet, not a CSV', async () => {
		const r = readGearCsv('PK\u0003\u0004binary');
		expect(r.rows).toHaveLength(0);
		expect(r.problems.map((p) => p.message).join(' ')).toMatch(/CSV/);
	});
	it('names the row with a serial and a quantity over 1, and a serial twice in the file', async () => {
		const a = readGearCsv('Name,Category,Serial,Qty\nCamcorder,Cameras,SN1,2\n');
		expect(a.problems.map((p) => p.line)).toContain(2);
		const b = readGearCsv('Name,Category,Serial,Qty\nCamcorder,Cameras,SN1,1\nCamcorder,Cameras,SN1,1\n');
		expect(b.problems.map((p) => p.line)).toContain(3);
	});
});
