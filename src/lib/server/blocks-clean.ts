// A plugin's page as data, checked before it is drawn. Built-in plugins are typed, but an
// uploaded one is plain JavaScript: a table with no rows or a null field would otherwise be an Error 500. Each block
// is cleaned to the shape Blocks.svelte draws (lists default to [], nulls dropped, text made text). A block that
// still can't be drawn is replaced, for administrators, by a notice naming it and what is wrong; staff don't see it.
import { KNOWN_BLOCKS, type Block, type BlocksPage } from '../plugin-api.ts';
import { sameApp } from '../addresses.ts';
import { STATUS_TONES } from '../format.ts';
import { qrPath } from './qr.ts';

const TONES = ['ok', 'info', 'warn', 'error'] as const;
const CELL_TONES = ['ok', 'warn', 'danger', 'info'] as const;
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'datetime', 'time', 'email', 'select', 'checkbox', 'hidden', 'scan', 'file'] as const;

type O = Record<string, unknown>;
const obj = (x: unknown): x is O => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : undefined);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x.filter((v) => v !== null && v !== undefined) : []);
class Wrong extends Error {}
const need = (v: string | undefined, what: string): string => {
	if (v === undefined) throw new Wrong(`${what} is missing`);
	return v;
};
const scalar = (x: unknown): string | number => (typeof x === 'number' && Number.isFinite(x) ? x : x instanceof Date && !Number.isNaN(x.getTime()) ? x.toISOString() : (str(x) ?? ''));

/**
 * Plain data only: functions, symbols and undefined dropped, a Date as its ISO text, a bigint as
 * text. SvelteKit can't send anything else to the browser, and an uploaded plugin is plain JavaScript. A value that
 * can't be made plain (a loop) comes back as undefined.
 */
export function plain(x: unknown): unknown {
	try {
		const t = JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : typeof v === 'function' || typeof v === 'symbol' ? undefined : v));
		return t === undefined ? undefined : JSON.parse(t);
	} catch {
		return undefined;
	}
}

/** Something shown only this once, with its `qr` text drawn as a picture a phone can scan. */
function revealed(r: unknown) {
	if (!obj(r) || typeof r.value !== 'string') return undefined;
	const text = typeof r.qr === 'string' && r.qr && r.qr.length <= 500 ? r.qr : null;
	return { label: str(r.label) ?? '', value: r.value, ...(str(r.hint) ? { hint: str(r.hint) } : {}), ...(text ? { qr: qrPath(text) } : {}) };
}

/** What an action answered, made safe to send: plain data, `message` as text, `errors` and `values` as text maps. */
export function cleanAnswer(out: unknown): Record<string, unknown> {
	const o = obj(out) ? (plain(out) as O | undefined) ?? {} : {};
	const texts = (m: unknown) => (obj(m) ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, str(v) ?? ''])) : undefined);
	const msg = str(obj(out) ? out.message : out);
	const action = link(o.action);
	return {
		...o, ...(o.ok === false ? { ok: false } : { ok: o.ok !== undefined ? o.ok === true : true }), message: msg, errors: texts(o.errors),
		values: texts(o.values), ...(o.reveal ? { reveal: revealed(o.reveal) } : {}),
		action: action && sameApp(action.href) ? { label: action.label.slice(0, 60), href: action.href } : undefined
	};
}

function cell(c: unknown) {
	if (obj(c) && !(c instanceof Date)) {
		const tone = CELL_TONES.find((t) => t === c.tone), status = typeof c.status === 'string' && Object.hasOwn(STATUS_TONES, c.status) ? c.status : undefined;
		return { text: str(c.text) ?? '', ...(typeof c.href === 'string' ? { href: c.href } : {}), ...(tone ? { tone } : {}), ...(status ? { status } : {}), ...(str(c.note) ? { note: str(c.note) } : {}), ...(typeof c.sort === 'number' && Number.isFinite(c.sort) ? { sort: c.sort } : typeof c.sort === 'string' ? { sort: c.sort.slice(0, 200) } : {}) };
	}
	return scalar(c);
}

