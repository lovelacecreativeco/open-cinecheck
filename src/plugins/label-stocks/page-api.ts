// Label stocks in the API (src/lib/page-api.ts): the same buttons and the same checks as the page.
import { Bad, S } from '../../lib/api-kit.ts';
import { oneBox, textBox, wholeBox, yesBox, type Box, type PageApi } from '../../lib/page-api.ts';
import { LIMITS } from '../../lib/label-grid.ts';
import { rowToStock, T, type Row } from './stocks.ts';

const inches = (form: string, min: number, max: number, description = '', required = false): Box => ({
	box: form, schema: { type: 'number', minimum: min, maximum: max, ...(description ? { description } : {}) }, required, write: (v, n) => {
		if (typeof v !== 'number' || v < min || v > max) throw new Bad(`\`${n}\` must be a number of inches from ${min} to ${max}.`, n);
		return String(v);
	}
});
const { margin, gap, page, labelW, labelH } = LIMITS;
const size = (needed: boolean): Record<string, Box> => ({
	name: textBox('name', LIMITS.name, 'What staff choose on the Labels page.', needed),
	label_width: inches('labelW', labelW.min, labelW.max, '', needed), label_height: inches('labelH', labelH.min, labelH.max, '', needed),
	across: wholeBox('cols', LIMITS.cols.min, LIMITS.cols.max, 'Labels side by side.'), gap_across: inches('gapX', gap.min, gap.max, 'Between labels side by side.'),
	left: inches('left', margin.min, margin.max, 'Left margin.'), top: inches('top', margin.min, margin.max, 'Top margin. On a roll, the space above a label.'),
	dpi: wholeBox('dpi', LIMITS.dpi.min, LIMITS.dpi.max, 'The printer’s dots per inch. Codes and stripes are drawn in whole dots.'),
	roll_width: inches('rollW', labelW.min, page.max, 'A roll’s, backing paper included. Worked out when left out.'), right: inches('right', margin.min, page.max, 'A roll’s right margin. Worked out when left out.'),
	bottom: inches('bottom', margin.min, margin.max, 'A roll’s space below a label.'), feed: oneBox('feed', ['gap', 'length'], 'How a roll’s printer finds the next label: at the gap or mark, or by counting.'),
	page_width: inches('pageW', page.min, page.max, 'A sheet’s.'), page_height: inches('pageH', page.min, page.max, 'A sheet’s.'), down: wholeBox('rows', LIMITS.rows.min, LIMITS.rows.max, 'A sheet’s rows.'),
	gap_down: inches('gapY', gap.min, gap.max, 'Between a sheet’s rows.'), qr_size: inches('qr', LIMITS.qr.min, labelH.max, 'On labels without a design. As large as fits when left out.'),
	prints_code: yesBox('line_code', 'On labels without a design.'), prints_name: yesBox('line_name'), prints_serial: yesBox('line_serial')
});
/** What the edit form holds now. */
const now = (r: Row): Record<string, unknown> => {
	const { lines, key, ...v } = rowToStock(r);
	return { ...v, id: key, ...Object.fromEntries((lines as string[]).map((l) => [`line_${l}`, 'yes'])) };
};

/** Its scopes, addresses and record. */
export const pageApi: PageApi = {
	scope: 'label-stocks',
	scopes: [
		{ key: 'label-stocks:read', label: 'Read label stocks', hint: 'The label sheets and rolls you described.', permission: 'label-stocks.use' },
		{ key: 'label-stocks:manage', label: 'Change label stocks', hint: 'What it changes is how labels print from then on.', permission: 'label-stocks.admin' }
	],
	records: [{
		schema: 'LabelStock', word: 'label stock', table: T, path: '/label-stocks', permission: 'label-stocks.admin',
		fields: {
			format: [`'label-stocks:' || t.id`, { type: 'string', description: 'What to send as `format` to print on it.' }], name: ['t.name', S.str], kind: ['t.kind', { type: 'string', enum: ['sheet', 'roll'] }],
			label_width: ['t.label_w', { type: 'number' }], label_height: ['t.label_h', { type: 'number' }], across: ['t.n_cols', S.int], down: ['t.n_rows', S.int], gap_across: ['t.gap_x', { type: 'number' }], gap_down: ['t.gap_y', { type: 'number' }],
			left: ['t.left_in', { type: 'number' }], top: ['t.top_in', { type: 'number' }], right: ['t.right_in', { type: 'number', nullable: true }], bottom: ['t.bottom_in', { type: 'number', nullable: true }],
			roll_width: ['t.roll_w', { type: 'number', nullable: true }], feed: ['t.feed', { type: 'string', nullable: true, enum: ['gap', 'length'] }], page_width: ['t.page_w', { type: 'number' }], page_height: ['t.page_h', { type: 'number' }],
			dpi: ['t.dpi', { type: 'integer', nullable: true }], qr_size: ['t.qr', { type: 'number' }]
		},
		list: { op: 'listLabelStocks', summary: 'List label stocks', description: 'The sheets and rolls described here, in inches.' }, get: { op: 'getLabelStock', summary: 'Get a label stock' }
	}],
	acts: [
		{
			op: 'addLabelStock', path: '/label-stocks', page: '', action: 'add', summary: 'Add a label stock', description: 'A sheet or a roll by its numbers, in inches. Labels that would run off the page or the roll are refused.',
			takes: { kind: oneBox('kind', ['sheet', 'roll'], '', true), ...size(true) }, answers: 'LabelStock', which: 'made'
		},
		{
			op: 'changeLabelStock', path: '/label-stocks/{id}', method: 'PATCH', page: 'edit', action: 'save', id: 'id', idOf: 'The label stock.', summary: 'Change a label stock',
			description: 'Only what you send changes. A new label size may move what your designs put on it.', undoes: true, takes: size(false), answers: 'LabelStock',
			async fill(ctx, id, sent) {
				const r = await ctx.db.get<Row>(`SELECT * FROM ${T} WHERE id = ?`, id ?? 0);
				if (!r) return {};
				const v = now(r);
				// With the roll or its labels another size, the right margin that was worked out no longer holds.
				if (['roll_width', 'label_width', 'across', 'gap_across', 'left'].some((k) => k in sent)) v.right = '';
				return v;
			}
		},
		{ op: 'deleteLabelStock', path: '/label-stocks/{id}', method: 'DELETE', page: '', action: 'remove', id: 'id', idOf: 'The label stock.', summary: 'Delete a label stock', description: 'Labels already printed don’t change.', undoes: true }
	],
	papers: [{ op: 'getLabelStockTest', path: '/label-stocks/{id}/test-page', summary: 'A label stock’s test page', word: 'label stock', file: 'test.pdf' }]
};
