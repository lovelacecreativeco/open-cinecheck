// The label stocks as grids: how big a label is, and how thin a bar a printer can put on it.
import { minBarAt } from '../label-dots.ts';
import { MIN_BAR_ROLL, MIN_BAR_SHEET } from '../label-stripes.ts';
import type { LabelStock } from '../label-grid.ts';
import type { Size } from '../label-template.ts';

/** The two built-in formats as grids, so a design prints on them the way a plugin's stock does. */
export const BUILT_IN_GRIDS: Record<string, LabelStock> = {
	sheet30: {
		key: 'sheet30', name: 'US Letter sheet of 30', kind: 'sheet', pageW: 8.5, pageH: 11, rows: 10, cols: 3, labelW: 2.625, labelH: 1,
		top: 0.5, left: 0.1875, gapX: 0.125, gapY: 0, qr: 0.84, lines: ['code', 'name', 'serial']
	},
	roll2x1: {
		key: 'roll2x1', name: 'Roll of 2 × 1 in labels', kind: 'roll', pageW: 2, pageH: 1, rows: 1, cols: 1, labelW: 2, labelH: 1, top: 0,
		left: 0, gapX: 0, gapY: 0, qr: 0.84, lines: ['code', 'name', 'serial']
	}
};
/** The sheet or roll behind a format's name: a plugin's, or one of the built-in two. Null for a name nobody has. */
export const gridOf = (format: string, stock: LabelStock | null): LabelStock | null => stock ?? BUILT_IN_GRIDS[format] ?? null;
/** One label's size, and how fine its printer is. A roll goes through a label printer, whose dots are coarser than an office printer's. */
export const sizeOf = (g: LabelStock): Size => ({ w: g.labelW, h: g.labelH, bar: g.dpi ? minBarAt(g.dpi) : g.kind === 'roll' ? MIN_BAR_ROLL : MIN_BAR_SHEET, ...(g.dpi ? { dpi: g.dpi } : {}) });