function link(l: unknown) {
	if (!obj(l) || typeof l.label !== 'string' || typeof l.href !== 'string') return null;
	return {
		label: l.label, href: l.href, ...(l.current === true ? { current: true } : {}),
		...(typeof l.count === 'number' && Number.isFinite(l.count) ? { count: Math.max(0, Math.round(l.count)) } : {}),
		...(l.primary === true ? { primary: true } : {}), ...(l.print === true ? { print: true } : {})
	};
}

/** A form's field with its type, value and choices made safe to draw, or null when it isn't one. */
function field(f: unknown) {
	if (!obj(f) || typeof f.name !== 'string' || !f.name) return null;
	const type = FIELD_TYPES.find((t) => t === f.type) ?? 'text';
	const value = typeof f.value === 'boolean' ? f.value : f.value === undefined || f.value === null ? undefined : scalar(f.value);
	return {
		...(plain(f) as O),
		name: f.name,
		label: str(f.label) ?? '',
		type,
		value,
		options: type === 'select'
			? list(f.options).map((o) => (obj(o) ? { value: scalar(o.value), label: str(o.label) ?? String(scalar(o.value)) } : { value: scalar(o), label: String(scalar(o)) })).filter((o) => o.label !== '')
			: undefined,
		hint: str(f.hint),
		min: typeof f.min === 'number' ? f.min : undefined,
		max: typeof f.max === 'number' ? f.max : undefined,
		accept: type === 'file' && typeof f.accept === 'string' ? f.accept.replace(/[^\w/.,*+\- ]/g, '').slice(0, 200) : undefined,
		multiple: type === 'file' && f.multiple === true ? true : undefined
	};
}

function rowActions(x: unknown) {
	return list(x)
		.filter(obj)
		.filter((a) => typeof a.label === 'string' && typeof a.action === 'string')
		.map((a) =>
			({
				label: a.label as string, action: a.action as string,
				values: obj(a.values) ? Object.fromEntries(Object.entries(a.values).map(([k, v]) => [k, scalar(v)])) : {}, confirm: str(a.confirm),
				tone: a.tone === 'danger' ? ('danger' as const) : undefined, name: str(a.name)
			}));
}
const size = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(Math.round(x), 100000) : 1);

