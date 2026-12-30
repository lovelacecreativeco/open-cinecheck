// Label stocks by their numbers (a plugin's `labelFormats` hook): the check every value goes through on the server,
// and the grid the PDF draws. Pure: no database, no PDF, so the Label stocks plugin, the core's renderer and the unit
// tests share one rule. Every length is in inches.

/** A line of text the built-in layout can print. */
export type LabelLine = 'name' | 'code' | 'serial';
/** The lines there are, in a fixed order whatever order a form sends them in. */
export const LABEL_LINES: readonly LabelLine[] = ['code', 'name', 'serial'];

/** A sheet or roll of labels as a plugin offers it. Everything is in inches. */
export interface LabelStock {
	/** The plugin's own key for it (a number as text, say), unique within that plugin. */
	key: string;
	/** What staff see in the list of label stocks ("Avery 5163, 2 × 4 in"). */
	name: string;
	/**
	 * `sheet`: a page holding rows × columns of labels. `roll`: a page for every step of the printer. A roll that says how
	 * wide it is (`rollW`) can have several labels side by side, with margins and gaps; one that doesn't is one label to a
	 * page, the page the label's size.
	 */
	kind: 'sheet' | 'roll';
	pageW: number;
	pageH: number;
	rows: number;
	cols: number;
	labelW: number;
	labelH: number;
	/** From the page's top edge to the first row, and from its left edge to the first column. */
	top: number;
	left: number;
	/** Between columns, and between rows. */
	gapX: number;
	gapY: number;
	/** A roll's width, backing paper included. Left out: one label across, with no margins. */
	rollW?: number;
	/** A roll's right margin, and the space below its labels. `top` and `bottom` together are the space from one label to the next. */
	right?: number;
	bottom?: number;
	/** How the printer finds the next label on a roll. `gap`: by itself, at the gap or mark, so a page is as long as the label. `length`: it counts, so a page is the label and the space above and below it. */
	feed?: 'gap' | 'length';
	/** How many dots the printer makes in an inch. Codes and stripes are then drawn in whole dots. */
	dpi?: number;
	/** The QR code's side. */
	qr: number;
	/** The words beside the QR, top to bottom, in this order. */
	lines: LabelLine[];
}

/** White space inside a label, around the QR and the words. */
export const LABEL_PAD = 0.06;
/**
 * What a label stock may be. Wide enough for what is sold, tight enough that a slip (inches for millimeters) is
 * caught.
 */
export const LIMITS = {
	page: { min: 1, max: 24 },
	labelW: { min: 0.5, max: 12 },
	labelH: { min: 0.3, max: 12 },
	rows: { min: 1, max: 50 },
	cols: { min: 1, max: 20 },
	perPage: 300,
	margin: { min: 0, max: 6 },
	gap: { min: 0, max: 3 },
	/** From an old label printer to an office printer. */
	dpi: { min: 100, max: 2400 },
	qr: { min: 0.25 },
	/** Room the words need beside the QR, when there are any. */
	text: 0.3,
	name: 80
} as const;

/** The parts of a stock that can be wrong, so a form can say it beside the right box. */
export type StockField = 'key' | 'name' | 'kind' | 'pageW' | 'pageH' | 'rows' | 'cols' | 'labelW' | 'labelH' | 'top' | 'left' | 'gapX' | 'gapY' | 'rollW' | 'right' | 'bottom' | 'dpi' | 'qr' | 'lines';
/** A stock that can print, or what is wrong with it, by field. */
export type StockCheck = { ok: true; stock: LabelStock } | { ok: false; errors: Partial<Record<StockField, string>> };

const EPS = 1e-6;
/** To a thousandth. */
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** The size of the QR code when nobody gave one: as large as fits, and with words at most two fifths of the width. */
const fitQr = (w: number, h: number, words: boolean) => Math.floor(1000 * Math.min(w - 2 * LABEL_PAD, h - 2 * LABEL_PAD, ...(words ? [w * 0.42, w - 3 * LABEL_PAD - LIMITS.text] : [])) + EPS) / 1000;
/** A number as typed or passed: finite, rounded to a thousandth of an inch, else NaN. */
const num = (v: unknown): number => {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : NaN;
	return Number.isFinite(n) ? round3(n) : NaN;
};
const inches = (n: number) => `${round3(n)} in`;

