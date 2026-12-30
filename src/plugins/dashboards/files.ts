// A report or a dashboard as a file: a CSV with plain numbers for a spreadsheet, or a PDF with the program's letterhead. Both
// say what the page says, for whoever asks, over the same days.
import { capital } from '../../lib/text.ts';
import type { CoreApi, DocumentPart, DocumentTable, FigureUnit, PageContext, PluginFileOut, ReportAsk, ReportDays, ReportNow, StaffReports, WidgetBody } from '../../lib/plugin-api.ts';
import { at } from '../../lib/addresses.ts';
import { ROWS_AT } from '../../lib/widgets.ts';
import { changeWords, written } from '../../lib/figures.ts';
import { scaleOf } from '../../lib/chart.ts';
import { csvCell, toWall } from '../kit.ts';
import { DAYS, readDates, type Named } from '../report-days.ts';
import { readAsking } from './asking.ts';
import { boardBy, bodyOf, goalsOf, kindsFor, placedOn, type Board } from './boards.ts';
import { mine, namedDays } from './reports.ts';

/** A cell: how it reads, and the plain number behind it for a spreadsheet. */
interface Cell { text: string; raw?: number | null; figure?: boolean }
/** One part of a file. `only` leaves it out of the other kind. */
interface Sheet { heading: string; text?: string; chart?: DocumentPart['chart']; columns?: string[]; rows?: Cell[][]; only?: 'csv' | 'pdf' }
/** A file before it is one. */
export interface Paper { currency: string; title: string; days: string; was: string; at: string; sheets: Sheet[] }

/** The days with their dates: a file is read long after it was made. */
const spoken = (d: ReportDays) => capital(d.words === d.dates ? d.words : `${d.words}: ${d.dates}`);
/** The number as a spreadsheet wants it: money in whole units, two decimals at most. */
const plain = (v: number | null, unit: FigureUnit) => (v === null ? null : Math.round(unit === 'money' ? v : v * 100) / 100);
const cell = (text: string): Cell => ({ text });
const num = (shown: string, v: number | null, unit: FigureUnit): Cell => ({ text: shown, raw: plain(v, unit), figure: true });
const share = (v: number | null): Cell =>
	({ text: v === null ? '' : `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`, raw: v === null ? null : Math.round(v * 1000) / 10, figure: true });