/** One block, rebuilt from the parts its type has. What a plugin adds beside them never reaches the page. */
function one(b: O, admin: boolean): Block | null {
	switch (b.type) {
		case 'heading':
			return { type: 'heading', text: need(str(b.text), 'text'), level: b.level === 3 ? 3 : 2 };
		case 'text':
			return { type: 'text', text: need(str(b.text), 'text'), muted: b.muted === true, ...(b.wide === true ? { wide: true } : {}), ...(b.printOnly === true ? { printOnly: true } : {}) };
		case 'notice': {
			const action = link(b.action);
			const items = list(b.items).map((x) => str(x)).filter((x): x is string => !!x).slice(0, 30);
			return {
				type: 'notice', tone: TONES.find((t) => t === b.tone) ?? 'info', title: need(str(b.title), 'title'), text: str(b.text),
				...(items.length ? { items } : {}), ...(action ? { action } : {})
			};
		}
		case 'facts':
		case 'stats': {
			if (!Array.isArray(b.items)) throw new Wrong('items is missing (a list)');
			const items = list(b.items).filter(obj).map((x) =>
				({
					label: str(x.label) ?? '', value: scalar(x.value), ...(b.type === 'stats' && str(x.hint) ? { hint: str(x.hint) } : {}),
					...(b.type === 'stats' && typeof x.href === 'string' ? { href: x.href } : {}),
					...(b.type === 'facts' && x.flagged === true ? { flagged: true } : {})
				}));
			return { type: b.type, items } as Block;
		}
		case 'cards': {
			if (!Array.isArray(b.items)) throw new Wrong('items is missing (a list)');
			const items = list(b.items).filter(obj).map((x) => ({ title: str(x.title) ?? '', text: str(x.text), icon: typeof x.icon === 'string' ? x.icon : undefined }));
			return { type: 'cards', items, label: str(b.label) } as Block;
		}
		case 'bars': {
			if (!Array.isArray(b.items)) throw new Wrong('items is missing (a list)');
			const items = list(b.items).filter(obj).map((x) =>
				({
					label: str(x.label) ?? '', value: typeof x.value === 'number' && Number.isFinite(x.value) ? x.value : 0,
					...(str(x.say) ? { say: str(x.say) } : {}), ...(str(x.shown) ? { shown: str(x.shown) } : {})
				}));
			const unit = typeof b.unit === 'string' ? b.unit : Array.isArray(b.unit) && b.unit.length === 2 && b.unit.every((u) => typeof u === 'string') ? (b.unit as [string, string]) : undefined;
			return {
				type: 'bars', title: need(str(b.title), 'title'), items, unit, ...(str(b.note) ? { note: str(b.note) } : {}),
				...(typeof b.whole === 'number' && b.whole > 0 ? { whole: b.whole } : {}), ...(b.over === 'time' ? { over: 'time' as const } : {})
			};
		}
		case 'later': {
			const id = need(str(b.id), 'id');
			if (!/^[a-z0-9][a-z0-9_-]{0,60}$/i.test(id)) throw new Wrong('id must be letters, numbers, - and _');
			return { type: 'later', id, title: need(str(b.title), 'title') };
		}
		case 'table': {
			const caption = need(str(b.caption), 'caption');
			if (!Array.isArray(b.columns)) throw new Wrong('columns is missing (a list of headings)');
			if (!Array.isArray(b.rows)) throw new Wrong('rows is missing (a list)');
			const columns = list(b.columns).map((c) => str(c) ?? '');
			const rows = list(b.rows)
				.filter(obj)
				.map((r) => ({
					cells: list(r.cells).map(cell),
					actions: rowActions(r.actions),
					...(obj(r.heading) && str(r.heading.text) ? { heading: { text: str(r.heading.text)!, ...(str(r.heading.value) ? { value: str(r.heading.value) } : {}) } } : {})
				}));
			// Rows under the body (Subtotal, Tax, Total): dropping them here left a printed invoice with no total.
			const foot = list(b.foot).filter(Array.isArray).slice(0, 10).map((r) => list(r).map(cell));
			// The columns that hold figures, by their place: a place with no column says nothing.
			const places = (v: unknown) => list(v).filter((n): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < columns.length);
			const figures = places(b.figures), tags = places(b.tags), people = places(b.people);
			return {
				type: 'table', caption, columns, rows, ...(figures.length ? { figures } : {}), ...(tags.length ? { tags } : {}), ...(people.length ? { people } : {}), ...(b.ordered === true ? { ordered: true } : {}), empty: str(b.empty),
				...(foot.length ? { foot } : {}), ...(Number.isInteger(b.first) && (b.first as number) > 0 ? { first: b.first as number } : {})
			};
		}
		case 'form': {
			const action = b.method === 'get' ? (str(b.action) ?? '') : need(str(b.action), 'action');
			if (!Array.isArray(b.fields)) throw new Wrong('fields is missing (a list)');
			return {
				type: 'form',
				action,
				submit: str(b.submit) ?? 'Save',
				fields: list(b.fields).map(field).filter((f) => f !== null) as never,
				title: str(b.title),
				tone: b.tone === 'danger' || b.tone === 'quiet' ? b.tone : undefined,
				inline: b.inline === true,
				...(b.submitTop === true ? { submitTop: true } : {}),
				...(b.also && typeof b.also === 'object' && str((b.also as { label?: unknown }).label) && str((b.also as { value?: unknown }).value)
					? { also: { label: str((b.also as { label: unknown }).label)!, value: str((b.also as { value: unknown }).value)! } }
					: {}),
				...(b.submitCount && typeof b.submitCount === 'object' && str((b.submitCount as { none?: unknown }).none) && str((b.submitCount as { some?: unknown }).some)
					? { submitCount: { none: str((b.submitCount as { none: unknown }).none)!, some: str((b.submitCount as { some: unknown }).some)! } }
					: {}),
				id: str(b.id),
				...(b.layout === 'pairs' || b.layout === 'groups' || b.layout === 'folds' ? { layout: b.layout } : {}),
				...(b.method === 'get' ? { method: 'get' as const } : {})
			};
		}
		case 'copy':
			return { type: 'copy', label: need(str(b.label), 'label'), value: need(str(b.value), 'value').slice(0, 2000), hint: str(b.hint) };
		case 'links': {
			if (!Array.isArray(b.items)) throw new Wrong('items is missing (a list of links)');
			return {
				type: 'links', items: list(b.items).map(link).filter((l) => l !== null),
				...(b.head === true ? { head: true } : {}),
				style: b.style === 'choices' ? 'choices' : b.style === 'buttons' ? 'buttons' : b.style === 'plain' ? 'plain' : b.style === 'list' ? 'list' : undefined,
				label: str(b.label)
			} as Block;
		}
		case 'pictures': {
			if (!Array.isArray(b.items)) throw new Wrong('items is missing (a list of pictures)');
			const items = list(b.items)
				.filter(obj)
				.filter((x) => typeof x.src === 'string')
				.map((x) =>
					({
						src: x.src as string, alt: str(x.alt) ?? '', w: size(x.w), h: size(x.h),
						...(typeof x.href === 'string' ? { href: x.href } : {}), ...(str(x.caption) ? { caption: str(x.caption) } : {}),
						actions: rowActions(x.actions)
					}));
			return { type: 'pictures', label: need(str(b.label), 'label'), items, empty: str(b.empty) };
		}
		case 'section':
		case 'fold': {
			const title = need(str(b.title), 'title');
			if (!Array.isArray(b.blocks)) throw new Wrong('blocks is missing (a list)');
			const inner = cleanBlocks(b.blocks, admin);
			return b.type === 'section'
				? { type: 'section', title, blocks: inner, id: str(b.id), note: str(b.note), ...(b.paper === true ? { paper: true } : {}) }
				: { type: 'fold', title, blocks: inner, note: str(b.note), open: b.open === true, id: str(b.id) };
		}
	}
	return null;
}

