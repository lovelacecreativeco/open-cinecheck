// The papers of the counter itself, each a PDF with the program's letterhead: the day's list, the two forms to fill in by
// hand while the app is down, the card of codes beside the scanner, and somebody's backup codes.
import { dayText, dayYearText, whenText } from '../format.ts';
import { keepWords } from '../keep.ts';
import type { DocumentSpec, DocumentTable } from '../plugin-api.ts';
import { lower, type Terms } from '../terms.ts';
import { daySheet, type SheetRow } from './day-sheet.ts';
import type { Store } from './db.ts';
import { joinPdfs } from './document-pdf.ts';
import { coreFor } from './plugin-core.ts';
import { scanCommands } from './scan-commands.ts';
import { readSettings } from './settings.ts';
import { keepAtCounter } from './turnaround.ts';

/** A paper, or in words why it couldn't be made. */
export type Paper = { ok: true; pdf: Uint8Array } | { ok: false; message: string };
/** Which of the day's papers: the list, the form for gear going out, the one for gear coming back. */
export const DAY_PAPERS = ['list', 'out', 'back'] as const;
/** One of them. */
export type DayPaper = (typeof DAY_PAPERS)[number];

/** "2 × Light stand" and "Tripod (TRI-1)": the count and the code never end up on another line than the gear. */
const whole = (g: string) => g.replace(/^(\d+) × /, '$1\u00a0×\u00a0').replace(/ (\([^ )]+\))$/, '\u00a0$1');

/**
 * The day's list: who is late, who brings gear back and who picks up, each with a box to tick.
 * @param d The day, from `daySheet`.
 * @param o The day it is for, when it is printed, the program's words, and gear to keep at the counter.
 * @returns What the paper says, ready to be made into a PDF.
 */
export function daySpec(d: Awaited<ReturnType<typeof daySheet>>, o: { day: Date; now: Date; terms: Terms; keep: Awaited<ReturnType<typeof keepAtCounter>> }): DocumentSpec {
	const table = (rows: SheetRow[], when: string, at: (r: SheetRow) => string, out: boolean): DocumentTable => ({
		columns: [{ label: '', check: true, width: 0.3 }, { label: o.terms.booking, width: 1.8 }, { label: when, width: 1.65 }, { label: o.terms.gear, width: 3.4 }],
		rows: rows.map((r) => ({
			cells: [
				'', `#${r.id} ${r.borrower}`, whenText(at(r)),
				[
					...(out ? o.keep.filter((k) => k.from === r.id).map((k) => `${keepWords(k)}.`) : []), ...(r.partly ? ['Partly picked up. Still to hand over:'] : []), r.gear.map(whole).join(', ') || 'None listed'
				].join(' ')
			],
			sub: [r.phone]
		}))
	});
	const part = (title: string, rows: SheetRow[], when: string, at: (r: SheetRow) => string, out: boolean, none: string) =>
		({ heading: `${title} (${rows.length})`, ...(rows.length ? { table: table(rows, when, at, out) } : { text: none }) });
	const due = (r: SheetRow) => r.return_at;
	return {
		kind: 'day-list', title: 'The day', number: dayText(o.day),
		facts: [{ label: 'Late', value: String(d.late.length) }, { label: 'Due back', value: String(d.back.length) }, { label: 'Picking up', value: String(d.pickups.length) }],
		parties: [{ label: 'Printed', lines: [whenText(o.now), 'Anything done after that isn’t on it.'] }],
		parts: [
			part('Late', d.late, 'Was due', due, true, 'Nothing is late.'),
			...(d.dropped.length ? [part('Dropped off, to scan in', d.dropped, 'Dropped off', (r) => (r as SheetRow & { dropped_at?: string }).dropped_at ?? r.return_at, true, '')] : []),
			part('Due back', d.back, 'Due', due, true, 'Nothing else is due back.'),
			part('Picking up', d.pickups, 'Pickup', (r) => r.pickup_at, false, 'Nobody is picking up.')
		]
	};
}