/** Whether anything was typed: an empty box is not a zero. */
const given = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';
type Errors = Partial<Record<StockField, string>>;
type RollGrid = Required<Pick<LabelStock, 'pageW' | 'pageH' | 'cols' | 'top' | 'left' | 'gapX' | 'rollW' | 'right' | 'bottom' | 'feed'>>;

/**
 * A roll described by its numbers. Its width or its right margin can be left out: it is worked out from the rest. When
 * both are there they have to add up, since a printer set to the wrong width prints beside the labels.
 * @param r What was typed, stored or answered.
 * @param labelW The label's width, checked already.
 * @param labelH The label's height, checked already.
 * @param errors Where what is wrong goes, by field.
 * @returns The page and where its labels are.
 */
function rollGrid(r: Record<string, unknown>, labelW: number, labelH: number, errors: Errors): RollGrid {
	const cols = num(r.cols ?? 1), part = (k: 'left' | 'right' | 'top' | 'bottom' | 'gapX') => (given(r[k]) ? num(r[k]) : 0);
	const left = part('left'), top = part('top'), bottom = part('bottom'), gapX = part('gapX');
	let right = part('right'), rollW = given(r.rollW) ? num(r.rollW) : NaN;
	if (!(Number.isInteger(cols) && cols >= LIMITS.cols.min && cols <= LIMITS.cols.max)) errors.cols = `Labels side by side is a whole number from ${LIMITS.cols.min} to ${LIMITS.cols.max}.`;
	// What is left over on the right can be most of a wide roll with one narrow label on it.
	const margins = [['left', left, LIMITS.margin.max, 'Left margin'], ['right', right, LIMITS.page.max, 'Right margin'], ['top', top, LIMITS.margin.max, 'The space above a label'], ['bottom', bottom, LIMITS.margin.max, 'The space below a label']] as const;
	for (const [k, v, max, word] of margins) if (!(v >= LIMITS.margin.min - EPS && v <= max + EPS)) errors[k] = `${word} is between 0 and ${max} inches.`;
	if (!(gapX >= LIMITS.gap.min - EPS && gapX <= LIMITS.gap.max + EPS)) errors.gapX = `The gap between labels is between 0 and ${LIMITS.gap.max} inches.`;
	const known = !(['cols', 'left', 'gapX', 'labelW', 'right'] as const).some((f) => f in errors);
	const across = known ? round3(left + cols * labelW + (cols - 1) * gapX) : NaN;
	if (!given(r.rollW)) rollW = round3(across + right);
	if (!(rollW >= LIMITS.labelW.min - EPS && rollW <= LIMITS.page.max + EPS)) { if (known) errors.rollW = `Roll width is between ${LIMITS.labelW.min} and ${LIMITS.page.max} inches.`; }
	else if (known && across > rollW + EPS) errors.cols = `${cols} side by side don’t fit: the left margin, labels and gaps come to ${inches(across)} on a ${inches(rollW)} roll.`;
	else if (known && !given(r.right)) right = round3(rollW - across);
	// A thousandth either way is rounding: thirds of an inch don't come out even.
	else if (known && Math.abs(across + right - rollW) > 0.0025) errors.right = `These don’t add up: margins, labels and gaps come to ${inches(across + right)}, and the roll is ${inches(rollW)}. Leave this empty to have it worked out.`;
	const feed = r.feed === 'length' ? 'length' : 'gap';
	return { pageW: rollW, pageH: feed === 'length' ? round3(top + labelH + bottom) : labelH, cols, top, left, gapX, rollW, right, bottom, feed };
}

/**
 * Read a stock from anything (a form, a database row, a plugin's answer) and check every value: a size inside the
 * limits, whole rows and columns, the labels fitting on the page, the QR inside the label with room for the words.
 * The answer is the cleaned stock, or what is wrong with each field in words.
 * @param raw What was typed, stored or answered.
 * @returns The stock, or an error for each field, by the field's name.
 */