/**
 * Every block cleaned; a wrong one becomes a named notice for administrators and is left out for staff.
 * @param raw What the plugin's page gave.
 * @param admin Is an administrator looking?
 * @returns Blocks the page can draw.
 */
export function cleanBlocks(raw: unknown[], admin: boolean): Block[] {
	const out: Block[] = [];
	raw.forEach((b, i) => {
		const type = obj(b) ? b.type : undefined;
		const name = `Block ${i + 1}${typeof type === 'string' ? ` (${type.slice(0, 20)})` : ''}`;
		try {
			if (!obj(b)) throw new Wrong('it isn’t a block');
			if (!KNOWN_BLOCKS.includes(b.type as never)) throw new Wrong(`there is no block type “${String(b.type).slice(0, 20)}”`);
			const c = one(b, admin);
			if (c) out.push(c);
		} catch (e) {
			if (!(e instanceof Wrong)) throw e;
			if (admin) out.push({
				type: 'notice', tone: 'error', title: `${name} can’t be shown`,
				text: `Its ${e.message}. See the plugin guide (Settings → Plugins), “Pages as data”.`.replace('Its it isn’t', 'It isn’t').replace('Its there is', 'There is')
			});
		}
	});
	return out;
}

/** A page's answer as a blocks page, or null when it isn't one (a bundled plugin's own Svelte page data). */
export function cleanPage(out: unknown, fallbackTitle: string, admin: boolean): BlocksPage | null {
	if (!obj(out) || !Array.isArray(out.blocks)) return null;
	const up = link(out.up);
	return {
		...((plain(out) as O | undefined) ?? {}), up: up ? { label: up.label, href: up.href } : undefined,
		title: str(out.title) ?? fallbackTitle, intro: str(out.intro), blocks: cleanBlocks(out.blocks, admin)
	};
}