const change = (v: number | null): Cell => ({ text: v === null ? '' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${changeWords(v)}`, raw: v === null ? null : Math.round(v * 1000) / 10, figure: true });

function drawn(
	now: Array<number | null>, was: Array<number | null> | undefined, days: { labels: string[]; now: string; was: string }, unit: FigureUnit,
	average: boolean, currency: string
): DocumentPart['chart'] | undefined {
	const all = [...now, ...(was ?? [])].filter((v): v is number => v !== null);
	if (now.length < 2 || !all.some((v) => v !== 0)) return undefined;
	const kind = { unit, ...(average ? { average: true as const } : {}) };
	return {
		labels: days.labels, now, ...(was ? { was, names: { now: days.now, was: days.was } } : {}),
		scale: scaleOf(Math.min(0, ...all), Math.max(0, ...all), all.every(Number.isInteger)).map((v) => ({ at: v, label: written(v, kind, currency, true) }))
	};
}

/** A report laid out for a file. */
export function reportPaper(r: ReportNow, reports: StaffReports, zone: string): Paper {
	const d = r.days, was = d.was ? capital(d.was.words) : '', over = r.figures.filter((f) => !f.now && f.series.length > 1), first = r.figures.find((f) => f.key === r.drawn), sheets: Sheet[] = [];
	if (r.unfinished) sheets.push({ heading: 'Not everything is counted yet', text: r.unfinished });
	sheets.push({
		heading: 'The figures', columns: ['Figure', 'Value', ...(d.was ? [was, 'Change'] : [])],
		rows: r.figures.map((f) =>
			[cell(f.now ? `${f.label} (now)` : f.label), num(f.shown, f.value, f.unit), ...(d.was ? [f.was_shown === null ? cell('') : num(f.was_shown, f.was, f.unit), change(f.change)] : [])])
	});
	if (first) sheets.push({
		heading: first.label, text: first.about, only: 'pdf',
		chart: drawn(first.series, d.was ? first.was_series : undefined, { labels: d.stretches.map((s) => s.label), now: capital(d.words), was }, first.unit, false, reports.currency)
	});
	const when = (list: typeof over): Pick<Sheet, 'columns' | 'rows'> =>
		({ columns: ['When', ...list.map((f) => f.label)], rows: d.stretches.map((s, i) => [cell(s.say), ...list.map((f) => num(reports.write(f.key, f.series[i]), f.series[i], f.unit))]) });
	if (over.length) sheets.push({ heading: `By ${d.every}`, only: 'csv', ...when(over) }, { heading: `By ${d.every}`, only: 'pdf', ...when(over.slice(0, 5)) });
	for (const p of r.parts) {
		// A figure about right now has nothing before to be held against.
		const shares = p.rows.some((x) => x.share !== null), held = !!d.was && p.rows.some((x) => x.was !== null);
		sheets.push({
			heading: p.title, columns: [p.by_label, 'Value', ...(shares ? ['Share'] : []), ...(held ? [was, 'Change'] : [])],
			rows: [
				...p.rows.map((x) =>
					[cell(x.label), num(x.shown, x.value, p.unit), ...(shares ? [share(x.share)] : []), ...(held ? [x.was_shown === null ? cell('') : num(x.was_shown, x.was, p.unit), change(x.change)] : [])]),
				...(p.more
					? [[
						cell(`${p.more.count.toLocaleString('en-US')} more`), p.more.shown ? num(p.more.shown, p.more.value, p.unit) : cell(''),
						...(shares ? [cell('')] : []), ...(held ? [cell(''), cell('')] : [])
					]]
					: [])
			]
		});
	}
	for (const l of r.lists) sheets.push({
		heading: `${l.title}${l.count > l.rows.length ? ` (the first ${l.rows.length} of ${l.count})` : ''}`, columns: l.columns,
		rows: l.rows.map((row) => row.map((c) => ({ text: c.text, ...(c.figure ? { figure: true } : {}) })))
	});
	return { currency: reports.currency, title: `${r.section_label}: ${r.title}`, days: spoken(d), was, at: toWall(new Date(r.at), zone).replace('T', ' '), sheets };
}

/** A dashboard laid out for a file: its widgets in their order, numbers standing next to each other in one table. */
export async function boardPaper(ctx: Pick<PageContext, 'db' | 'now' | 'zone'>, reports: StaffReports, b: Board, ask: ReportAsk): Promise<Paper> {
	const sheets: Sheet[] = [], days: ReportDays = (await reports.read([], ask)).days, was = days.was ? capital(days.was.words) : '';
	let numbers: Sheet | null = null;
	for (const w of placedOn(b, kindsFor(reports, await goalsOf(ctx, reports)))) {
		if (w.key === 'core.heading' || w.key === 'core.note') { numbers = null; if (w.text) sheets.push(w.key === 'core.heading' ? { heading: w.text } : { heading: '', text: w.text }); continue; }
		const body = await bodyOf(ctx, reports, w.key, { choice: w.choice, rows: 25, ask });
		if (!body) continue;
		const title = w.text || body.title || w.title;
		if (body.number) {
			if (!numbers) sheets.push((numbers = { heading: 'The figures', columns: ['Figure', 'Value', ''], rows: [] }));
			numbers.rows!.push([cell(title), { text: String(body.number.value), figure: true }, cell(body.number.hint ?? '')]);
			continue;
		}
		numbers = null;
		const c = body.chart, f = c?.figure;
		if (c && f && c.over === 'time') {
			const kind = { unit: f.unit, ...(f.average ? { average: true as const } : {}) }, say = (v: number | null) => written(v, kind, f.currency);
			sheets.push({
				heading: title,
				chart: drawn(c.items.map((x) => x.value), c.was?.items.map((x) => x.value), { labels: c.items.map((x) => x.label), now: capital(days.words), was }, f.unit, !!f.average, f.currency),
				columns: ['When', title], rows: c.items.map((x) => [cell(x.say ?? x.label), num(say(x.value), x.value, f.unit)])
			});
		} else if (c && f) sheets.push({ heading: title, columns: ['', 'Value'], rows: c.items.map((x) => [cell(x.label), num(x.shown ?? '', x.value, f.unit)]) });
		else sheets.push(
			body.rows?.length
				? { heading: title, columns: ['', '', ''], rows: body.rows.map((x) => [cell(x.text), cell(x.note ?? ''), { text: x.value ?? '', figure: true }]) }
				: { heading: title, text: body.empty ?? 'Nothing in these days.' }
		);
	}
	return { currency: reports.currency, title: b.name, days: spoken(days), was, at: toWall(ctx.now, ctx.zone).replace('T', ' '), sheets };
}

/** A figure that is only there in words (“$35,469.77”) as the number it is. Anything else in it (“3 days”, “62%”) and it stays as it reads. */
const MONEY = /^(-?)([^\d\s.,%+-]{1,4})?(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/u;
const bare = (c: Cell): string | number | null => {
	if (c.raw !== undefined) return c.raw;
	const m = c.figure ? MONEY.exec(c.text) : null;
	return m ? Number(`${m[1] || m[3]}${m[4].replaceAll(',', '')}${m[5] ?? ''}`) : c.text;
};
/** The file for a spreadsheet: one table under another, each with its heading, numbers without signs or commas. */
export function paperCsv(p: Paper): string {
	const line = (cells: Array<string | number | null>) => cells.map((c) => csvCell(c ?? '')).join(',');
	const money = p.sheets.some((s) => s.only !== 'pdf' && s.rows?.some((r) => r.some((c) => c.figure && MONEY.exec(c.text)?.[2])));
	const out = [line([p.title]), line(['Days', p.days]), ...(p.was ? [line(['Held against', p.was])] : []), line(['Counted', p.at]), ...(money ? [line(['Money in', p.currency])] : [])];
	for (const s of p.sheets) {
		if (s.only === 'pdf' || (!s.rows && !s.text)) continue;
		out.push('', ...(s.heading ? [line([s.heading])] : []));
		if (!s.rows) { out.push(line([s.text!])); continue; }
		out.push(line(s.columns!), ...s.rows.map((r) => line(r.map(bare))));
	}
	return `${out.join('\r\n')}\r\n`;
}
/** The same as a PDF. */
export async function paperPdf(core: CoreApi, p: Paper): Promise<{ ok: true; pdf: Uint8Array } | { ok: false; message: string }> {
	const table = (s: Sheet): DocumentTable | undefined =>
		(s.rows
			? {
				columns: s.columns!.map((label, i) =>
					({ label, width: i ? 1 : s.columns!.length > 4 ? 1.4 : 2.2, align: s.rows!.length && s.rows!.every((r) => r[i]?.figure || !r[i]?.text) ? 'right' as const : 'left' as const })),
				rows: s.rows.slice(0, 200).map((r) => r.map((c) => c.text))
			}
			: undefined);
	return core.document({
		kind: 'report', title: p.title, facts: [{ label: 'Days', value: p.days }, ...(p.was ? [{ label: 'Held against', value: p.was }] : []), { label: 'Counted', value: p.at }],
		parts: p.sheets.filter((s) => s.only !== 'csv').map((s) =>
			({
				...(s.heading ? { heading: s.heading } : {}), ...(s.text ? { text: s.text } : {}), ...(s.chart ? { chart: s.chart } : {}),
				...(s.rows?.length ? { table: table(s) } : s.rows ? { text: 'Nothing in these days.' } : {})
			}))
	});
}
/** The name a file is saved under. */
export const fileName = (title: string, ext: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report'}.${ext}`;

const missing = (words: string): PluginFileOut => ({ filename: 'none.txt', type: 'text/plain', body: words, missing: words });
/** What an address asks for as a file: the report in `name`, or the dashboard in `board`. */
async function asked(ctx: PageContext): Promise<Paper | null> {
	const reports = await mine(ctx), q = ctx.url.searchParams;
	if (!reports) return null;
	const named = await namedDays(ctx.core), key = (q.get('board') ?? '').slice(0, 40);
	if (key) { const b = await boardBy(ctx, key); return b && boardPaper(ctx, reports, b, readAsking(q, named, b).ask); }
	const r = await reports.report((q.get('name') ?? '').slice(0, 90), { ...readAsking(q, named).ask, top: ctx.url.pathname.endsWith('.pdf') ? 25 : 1000 });
	return r && reportPaper(r, reports, ctx.zone);
}
/** The days as the first Dashboard page's file is asked for them: so many days, or a first and a last one. */
export async function oldDays(ctx: Pick<PageContext, 'url' | 'core'>): Promise<{ days?: number; from?: string; to?: string; was?: Named }> {
	const q = (k: string) => (ctx.url.searchParams.get(k) ?? '').slice(0, 12), r = q('from') || q('to') ? readDates(q('from'), q('to')) : null;
	if (!r?.ok) return { days: !r && DAYS.includes(Number(q('days'))) ? Number(q('days')) : 30 };
	const named = await namedDays(ctx.core), i = named.findIndex((x) => x.from === r.from && x.to === r.to), was = i < 0 ? undefined : named.slice(i + 1).find((x) => x.to < r.from);
	return { from: r.from, to: r.to, ...(was ? { was } : {}) };
}
/** `report.csv`: the same question as the page, as a spreadsheet. */
export async function csvFile(ctx: PageContext): Promise<PluginFileOut> {
	const p = await asked(ctx);
	return p ? { filename: fileName(p.title, 'csv'), type: 'text/csv', body: paperCsv(p) } : missing('That report isn’t here, or your role can’t see it.');
}
/** `report.pdf`: the same as a paper to print or send. */
export async function pdfFile(ctx: PageContext): Promise<PluginFileOut> {
	const p = await asked(ctx);
	if (!p) return missing('That report isn’t here, or your role can’t see it.');
	const made = await paperPdf(ctx.core, p);
	return made.ok ? { filename: fileName(p.title, 'pdf'), type: 'application/pdf', body: made.pdf } : missing(made.message);
}
/** `widget.json`: what one widget of a dashboard shows, asked for by the page after it has opened. */
export async function widgetFile(ctx: PageContext): Promise<PluginFileOut> {
	const reports = await mine(ctx), q = ctx.url.searchParams, say = (v: unknown): PluginFileOut => ({ filename: 'widget.json', type: 'application/json', body: JSON.stringify(v) });
	if (!reports) return say({ title: '', body: null, failed: true });
	const b = await boardBy(ctx, (q.get('board') ?? '').slice(0, 40)), asking = readAsking(q, await namedDays(ctx.core), b ?? {});
	return say(await widgetNow(ctx, reports, { key: (q.get('key') ?? '').slice(0, 160), choice: q.get('choice'), size: q.get('size') ?? '' }, asking.ask, asking.query));
}
/** Links as they are on this computer: plugin pages stand under the staff's own address. */
function linked(b: WidgetBody): WidgetBody {
	const go = <T extends { href?: string }>(x: T): T => (x.href ? { ...x, href: at(x.href) } : x);
	return {
		...b, ...(b.number ? { number: go(b.number) } : {}), ...(b.rows ? { rows: b.rows.map(go) } : {}),
		...(b.chart ? { chart: { ...b.chart, items: b.chart.items.map(go) } } : {}), ...(b.links ? { links: b.links.map(go) } : {})
	};
}
/** One widget with its links made real, and a failure that costs only its own place. */
export async function widgetNow(ctx: Pick<PageContext, 'db'>, reports: StaffReports, w: { key: string; choice: string | null; size: string }, ask: ReportAsk, query: string) {
	try {
		const body = await bodyOf(ctx, reports, w.key, { choice: w.choice, rows: Object.hasOwn(ROWS_AT, w.size) ? ROWS_AT[w.size as 'half'] : 6, ask, query });
		return { title: body?.title ?? '', body: body ? linked(body) : { empty: 'Nothing to show.' }, failed: false };
	} catch (e) {
		console.error(`[dashboards] widget ${w.key} failed: ${(e as Error).message}`);
		return { title: '', body: null, failed: true };
	}
}