/**
 * A form to fill in by hand while the app is down: one sheet, ruled to its foot.
 * @param which For gear going `out`, or coming `back`.
 * @param terms The program's words.
 * @param mayBackdate False for somebody who can't record an earlier return: the form says who can.
 * @returns What the paper says, ready to be made into a PDF.
 */
export const handSpec = (which: 'out' | 'back', terms: Terms, mayBackdate = true): DocumentSpec => which === 'out'
	? {
		kind: 'hand-out', title: 'Going out, by hand',
		intro: `One sheet a person. Copy the code from every label. When the app is back, make the ${lower(terms.booking)} and scan or type each code out.`,
		parts: [
			{ lines: ['Name', 'Phone or email', 'Date and time out', 'Due back', 'Handed over by', 'Signature'] },
			{ table: { columns: [{ label: 'Label code', width: 1 }, { label: 'What it is', width: 2.4 }], rows: [], ruled: true } }
		]
	}
	: {
		kind: 'hand-back', title: 'Coming back, by hand',
		intro: `Write the time on every line. When the app is back, open Scan, press “It came back earlier?”, give the time and scan.${mayBackdate ? '' : ' An administrator can do that part.'} Nobody is late for a day the app was down.`,
		parts: [
			{ lines: ['Date', 'Taken in by'] },
			{ table: { columns: [{ label: 'Time back', width: 0.8 }, { label: 'Label code', width: 1.2 }, { label: 'From', width: 1.6 }, { label: 'Damage', width: 2 }], rows: [], ruled: true } }
		]
	};

/**
 * What a counter needs to run a day from paper, as one file: the list and both forms, each with its own page numbers.
 * @param day Any moment of the day.
 * @param o `phones` puts phone numbers on the list; `mayBackdate` is false for somebody who can't record an earlier return;
 *   `only` leaves out the other papers.
 * @returns The file, or why it couldn't be made.
 */
export async function dayPdf(day: Date, o: { phones: boolean; mayBackdate?: boolean; only?: DayPaper | null; now?: Date }, s?: Store): Promise<Paper> {
	const now = o.now ?? new Date(), { terms } = await readSettings(s), core = coreFor(null, s), files: Uint8Array[] = [];
	for (const p of o.only ? [o.only] : DAY_PAPERS) {
		const r = await core.document(p === 'list' ? daySpec(await daySheet(day, { phones: o.phones, now }, s), { day, now, terms, keep: await keepAtCounter(day, { now }, s) }) : handSpec(p, terms, o.mayBackdate));
		if (!r.ok) return r;
		files.push(r.pdf);
	}
	return { ok: true, pdf: files.length > 1 ? await joinPdfs(files) : files[0] };
}

/** The command card: every code that does something when it is scanned, large enough for any scanner. */
export async function commandCardPdf(s?: Store): Promise<Paper> {
	return coreFor(null, s).document({
		kind: 'command-card', title: 'Command card', intro: 'Keep it beside the scanner. Scanning a code does what it says, in any box that takes labels.',
		parts: [{ codes: (await scanCommands(s)).map(({ code, label, says }) => ({ code, label, says })) }]
	});
}

/** What a backup code looks like (second-step.ts makes them). */
const CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
/**
 * Somebody's backup codes, to keep. The codes come from the page that shows them once: the program only has what it checks
 * them against, so nothing is looked up here and nothing is kept.
 * @param codes What the page sent.
 * @param name Whose they are.
 * @returns The file, or null when those aren't codes.
 */
export async function backupCodesPdf(codes: string[], name: string, now = new Date(), s?: Store): Promise<Paper | null> {
	if (!codes.length || codes.length > 20 || !codes.every((c) => CODE.test(c))) return null;
	return coreFor(null, s).document({
		kind: 'backup-codes', title: 'Backup codes', parties: [{ label: 'For', lines: [name] }], facts: [{ label: 'Made', value: dayYearText(now) }],
		intro: 'For a day without your phone: each of these signs you in once in place of your second step. Keep this sheet somewhere safe, away from your password.',
		table: { columns: [{ label: 'Used', check: true, width: 0.5 }, { label: 'Code', width: 5 }], rows: codes.map((c) => ['', c]) }
	});
}
