// Label stocks: an administrator describes the label sheets and rolls the program buys by their numbers (page or roll
// width, how many across, label size, margins, gaps, the printer's dots per inch) and picks what prints on each (the QR's size; the code, name and serial
// beside it). Every stock is offered beside the two built-in formats wherever labels are printed (the Labels page,
// an audit, any plugin printing through `core.labelsPdf`), through the core's `labelFormats` hook. The core
// checks every number again (`checkStock`) and draws the grid; the QR holds the item's own code, as on every label.
// Audited with ids and counts only. No menu entry: it opens from the Labels page and its Open button.
import type { Block, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { checkStock, LABEL_LINES, stockWords, type LabelStock, type StockField } from '../../lib/label-grid.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { intOf, mig } from '../kit.ts';
import { pageApi } from './page-api.ts';
import { COLUMNS, formToStock, printerWords, ROLL, rollFields, type Row, rowToStock, SHEET, sheetFields, T, valuesOf } from './stocks.ts';
export { formToStock, rowToStock } from './stocks.ts';

export const ID = 'label-stocks';
const MAX_STOCKS = 50;

const FIELD_OF: Partial<Record<StockField, string>> = { lines: 'line_code' };

async function rowsOf(db: PluginDb): Promise<Row[]> {
	return db.all<Row>(`SELECT * FROM ${T} ORDER BY lower(name), id`);
}

/** A refused post: every field's problem under it, what was typed kept. */
function refused(f: FormData, errors: Partial<Record<StockField, string>>) {
	const out: Record<string, string> = {};
	for (const [k, msg] of Object.entries(errors)) out[FIELD_OF[k as StockField] ?? k] = msg!;
	const values: Record<string, string> = {};
	for (const k of ['name', 'kind', 'pageW', 'pageH', 'rows', 'cols', 'labelW', 'labelH', 'top', 'left', 'gapX', 'gapY', 'rollW', 'right', 'bottom', 'feed', 'dpi', 'qr']) values[k] = String(f.get(k) ?? '');
	for (const l of LABEL_LINES) values[`line_${l}`] = f.get(`line_${l}`) === 'yes' ? 'yes' : '';
	const n = Object.keys(out).length;
	return { ok: false, message: `Not saved: ${n === 1 ? 'one thing needs' : `${n} things need`} fixing, marked below.`, errors: out, values };
}

async function save(ctx: PageContext & { form: FormData }, id: number | null) {
	const c = checkStock(formToStock(ctx.form, id ? String(id) : 'new'));
	if (!c.ok) return refused(ctx.form, c.errors);
	const s = c.stock;
	const vals = valuesOf(s);
	return ctx.core.transaction(async () => {
		const clash = await ctx.db.get(`SELECT id FROM ${T} WHERE lower(name) = lower(?) AND id <> ?`, s.name, id ?? 0);
		if (clash) return refused(ctx.form, { name: 'Another label stock has that name. Give this one its own.' });
		if (id) {
			const r = await ctx.db.run(
				`UPDATE ${T} SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
				...vals, id
			);
			if (!r.changes) return { ok: false, message: 'That label stock was deleted.' };
			await ctx.core.audit('label_stock_saved', 'plugin', id, {});
			return { ok: true, message: `Saved ${s.name}. Print a test page again to check it. ${printerWords(s)}`, action: { label: 'Print a test page', href: `/p/${ID}/files/test.pdf?id=${id}&view=1`, print: true } };
		}
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T}`))?.n ?? 0);
		if (n >= MAX_STOCKS) return { ok: false, message: `At most ${MAX_STOCKS} label stocks. Delete one you don’t use first.` };
		const r = await ctx.db.run(
			`INSERT INTO ${T} (${COLUMNS.join(', ')}, created_at) VALUES (${COLUMNS.map(() => '?').join(', ')}, ?)`,
			...vals, ctx.now.toISOString()
		);
		await ctx.core.audit('label_stock_added', 'plugin', r.lastInsertRowid, {});
		return {
			ok: true, message: `Added ${s.name}. Print a test page to check it against a real ${s.kind}. ${printerWords(s)}`,
			action: { label: 'Print a test page', href: `/p/${ID}/files/test.pdf?id=${r.lastInsertRowid}&view=1`, print: true }
		};
	});
}