export function checkStock(raw: unknown): StockCheck {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const errors: Errors = {};
	const key = String(r.key ?? '').trim();
	if (!/^[a-z0-9-]{1,40}$/.test(key)) errors.key = 'The key is 1 to 40 lowercase letters, digits or dashes.';
	const name = String(r.name ?? '').replace(/\s+/g, ' ').trim();
	if (name.length < 2 || name.length > LIMITS.name) errors.name = `Give it a name of 2 to ${LIMITS.name} characters, like “Avery 5163”.`;
	const kind = r.kind === 'roll' ? 'roll' : r.kind === 'sheet' ? 'sheet' : null;
	if (!kind) errors.kind = 'Choose a sheet or a roll.';
	const labelW = num(r.labelW), labelH = num(r.labelH);
	if (!(labelW >= LIMITS.labelW.min - EPS && labelW <= LIMITS.labelW.max + EPS)) errors.labelW = `Label width is between ${LIMITS.labelW.min} and ${LIMITS.labelW.max} inches.`;
	if (!(labelH >= LIMITS.labelH.min - EPS && labelH <= LIMITS.labelH.max + EPS)) errors.labelH = `Label height is between ${LIMITS.labelH.min} and ${LIMITS.labelH.max} inches.`;

	const dpi = given(r.dpi) ? num(r.dpi) : undefined;
	if (dpi !== undefined && !(Number.isInteger(dpi) && dpi >= LIMITS.dpi.min && dpi <= LIMITS.dpi.max)) errors.dpi = `Dots per inch is a whole number from ${LIMITS.dpi.min} to ${LIMITS.dpi.max}. Most label printers have 203 or 300.`;
	let pageW = labelW, pageH = labelH, rows = 1, cols = 1, top = 0, left = 0, gapX = 0, gapY = 0, roll: RollGrid | null = null;
	if (kind === 'roll' && 'rollW' in r) ({ pageW, pageH, cols, top, left, gapX } = roll = rollGrid(r, labelW, labelH, errors));
	if (kind === 'sheet') {
		pageW = num(r.pageW);
		pageH = num(r.pageH);
		rows = num(r.rows);
		cols = num(r.cols);
		top = num(r.top);
		left = num(r.left);
		gapX = num(r.gapX ?? 0);
		gapY = num(r.gapY ?? 0);
		if (!(pageW >= LIMITS.page.min - EPS && pageW <= LIMITS.page.max + EPS)) errors.pageW = `Page width is between ${LIMITS.page.min} and ${LIMITS.page.max} inches (US Letter is 8.5).`;
		if (!(pageH >= LIMITS.page.min - EPS && pageH <= LIMITS.page.max + EPS)) errors.pageH = `Page height is between ${LIMITS.page.min} and ${LIMITS.page.max} inches (US Letter is 11).`;
		if (!(Number.isInteger(rows) && rows >= LIMITS.rows.min && rows <= LIMITS.rows.max)) errors.rows = `Rows is a whole number from ${LIMITS.rows.min} to ${LIMITS.rows.max}.`;
		if (!(Number.isInteger(cols) && cols >= LIMITS.cols.min && cols <= LIMITS.cols.max)) errors.cols = `Columns is a whole number from ${LIMITS.cols.min} to ${LIMITS.cols.max}.`;
		if (!errors.rows && !errors.cols && rows * cols > LIMITS.perPage) errors.rows = `At most ${LIMITS.perPage} labels to a page (${rows} × ${cols} is ${rows * cols}).`;
		if (!(top >= LIMITS.margin.min - EPS && top <= LIMITS.margin.max + EPS)) errors.top = `Top margin is between 0 and ${LIMITS.margin.max} inches.`;
		if (!(left >= LIMITS.margin.min - EPS && left <= LIMITS.margin.max + EPS)) errors.left = `Left margin is between 0 and ${LIMITS.margin.max} inches.`;
		if (!(gapX >= LIMITS.gap.min - EPS && gapX <= LIMITS.gap.max + EPS)) errors.gapX = `The gap between columns is between 0 and ${LIMITS.gap.max} inches.`;
		if (!(gapY >= LIMITS.gap.min - EPS && gapY <= LIMITS.gap.max + EPS)) errors.gapY = `The gap between rows is between 0 and ${LIMITS.gap.max} inches.`;
		// The labels have to fit on the page, or they would print off its edge.
		const fieldsOk = !['pageW', 'cols', 'left', 'gapX', 'labelW'].some((f) => f in errors);
		if (fieldsOk) {
			const across = left + cols * labelW + (cols - 1) * gapX;
			if (across > pageW + EPS) errors.cols = `${cols} across don’t fit: the left margin, labels and gaps come to ${inches(across)} on a ${inches(pageW)} page.`;
		}
		const fieldsOkY = !['pageH', 'rows', 'top', 'gapY', 'labelH'].some((f) => f in errors);
		if (fieldsOkY) {
			const down = top + rows * labelH + (rows - 1) * gapY;
			if (down > pageH + EPS) errors.rows = `${rows} down don’t fit: the top margin, labels and gaps come to ${inches(down)} on a ${inches(pageH)} page.`;
		}
	}

	const want = Array.isArray(r.lines) ? r.lines.map(String) : [];
	if (want.some((l) => !LABEL_LINES.includes(l as LabelLine))) errors.lines = 'The words can be the name, the code and the serial number.';
	const lines = LABEL_LINES.filter((l) => want.includes(l));
	// The code reads first, the name under it, the serial last: the order a person looks for them.
	const qr = given(r.qr) ? num(r.qr) : fitQr(labelW, labelH, lines.length > 0);
	if (!errors.labelW && !errors.labelH) {
		const most = round3(Math.min(labelW, labelH) - 2 * LABEL_PAD);
		if (!given(r.qr) && qr < LIMITS.qr.min) errors[lines.length && fitQr(labelW, labelH, false) >= LIMITS.qr.min ? 'lines' : 'labelH'] = fitQr(labelW, labelH, false) >= LIMITS.qr.min ? 'No room beside the QR code for words on this label: tick none.' : `This label is too small for a QR code a scanner can read (${LIMITS.qr.min} inches and a little white space).`;
		else if (!(qr >= LIMITS.qr.min - EPS)) errors.qr = `The QR code is at least ${LIMITS.qr.min} inches, so a scanner can read it.`;
		else if (qr > most + EPS) errors.qr = `The QR code is at most ${inches(most)} on this label (its smaller side less a little white space).`;
		else if (lines.length && labelW - qr - 3 * LABEL_PAD < LIMITS.text - EPS) errors.qr = `No room beside a ${inches(qr)} QR code for words: make it smaller, or tick no words.`;
	} else if (!Number.isFinite(qr)) errors.qr = 'Give the QR code’s size in inches.';

	if (Object.keys(errors).length || !kind) return { ok: false, errors };
	return { ok: true, stock: { key, name, kind, pageW, pageH, rows, cols, labelW, labelH, top, left, gapX, gapY, ...(roll ? { rollW: roll.rollW, right: roll.right, bottom: roll.bottom, feed: roll.feed } : {}), ...(dpi ? { dpi } : {}), qr, lines } };
}

