// What happens before labels are printed: each gets the design for its kind, and nothing a person needs is cut without
// being said. The PDF itself is read back to hold that.
import { beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { openStore, useStore, type Store } from '../../src/lib/server/db';
import { startingDesign } from '../../src/lib/server/label-design';
import { makeDesign, removeDesign } from '../../src/lib/server/label-designs';
import { BUILT_IN_GRIDS, sizeOf } from '../../src/lib/server/label-grids';
import { labelCards } from '../../src/lib/server/label-cards';
import { lossLines, planPrint, readChoice, smallLayout, testPage } from '../../src/lib/server/label-print';
import type { Label } from '../../src/lib/server/labels';
import { checkStock, gridSlots } from '../../src/lib/label-grid';
import { unknownIn, CORE_LABEL_FIELDS } from '../../src/lib/label-fields';
import { buildLook, startOf } from '../../src/lib/label-looks';
import { freshWhere } from '../fresh-db';
import { pdfPlaces, pdfText } from '../helpers/pdf-text';

let s: Store;
const roll = BUILT_IN_GRIDS.roll2x1, ROLL = { id: 'roll2x1', stock: null } as const;
beforeEach(async () => { s = await openStore(await freshWhere('cc-lprint')); useStore(s); });
const cable: Label = { kind: 'item', code: 'CBL001', name: 'XLR cable', serial: '', kit: '' }, kit: Label = { kind: 'kit', code: 'KIT001', name: 'Camera kit', serial: '' };
const usual = readChoice(null)!;
let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31, letters = (n: number) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(rnd() * 32)]).join('');

describe('what labels print with', () => {
	it('is the design for their kind, then the one for every label, then the built-in layout', async () => {
		const of = async () => { const p = (await planPrint([cable, kit], ROLL, usual, 'Lab', s))!; return [p.of(p.labels[0]), p.of(p.labels[1])].map((t) => t?.from?.look ?? null); };
		expect(await of()).toEqual([null, null]);
		const look = (l: 'code' | 'case' | 'large') => buildLook(sizeOf(roll), startOf(l)).template;
		await makeDesign('roll2x1', roll, { name: 'All', template: look('large'), isDefault: true }, null, s);
		const only = await makeDesign('roll2x1', roll, { name: 'Lids', kind: 'kit', template: look('case'), isDefault: true }, null, s);
		await makeDesign('roll2x1', roll, { name: 'Not by itself', kind: 'item', template: look('code') }, null, s);
		expect(await of()).toEqual(['large', 'case']);
		if (only.ok) await removeDesign(only.id, null, s);
		expect(await of()).toEqual(['large', 'large']);
	});

	it('a design picked by hand is used for the kind it is for, and one that is gone or for another size is refused', async () => {
		const r = await makeDesign('roll2x1', roll, { name: 'Small', kind: 'item', template: buildLook(sizeOf(roll), startOf('code')).template }, null, s), id = r.ok ? r.id : 0;
		const p = (await planPrint([cable, kit], ROLL, readChoice(String(id))!, 'Lab', s))!;
		expect([p.of(p.labels[0])?.from?.look, p.of(p.labels[1])]).toEqual(['code', null]);
		expect(await planPrint([cable], { id: 'sheet30', stock: null }, readChoice(String(id))!, 'Lab', s)).toBeNull();
		expect(await planPrint([cable], ROLL, readChoice('999')!, 'Lab', s)).toBeNull();
	});

	it('reads the choice an address carries, and nothing else', () => {
		expect(readChoice('')).toEqual({ design: 'usual', fit: false });
		expect(readChoice('12.fit')).toEqual({ design: { id: 12 }, fit: true });
		expect(readChoice('look:code')).toEqual({ design: { look: 'code' }, fit: false });
		for (const bad of ['look:nope', '-1', '1e3', 'usual ', 'look:', '../x']) expect(readChoice(bad), bad).toBeNull();
	});

	it('stripes that can’t be scanned are refused in words, with the width that would do', async () => {
		const long = { ...cable, code: 'GRIP-STAND-40-INCH-AB' };
		expect((await planPrint([cable, long], ROLL, readChoice('look:stripes')!, 'Lab', s))!.refused).toMatch(/^Stripes for GRIP-STAND-40-INCH-AB need a label at least \d\.\d+ in wide/);
		expect((await planPrint([cable], ROLL, readChoice('look:stripes')!, 'Lab', s))!.refused).toBeNull();
	});
});

