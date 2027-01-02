// The counter's own papers as PDFs: the day's list, the two forms to fill in by hand, the command card, and backup codes.
// And that nothing in the app prints a web page any more.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { backupCodesPdf, commandCardPdf, dayPdf, type Paper } from '../../src/lib/server/counter-papers';
import { renderDocument } from '../../src/lib/server/document-pdf';
import { scanCommands } from '../../src/lib/server/scan-commands';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';

let s: Store, who = 0, model = 0;
const now = new Date('2027-03-10T17:00:00Z'), at = (h: number) => new Date(+now + h * 3_600_000);
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-counter-papers'));
	useStore(s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('name', 'Harbor Rentals'), ('time_zone', 'UTC')`, s);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 's@example.org', 'x', 'admin', ${now.toISOString()})`, s);
	who = (await run(sql`INSERT INTO borrowers (name, phone, created_at) VALUES ('Ada Park', '555 010 0100', ${now.toISOString()})`, s)).lastInsertRowid;
	model = await modelId('Light stand', 'Grip', s);
	await addItems(model, 6, [], null, s, null, ['STD-1', 'STD-2', 'STD-3', 'STD-4', 'STD-5', 'STD-6']);
});
const book = async (from: number, to: number, qty: number) => {
	const r = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(to), lines: [{ target: { modelId: model }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const made = (r: Paper | null) => { if (!r?.ok) throw new Error(JSON.stringify(r)); return r.pdf; };
/** Each page's words, with one kind of space. */
const words = async (r: Paper | null) => (await pdfText(made(r))).map((p) => (Array.isArray(p) ? p.join(' ') : String(p)).replace(/[\s\u00a0]+/g, ' '));

describe('the day on paper', () => {
	it('is the list and both forms, a sheet each; who is late, due and picking up, with codes; numbers only for who may see them', async () => {
		const late = await book(-60, -20, 1), due = await book(-30, 2, 1);
		await book(1, 30, 2);
		for (const [id, code] of [[late, 'STD-1'], [due, 'STD-2']] as const) expect((await scanOut(id, code, 1, at(-30), s)).ok).toBe(true);
		const [list, out, back, ...more] = await words(await dayPdf(now, { phones: true, now }, s));
		expect(more).toEqual([]);
		for (const w of ['Harbor Rentals', 'The day', 'Late (1)', 'Due back (1)', 'Picking up (1)', 'Ada Park', '555 010 0100', '(STD-1)', '(STD-2)', '2 × Light stand']) expect(list, w).toContain(w);
		expect(out).toContain('Going out, by hand');
		expect(out).toContain('Signature');
		expect(back).toContain('Coming back, by hand');
		expect(back).not.toContain('An administrator');
		const plain = await words(await dayPdf(now, { phones: false, mayBackdate: false, now }, s));
		expect(plain[0]).not.toContain('555');
		expect(plain[2]).toContain('An administrator can do that part.');
	});
	it('one of them alone; a quiet day says so', async () => {
		const only = await words(await dayPdf(now, { phones: true, only: 'list', now }, s));
		expect(only).toHaveLength(1);
		for (const w of ['Nothing is late.', 'Nothing else is due back.', 'Nobody is picking up.']) expect(only[0]).toContain(w);
		expect((await words(await dayPdf(now, { phones: true, only: 'back', now }, s)))[0]).toContain('Time back');
	});
	it('a long list runs on to more sheets, with every booking on it', async () => {
		await addItems(model, 70, [], null, s);
		for (let i = 0; i < 60; i++) await book(1, 30, 1);
		const list = await words(await dayPdf(now, { phones: true, only: 'list', now }, s));
		expect(list.length).toBeGreaterThan(1);
		expect(list.join(' ').match(/Ada Park/g)).toHaveLength(60);
	});
});

describe('the command card and backup codes', () => {
	it('the card has every command, in words and as a code', async () => {
		const card = (await words(await commandCardPdf(s))).join(' '), all = await scanCommands(s);
		expect(all.length).toBeGreaterThan(3);
		for (const c of all) expect(card, c.code).toContain(c.code);
	});
	it('prints the codes it is sent, for whom, and nothing that isn’t one', async () => {
		const codes = Array.from({ length: 10 }, (_, i) => `ABCD-EFGH-${1000 + i}`);
		const sheet = (await words(await backupCodesPdf(codes, 'Ada Park', now, s))).join(' ');
		for (const w of ['Backup codes', 'Ada Park', ...codes]) expect(sheet).toContain(w);
		for (const bad of [[], ['Call 555 to win'], [...codes, '<b>'], Array.from({ length: 21 }, () => codes[0])]) expect(await backupCodesPdf(bad, 'Ada Park', now, s)).toBeNull();
	});
});

describe('the parts of a paper', () => {
	const base = { kind: 'form', title: 'Form' }, letterhead = { name: 'Harbor Rentals', accent: '#1e5bc6', lines: [], logo: null };
	it('a ruled table fills the sheet it is on and never starts another', async () => {
		const pdf = await renderDocument({ ...base, parts: [{ table: { columns: [{ label: 'Code' }, { label: 'What' }], rows: [], ruled: true } }] }, letterhead);
		expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
	});
	it('body words keep their paragraphs and run on to the next sheet', async () => {
		const body = Array.from({ length: 90 }, (_, i) => `Line ${i + 1} of the message`).join('\n');
		const pages = (await pdfText(await renderDocument({ ...base, parts: [{ heading: 'Ada', body }] }, letterhead))).map(String);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages.join(' ')).toContain('Line 90 of the message');
	});
});

it('nothing prints a web page: what is for paper is a PDF', () => {
	const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(svelte|ts|js)$/.test(f) ? [p] : []; });
	expect(files('src').filter((f) => /\b(window|globalThis|self)\.print\b|(?<![\w.$])print\(\)/.test(readFileSync(f, 'utf8')))).toEqual([]);
});
