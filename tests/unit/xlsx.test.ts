// The Excel files: a real workbook (read back by Node's own unzip, part by part), text that never runs as a formula, and
// the same rows as the CSV; and a list from a workflow's step as columns and rows.
import { inflateRawSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { csvToXlsx, xlsx } from '../../src/lib/server/xlsx';
import { rowsOf } from '../../src/plugins/workflows/listed';

/** The files in a ZIP, from its own list at the end, each one's sum checked. */
function unzip(bytes: Uint8Array): Record<string, string> {
	const b = Buffer.from(bytes), end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')), out: Record<string, string> = {};
	let at = b.readUInt32LE(end + 16);
	for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
		expect(b.toString('latin1', at, at + 4)).toBe('PK\x01\x02');
		const sum = b.readUInt32LE(at + 16), size = b.readUInt32LE(at + 20), n = b.readUInt16LE(at + 28), start = b.readUInt32LE(at + 42), name = b.toString('utf8', at + 46, at + 46 + n);
		const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28), raw = inflateRawSync(b.subarray(from, from + size));
		expect(crc32(raw)).toBe(sum);
		expect(raw.length).toBe(b.readUInt32LE(at + 24));
		out[name] = raw.toString('utf8');
		at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
	}
	expect(at).toBe(end);
	return out;
}

describe('a workbook', () => {
	it('holds every part Excel asks for, with text as text and numbers as numbers', () => {
		const files = unzip(xlsx('Items: March/April [all] and then some more', ['Name', 'Qty'], [['=1+1 <b> & "é" \u0001', 3], ['007', null]]));
		expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
		const sheet = files['xl/worksheets/sheet1.xml'];
		expect(sheet).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt; &amp; &quot;é&quot; </t></is></c><c r="B2"><v>3</v></c>');
		expect(sheet).toContain('<c r="A3" t="inlineStr"><is><t xml:space="preserve">007</t></is></c></row>');
		expect(sheet).not.toContain('<f>');
		expect(sheet).toContain('<autoFilter ref="A1:B3"/>');
		const name = /sheet name="([^"]+)"/.exec(files['xl/workbook.xml'])![1];
		expect(name.length).toBeLessThanOrEqual(31);
		expect(name).not.toMatch(/[[\]:*?/\\]/);
	});

	it('reads a CSV: the guard quote goes, a code keeps its zeros, a count is a number', () => {
		const sheet = unzip(csvToXlsx('Items', "code,qty,note\r\n0012,4,'=SUM(A1)\r\n"))['xl/worksheets/sheet1.xml'];
		expect(sheet).toContain('>0012</t>');
		expect(sheet).toContain('<c r="B2"><v>4</v></c>');
		expect(sheet).toContain('>=SUM(A1)</t>');
	});

	it('names columns past Z', () => {
		expect(unzip(xlsx('Wide', Array.from({ length: 28 }, (_, i) => `h${i}`), []))['xl/worksheets/sheet1.xml']).toContain('r="AB1"');
	});
});

describe('a list as a spreadsheet', () => {
	const list = [{ id: 1, name: 'Ada', total_cents: 1250, borrower: { name: 'Sam' }, at: '2026-12-10T18:00:00.000Z' }, { id: 2, name: 'Bo', late: true, tags: ['a', 'b'] }];
	it('takes every plain field, or the ones named, in words', () => {
		expect(rowsOf(list, '', 'America/Los_Angeles')).toEqual({ header: ['Id', 'Name', 'Total', 'At', 'Late'], rows: [[1, 'Ada', 12.5, '2026-12-10 10:00', ''], [2, 'Bo', '', '', 'yes']] });
		expect(rowsOf(list, 'name, borrower.name, tags', 'UTC')).toEqual({ header: ['Name', 'Borrower Name', 'Tags'], rows: [['Ada', 'Sam', ''], ['Bo', '', 'a, b']] });
		expect(rowsOf(['x', 2], '', 'UTC')).toEqual({ header: ['Value'], rows: [['x'], [2]] });
		expect(rowsOf([], '', 'UTC').rows).toEqual([]);
	});
});