const base: Plugin = {
	id: ID,
	name: 'Label stocks',
	description: 'Describe the label sheets and rolls you buy by their numbers, choose what prints on them, and print on them from the Labels page.',
	version: 1,
	category: 'Gear care',
	bestFor: ['everyone'],
	icon: 'box',
	menu: [{ label: 'Label stocks', href: `/p/${ID}`, group: 'catalog', under: '/labels' }],
	adds: [
		'Your own label sheets: page size, rows, columns, label size, margins and gaps',
		'Rolls for a label printer: its dots per inch, the roll’s width, labels side by side, margins and gaps',
		'The QR size and which words print (code, name, serial)', 'A test page for each, and each stock offered wherever labels print'
	],
	migrations: [
		mig('001_stocks', `CREATE TABLE ${T} (
			id INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL CHECK (kind IN ('sheet', 'roll')),
			page_w DOUBLE PRECISION NOT NULL,
			page_h DOUBLE PRECISION NOT NULL,
			n_rows INTEGER NOT NULL,
			n_cols INTEGER NOT NULL,
			label_w DOUBLE PRECISION NOT NULL,
			label_h DOUBLE PRECISION NOT NULL,
			top_in DOUBLE PRECISION NOT NULL,
			left_in DOUBLE PRECISION NOT NULL,
			gap_x DOUBLE PRECISION NOT NULL,
			gap_y DOUBLE PRECISION NOT NULL,
			qr DOUBLE PRECISION NOT NULL,
			lines TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`),
		mig('002_rolls', `ALTER TABLE ${T} ADD COLUMN roll_w DOUBLE PRECISION;
ALTER TABLE ${T} ADD COLUMN right_in DOUBLE PRECISION;
ALTER TABLE ${T} ADD COLUMN bottom_in DOUBLE PRECISION;
ALTER TABLE ${T} ADD COLUMN feed TEXT;
ALTER TABLE ${T} ADD COLUMN dpi INTEGER;`)
	],
	hooks: {
		async labelFormats(ctx) {
			// The core checks each one again; a row that no longer passes is left out there.
			return { stocks: (await rowsOf(ctx.db)).map(rowToStock) as unknown as LabelStock[], manage: { label: 'Add or change label stocks', href: `/p/${ID}` } };
		}
	},
	files: {
		'test.pdf': {
			admin: true,
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const row = id ? await ctx.db.get<Row>(`SELECT * FROM ${T} WHERE id = ?`, id) : undefined;
				if (!row) return { filename: 'no-such-stock.txt', type: 'text/plain', body: 'That label stock was deleted.' };
				const r = await ctx.core.labelTestPdf(`${ID}:${row.id}`);
				if (!r.ok) return { filename: 'stock-problem.txt', type: 'text/plain', body: `${r.message} Open it under Label stocks and fix the numbers marked.` };
				return { filename: `test-page-${row.id}.pdf`, type: 'application/pdf', body: r.pdf };
			}
		}
	},
	pages: {
		'': {
			admin: true,
			adminActions: ['add', 'remove'],
			async load(ctx) {
				const rows = await rowsOf(ctx.db);
				const blocks: Block[] = [{ type: 'links', style: 'plain', items: [{ label: 'Back to Labels', href: '/labels' }] }];
				blocks.push({
					type: 'table',
					caption: 'Your label stocks',
					columns: ['Name', 'Layout', 'Set the printer to', 'Design', 'Test page'],
					empty: 'None yet. The Labels page offers the sheet of 30 and the 2 × 1 roll until you add one.',
					rows: rows.map((r) => {
						const c = checkStock(rowToStock(r));
						return {
							cells: [
								{ text: r.name, href: `/p/${ID}/edit?id=${r.id}` },
								c.ok ? stockWords(c.stock) : { text: 'Doesn’t fit: open it and fix the numbers', tone: 'danger' as const },
								c.ok ? `${c.stock.pageW} × ${c.stock.pageH} in, at 100%` : '',
								c.ok ? { text: `Design labels for ${r.name}`, href: `/labels/design?format=${ID}:${r.id}` } : '',
								c.ok ? { text: `Test page for ${r.name}`, href: `/p/${ID}/files/test.pdf?id=${r.id}` } : ''
							],
							actions: [{
								label: `Delete ${r.name}`, action: 'remove', values: { id: r.id },
								confirm: `Delete the label stock ${r.name}? Labels already printed don’t change.`, tone: 'danger' as const
							}]
						};
					})
				});
				blocks.push(
					{ type: 'form', id: 'roll', title: 'Add a roll', action: 'add', submit: 'Add the roll', layout: 'groups', fields: rollFields(ROLL) },
					{ type: 'form', id: 'add', title: 'Add a sheet', action: 'add', submit: 'Add the sheet', layout: 'groups', fields: sheetFields(SHEET) }
				);
				return {
					title: 'Label stocks',
					intro: 'The label sheets and rolls you buy, by the numbers on their box. Each one is offered on the Labels page beside the sheet of 30 and the 2 × 1 roll. Print a test page and hold it against the real thing before printing on it.',
					blocks
				};
			},
			actions: {
				add: (ctx) => save(ctx, null),
				async remove(ctx) {
					const id = intOf(ctx.form, 'id');
					const r = await ctx.db.run(`DELETE FROM ${T} WHERE id = ?`, id ?? 0);
					if (r.changes) await ctx.core.audit('label_stock_removed', 'plugin', id, {});
					return { ok: r.changes > 0, message: r.changes ? 'Deleted. Labels already printed don’t change.' : 'That label stock was already deleted.' };
				}
			}
		},
		edit: {
			admin: true,
			adminActions: ['save'],
			async load(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const row = id ? await ctx.db.get<Row>(`SELECT * FROM ${T} WHERE id = ?`, id) : undefined;
				if (!row) return {
					title: 'Label stock not found',
					blocks: [{ type: 'notice', tone: 'warn', title: 'That label stock was deleted.', action: { label: 'All label stocks', href: `/p/${ID}` } }]
				};
				const v = rowToStock(row);
				return {
					title: `Change ${row.name}`,
					intro: 'Changing the numbers changes what prints from now on. Print a test page again after a change.',
					blocks: [
						{
							type: 'links', style: 'plain',
							items: [{ label: 'All label stocks', href: `/p/${ID}` }, { label: 'Print a test page', href: `/p/${ID}/files/test.pdf?id=${row.id}&view=1`, print: true }]
						},
						{ type: 'form', id: 'save', action: 'save', submit: 'Save the changes', layout: 'groups', fields: [{ name: 'id', label: 'Stock', type: 'hidden', value: row.id }, ...(row.kind === 'roll' ? rollFields({ ...v, rollW: v.rollW ?? row.label_w, right: v.right ?? '', cols: v.rollW === undefined ? 1 : v.cols }) : sheetFields(v))] }
					]
				};
			},
			actions: {
				async save(ctx) {
					const id = intOf(ctx.form, 'id');
					if (!id) return { ok: false, message: 'That label stock was deleted.' };
					return save(ctx, id);
				}
			}
		}
	}
};

export const labelStocks: Plugin = withPageApi(base, pageApi);