describe('nothing is cut without a word', () => {
	it('every code, name and serial number is whole in the PDF, or its label is named with what it loses', async () => {
		await makeDesign('roll2x1', roll, { name: 'Tight', template: { elements: [{ type: 'qr', x: 0, y: 0, size: 0.5 }, { type: 'text', x: 0.6, y: 0, w: 0.7, h: 0.2, text: '{{code}}', size: 14 }, { type: 'text', x: 0.6, y: 0.3, w: 1.3, h: 0.3, text: '{{name}}', size: 12, fit: 'wrap' }, { type: 'text', x: 0.6, y: 0.7, w: 0.9, h: 0.15, text: 'SN {{serial}}', size: 9 }] } }, null, s);
		const labels: Label[] = Array.from({ length: 60 }, (_, i) => ({ kind: i % 5 ? 'item' : 'kit', code: letters(3 + Math.floor(rnd() * 20)), name: Array.from({ length: 1 + Math.floor(rnd() * 9) }, () => letters(2 + Math.floor(rnd() * 9))).join(' '), serial: i % 5 && rnd() < 0.7 ? letters(4 + Math.floor(rnd() * 30)) : '', kit: '' }));
		let said = 0, whole = 0;
		for (const how of ['', '.fit', '1', '1.fit', 'look:classic', 'look:classic.fit', 'look:name', 'look:code']) {
			const p = (await planPrint(labels, ROLL, readChoice(how)!, 'Lab', s))!, lost = new Map(lossLines(p.losses).map((l) => [l.code, l.words])), pages = await pdfText(await p.file());
			expect(pages).toHaveLength(labels.length);
			const shows = (l: Label, what: 'name' | 'serial') => { const t = p.of(l); return !t || t.elements.some((e) => e.type === 'text' && e.text.includes(`{{${what}}}`)); };
			p.labels.forEach((l, i) => {
				const text = pages[i].join('').replace(/\s/g, ''), has = (v: string) => text.includes(v.replace(/\s/g, ''));
				for (const [what, v, words] of [['code', l.code, 'its code'], ['name', l.name, 'its name'], ['serial', l.serial, 'serial number']] as const) {
					if (!v || (what !== 'code' && !shows(l, what))) continue;
					if (has(v)) { whole++; continue; }
					expect(lost.get(l.code), `${how || 'usual'}: ${what} ${v}`).toContain(words);
					said++;
				}
			});
		}
		expect(whole).toBeGreaterThan(500);
		expect(said).toBeGreaterThan(30);
	});

	it('smaller letters never lose more, and the cards say how many they help', async () => {
		const wordy = { ...cable, name: 'A very long name for a cable that goes on and on', serial: '0123456789012345678901234567890123456789' };
		for (const how of ['', 'look:classic', 'look:large']) {
			const a = (await planPrint([wordy, cable], ROLL, readChoice(how)!, 'Lab', s))!, b = (await planPrint([wordy, cable], ROLL, readChoice(`${how}.fit`)!, 'Lab', s))!;
			expect(b.losses.length).toBeLessThanOrEqual(a.losses.length);
		}
		const cards = await labelCards([wordy, cable], { id: 'roll2x1', stock: null } as never, 'Lab', s);
		expect(cards[0]).toMatchObject({ value: 'usual', name: 'The usual' });
		// Classic looks like what prints by itself, so it is left out until there is a design of one's own.
		expect(cards.map((c) => c.value)).toContain('look:large');
		expect(cards.map((c) => c.value)).not.toContain('look:classic');
		expect(cards.map((c) => c.value)).not.toContain('look:case');
	});

	it('a small label is laid out to fit, with what its stock prints, and nothing is cut without a word', async () => {
		const c = checkStock({ key: 'r', name: 'Four across', kind: 'roll', labelW: 0.75, labelH: 0.5, cols: 4, gapX: 0.125, left: 0.0625, rollW: 3.5, dpi: 203, lines: ['code', 'name', 'serial'] });
		if (!c.ok) throw new Error(JSON.stringify(c.errors));
		const gear: Label[] = [{ ...kit, name: 'Camera kit 1' }, { ...cable, name: 'Action camera', serial: 'ACT-5502' }, { ...cable, code: 'CBL002', name: 'XLR cable 25 ft' }];
		const p = (await planPrint(gear, { id: 'x:1', stock: c.stock }, usual, 'Lab', s))!;
		expect(p.losses).toEqual([]);
		expect(p.designed).toBe(false);
		const words = (await pdfText(await p.file())).flat().join(' ');
		for (const l of gear) expect(words).toContain(l.code);
		expect(words).not.toContain('…');
		// What the stock was told to leave off stays off.
		const bare = (await planPrint(gear, { id: 'x:1', stock: { ...c.stock, lines: ['code'] } }, usual, 'Lab', s))!;
		expect(JSON.stringify(bare.of(bare.labels[1]))).not.toMatch(/\{\{(name|serial)/);
		// A list of a kit's pieces has no room here: said, by its address too.
		expect((await planPrint(gear, { id: 'x:1', stock: c.stock }, readChoice('look:case')!, 'Lab', s))!.refused).toMatch(/at least 1 in wide/);
		expect((await planPrint(gear.slice(1), { id: 'x:1', stock: c.stock }, readChoice('look:case')!, 'Lab', s))!.refused).toBeNull();
		// The plain layout stays for every label with room for its words.
		expect(smallLayout(roll)).toBeNull();
		expect(smallLayout(BUILT_IN_GRIDS.sheet30)).toBeNull();
	});

	it('two ways to print that would come out the same are one card', async () => {
		for (const [name, kind, look] of [['Cables', 'item', 'code'], ['Lids', 'kit', 'case']] as const) await makeDesign('sheet30', BUILT_IN_GRIDS.sheet30, { name, kind, template: buildLook(sizeOf(BUILT_IN_GRIDS.sheet30), startOf(look)).template, isDefault: true }, null, s);
		const cards = async (l: Label[]) => (await labelCards(l, { id: 'sheet30', stock: null } as never, 'Lab', s)).map((c) => c.value);
		expect(await cards([cable, kit])).toEqual(['usual', 'look:classic', 'look:large', 'look:name', 'look:code', 'look:stripes']);
		expect(await cards([cable])).toEqual(['usual', 'look:classic', 'look:large', 'look:name', 'look:stripes']);
		const first = (await labelCards([cable, kit], { id: 'sheet30', stock: null } as never, 'Lab', s))[0];
		expect(first.designs.map((d) => d.name).sort()).toEqual(['Cables', 'Lids']);
		// A blank label is on nothing yet: no look that begins with a name.
		const blank = await cards([{ kind: 'blank', code: 'BLANK1', name: '', serial: '' }]);
		expect(blank).not.toContain('look:name');
		expect(blank).not.toContain('look:case');
	});

	it('says whether a design of yours was used, for the activity log', async () => {
		const designed = async (l: Label) => (await planPrint([l], ROLL, usual, 'Lab', s))!.designed;
		expect(await designed(cable)).toBe(false);
		await makeDesign('roll2x1', roll, { name: 'Cables', kind: 'item', template: buildLook(sizeOf(roll), startOf('code')).template, isDefault: true }, null, s);
		expect([await designed(cable), await designed(kit)]).toEqual([true, false]);
	});

	it('names a field that does not exist', () => {
		expect(unknownIn('Property of {{nope}} {{ Code }} {{serail}} {{nope}} {{gone.field}}', CORE_LABEL_FIELDS)).toEqual(['nope', 'serail', 'gone.field']);
	});

	it('on a sheet, every label’s words stand inside its own label, with a design and without', async () => {
		const many = Array.from({ length: 30 }, (_, i): Label => ({ ...cable, code: `CBL${100 + i}` })), slots = gridSlots(BUILT_IN_GRIDS.sheet30);
		for (const way of ['usual', 'look:large']) {
			const at = await pdfPlaces(await (await planPrint(many, { id: 'sheet30', stock: null }, readChoice(way)!, 'Lab', s))!.file());
			many.forEach((l, i) => {
				const p = at.find((x) => x.text === l.code)!, x = p.x / 72, y = 11 - p.y / 72;
				expect(x > slots[i].x && x < slots[i].x + slots[i].w && y > slots[i].y && y < slots[i].y + slots[i].h, `${way} ${l.code} at ${x}, ${y}`).toBe(true);
			});
		}
	});

	it('the test page holds a whole sheet of made-up labels', async () => {
		const pdf = (await testPage('sheet30', BUILT_IN_GRIDS.sheet30, 'look:classic', s))!;
		expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
		expect((await pdfText(pdf)).flat().filter((w) => /^TEST-\d+$/.test(w))).toHaveLength(30);
		expect(await testPage('sheet30', BUILT_IN_GRIDS.sheet30, '77', s)).toBeNull();
		expect(startingDesign(roll).elements.some((e) => e.type === 'qr')).toBe(true);
	});
});