/** Where one label sits on its page, in inches from the top left. */
export interface Slot {
	x: number;
	y: number;
	w: number;
	h: number;
}
/** Where each label sits on a page, in inches from the page's top-left corner, row by row. */
export function gridSlots(s: LabelStock): Slot[] {
	const out: Slot[] = [], first = s.kind === 'roll' && s.feed !== 'length' ? 0 : s.top;
	for (let row = 0; row < s.rows; row++)
		for (let col = 0; col < s.cols; col++) out.push({ x: s.left + col * (s.labelW + s.gapX), y: first + row * (s.labelH + s.gapY), w: s.labelW, h: s.labelH });
	return out;
}
/** How many labels a page holds. */
export const perPage = (s: LabelStock) => s.rows * s.cols;

/** Where the QR and the words go inside one label, in inches from the label's top-left corner. */
export function labelLayout(s: LabelStock): { qr: Slot; text: Slot | null } {
	const qr = { x: LABEL_PAD, y: (s.labelH - s.qr) / 2, w: s.qr, h: s.qr };
	if (!s.lines.length) return { qr, text: null };
	const x = LABEL_PAD * 2 + s.qr;
	return { qr, text: { x, y: LABEL_PAD, w: s.labelW - x - LABEL_PAD, h: s.labelH - 2 * LABEL_PAD } };
}

/** A one-line summary for lists: "Sheet of 30 (3 × 10), 2.625 × 1 in on 8.5 × 11 in". */
export function stockWords(s: LabelStock): string {
	const on = s.dpi ? `, ${s.dpi} dpi` : '';
	return s.kind === 'roll'
		? s.rollW ? `Roll${s.cols > 1 ? `, ${s.cols} side by side` : ''}, ${s.labelW} × ${s.labelH} in on a ${s.rollW} in roll${on}` : `Roll, ${s.labelW} × ${s.labelH} in, one to a page${on}`
		: `Sheet of ${perPage(s)} (${s.cols} across × ${s.rows} down), ${s.labelW} × ${s.labelH} in on ${s.pageW} × ${s.pageH} in${on}`;
}
