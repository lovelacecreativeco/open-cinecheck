// What a design is tried with in the designer: the labels that were chosen to print, made-up ones, and the hardest ones in
// the catalog (the longest name, the fullest kit), so words that won't fit show before anything is printed.
import { sql } from 'kysely';
import type { LabelField } from '../label-fields.ts';
import type { KitLine, LabelData } from '../label-template.ts';
import { get, type Store } from './db.ts';
import { labelsFor, type LabelScope } from './label-data.ts';
import { dataFor, kitContents } from './label-design.ts';
import { fillPieces } from './label-pieces.ts';
import type { Label } from './labels.ts';
import { qrPath } from './qr.ts';

/** A label to try a design with: what the picker calls it, what it says, and its code drawn. `made`: made up, not your gear. */
export interface LabelSample extends LabelData { label: string; made?: true; qr: { path: string; n: number } }

const ITEM: Label = { kind: 'item', name: 'Canon C70 Cinema Camera', code: 'CAM-0042', serial: 'SN 4419-2210', kit: 'Camera kit A' };
const KIT: Label = { kind: 'kit', name: 'Camera kit A', code: 'KIT-0007', serial: '' };
const INSIDE: KitLine[] = [
	{ code: 'CAM-0042', name: 'Canon C70 Cinema Camera' },
	{ code: 'LEN-0107', name: 'Canon RF 24-105mm f/4 lens' },
	{ code: 'BAT-0311', name: 'BP-A60 battery' },
	{ code: 'BAT-0312', name: 'BP-A60 battery' },
	{ code: 'CRD-0520', name: 'CFexpress card, 256 GB' },
	{ code: 'CHG-0088', name: 'Dual battery charger' }
];
/** What a made-up label says in the other fields. Your own fields show their names, so a box with one isn't empty on the screen. */
const MORE: Record<string, string> = { option: 'Body only', added: 'Mar 3, 2026', model: 'Canon C70 Cinema Camera', category: 'Cameras', kitcode: 'KIT-0007', pieces: '6', location: 'Shelf B2', printed: 'Mar 3, 2026' };

/**
 * The labels to try a design with, the chosen ones first.
 * @param scope Which labels were chosen to print; null when none were.
 * @param fields Every field a design can use.
 * @param program The program's name.
 * @returns The labels, each with its name for the list; one made up when there is no gear of its kind.
 */
export async function labelSamples(scope: LabelScope | null, fields: readonly LabelField[], program: string, s?: Store): Promise<LabelSample[]> {
	const real: Array<{ label: string; l: Label }> = [], has = (code: string) => real.some((r) => r.l.code === code);
	if (scope) {
		// One of each kind that was chosen, and the one with the longest name.
		const chosen = await labelsFor(scope);
		for (const kind of ['item', 'kit', 'counted', 'blank'] as const) { const l = chosen.find((x) => (x.kind ?? 'item') === kind); if (l) real.push({ label: `To print: ${l.code}`, l }); }
		const long = chosen.reduce<Label | null>((a, b) => (!a || b.name.length > a.name.length ? b : a), null);
		if (long && !has(long.code)) real.push({ label: `To print: ${long.code}, the longest name`, l: long });
	}
	const longest = await get<Label>(
		sql`SELECT 'item' AS kind, i.id, i.code, m.name, i.serial, k.name AS kit FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id WHERE i.status NOT IN ('retired', 'lost') ORDER BY length(m.name) DESC, m.name, i.id LIMIT 1`, s
	);
	if (longest && !has(longest.code)) real.push({ label: 'The longest name in the catalog', l: longest });
	const fullest = await get<Label & { n: number }>(
		sql`SELECT 'kit' AS kind, k.id, k.code, k.name, '' AS serial, count(i.id) AS n FROM kits k JOIN items i ON i.kit_id = k.id AND i.status NOT IN ('retired', 'lost') WHERE k.status NOT IN ('retired', 'lost') GROUP BY k.id, k.code, k.name ORDER BY count(i.id) DESC, k.name LIMIT 1`, s
	);
	if (fullest && !has(fullest.code)) real.push({ label: `The kit with the most items (${fullest.name}, ${Number(fullest.n)})`, l: { kind: 'kit', id: fullest.id, code: fullest.code, name: fullest.name, serial: '' } });

	const filled = await fillPieces(real.map((r) => r.l), fields.map((f) => f.key), new Date(), s), inside = await kitContents(real.filter((r) => r.l.kind === 'kit').map((r) => r.l.code), s);
	const give = (label: string, l: Label, contents?: KitLine[]): LabelSample => ({ ...dataFor(l, program, contents), label, qr: qrPath(l.code) });
	const up = (label: string, l: Label, contents?: KitLine[]): LabelSample => ({ ...give(label, l, contents), made: true });
	const own = Object.fromEntries(fields.filter((f) => f.key.includes('.')).map((f) => [f.key, f.label])), more = { ...MORE, ...own };
	const actual = real.map((r, i) => give(r.label, filled[i], inside.get(r.l.code))), chosen = actual.filter((x) => x.label.startsWith('To print')), hard = actual.filter((x) => !x.label.startsWith('To print'));
	return [
		...chosen, up('A sample item', { ...ITEM, more }), up('An item with only a name and a code', { ...ITEM, serial: '', kit: '', more: {} }), up('A sample kit', { ...KIT, more: { ...more, option: '', model: '' } }, INSIDE), ...hard
	];
}
