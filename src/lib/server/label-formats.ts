// The label formats offered wherever labels are printed: the two built-ins, then the stocks installed plugins offer
// (`labelFormats`, checked by `checkStock`). A format id is `sheet30`, `roll2x1` or `<plugin id>:<key>`.
import { perPage, stockWords, type LabelStock } from '../label-grid.ts';
import { FORMATS, type LabelFormat } from './labels.ts';
import { allPlugins, enabledPlugins, labelFormats } from './plugins.ts';
import type { Store } from './db.ts';

/** The label stock last printed on, on this device: the next labels start there. */
export const STOCK_COOKIE = 'cc_labels';
/** A label format as the page offers it. */
export interface FormatChoice {
	id: string;
	label: string;
	/** Labels on one page (1 for a roll). */
	perPage: number;
	sheet: boolean;
	stock: LabelStock | null;
}

/** The formats there are, and links to where plugins add more. */
export async function formatChoices(s?: Store): Promise<{ formats: FormatChoice[]; manage: Array<{ label: string; href: string }>; /** Plugins that would offer more, and aren't installed. */ off: Array<{ id: string; name: string }> }> {
	const plug = await labelFormats(s), on = new Set((await enabledPlugins(s)).map((p) => p.plugin.id));
	return {
		formats: [
			{ id: 'sheet30', label: FORMATS.sheet30, perPage: 30, sheet: true, stock: null },
			{ id: 'roll2x1', label: FORMATS.roll2x1, perPage: 1, sheet: false, stock: null },
			...plug.stocks.map((p) => ({ id: p.id, label: `${p.stock.name}: ${stockWords(p.stock)}`, perPage: perPage(p.stock), sheet: p.stock.kind === 'sheet', stock: p.stock }))
		],
		manage: plug.manage, off: allPlugins().filter((p) => p.hooks?.labelFormats && !on.has(p.id)).map((p) => ({ id: p.id, name: p.name }))
	};
}

/** The format an id names, or null for one that isn't offered now (a stock deleted, its plugin uninstalled). */
export async function resolveFormat(id: string | null | undefined, s?: Store): Promise<{ id: string; format: LabelFormat | LabelStock; perPage: number } | null> {
	const v = String(id ?? '').trim() || 'sheet30';
	if (v === 'sheet30') return { id: v, format: 'sheet30', perPage: 30 };
	if (v === 'roll2x1') return { id: v, format: 'roll2x1', perPage: 1 };
	if (!/^[a-z0-9-]{1,40}:[a-z0-9-]{1,40}$/.test(v)) return null;
	const hit = (await formatChoices(s)).formats.find((f) => f.id === v && f.stock);
	return hit ? { id: hit.id, format: hit.stock!, perPage: hit.perPage } : null;
}
