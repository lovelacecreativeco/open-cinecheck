// Labels → Design: how the labels of one size look. Anyone who prints labels can open it, try a design and use it for
// one print. Saving is for whoever may change settings, since a design changes the labels everybody prints afterward.
import { error, fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { DESIGN_NAME_MAX, isDesignKind, kindWords, type DesignKind } from '$lib/label-kinds';
import { buildLook, isLook, LOOKS, looksFor, startOf } from '$lib/label-looks';
import { templateWarnings, trimIn, type Template } from '$lib/label-template';
import { labelsFor, SCOPE_KEYS, scopeFrom } from '$lib/server/label-data';
import { changeDesign, designById, designsFor, makeDesign, removeDesign } from '$lib/server/label-designs';
import { labelFontWidths } from '$lib/server/label-faces';
import { postedTemplate } from '$lib/server/label-form';
import { formatChoices } from '$lib/server/label-formats';
import { gridOf, sizeOf } from '$lib/server/label-grids';
import { labelFields } from '$lib/server/label-pieces';
import { lossLines, planPrint } from '$lib/server/label-print';
import { labelSamples } from '$lib/server/label-samples';
import { readSettings } from '$lib/server/settings';

const scopeOf = (url: URL) => (SCOPE_KEYS.some((k) => url.searchParams.has(k)) ? scopeFrom(url.searchParams) : null);
const idOf = (url: URL) => (/^\d{1,9}$/.test(url.searchParams.get('design') ?? '') ? Number(url.searchParams.get('design')) : null);
/** This page for a design, with the labels that were chosen kept. */
const here = (url: URL, design: string, done: string) => {
	const p = new URLSearchParams([...url.searchParams].filter(([k]) => k === 'format' || SCOPE_KEYS.includes(k)));
	if (design) p.set('design', design);
	p.set('done', done);
	return `/admin/labels/design?${p}`;
};

async function pick(url: URL) {
	const { formats, manage, off } = await formatChoices(), id = url.searchParams.get('format') ?? 'sheet30';
	const f = formats.find((x) => x.id === id), grid = f ? gridOf(f.id, f.stock) : null;
	if (!f || !grid) error(404, 'That label format isn’t offered now. Pick one on the Labels page.');
	return { f, grid, formats, size: sizeOf(grid), more: [...manage, ...off.map((p) => ({ label: `Another roll or sheet? Turn on ${p.name}`, href: `/admin/settings/plugins#plugin-${p.id}` }))] };
}

/**
 * The label format in `?format`, its designs, the one that is open (`?design`, a number or `look:classic`; the one that
 * prints by itself when it is left out), and labels to try it with.
 * @throws error(403) without `labels`; error(404) when there is no such thing.
 */
export const load = async ({ url, locals }) => {
	requirePerm(locals, 'labels');
	const { f, grid, formats, size, more } = await pick(url), want = url.searchParams.get('design') ?? '', scope = scopeOf(url);
	const [designs, s, fields, widths] = await Promise.all([designsFor(f.id, grid), readSettings(), labelFields(), labelFontWidths()]);
	const open = idOf(url) ? designs.find((d) => d.id === idOf(url)) : want ? undefined : designs.find((d) => d.isDefault && d.kind === 'any') ?? designs[0];
	if (idOf(url) && !open) error(404, 'That label design was deleted. Pick another on the Labels page.');
	const look = want.startsWith('look:') && isLook(want.slice(5)) ? want.slice(5) as keyof typeof LOOKS : 'classic';
	const template: Template = open?.template ?? buildLook(size, startOf(look)).template;
	const free = (name: string) => { let n = name; for (let i = 2; designs.some((d) => d.name.toLowerCase() === n.toLowerCase()); i++) n = `${name} ${i}`; return n; };
	const kinds: DesignKind[] = look === 'case' ? ['kit'] : ['any'];
	const any = designs.find((d) => d.kind === 'any' && d.isDefault && d.id !== open?.id);
	const done = url.searchParams.get('done');
	return {
		stock: { id: f.id, name: f.label.split(':')[0], sheet: f.sheet, perPage: f.perPage, ...size, size: `${trimIn(grid.labelW)} × ${trimIn(grid.labelH)} in${grid.cols > 1 && !f.sheet ? `, ${grid.cols} side by side` : ''}${grid.dpi ? `, for a ${grid.dpi} dpi printer` : ''}` },
		formats: formats.map((x) => ({ id: x.id, label: x.label.split(':')[0] })), more: locals.staff?.role === 'admin' ? more : [],
		designs: designs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, isDefault: d.isDefault, damaged: !d.template })),
		open: { id: open?.id ?? null, name: open?.name ?? free(LOOKS[look].name), kind: open?.kind ?? kinds[0], isDefault: open?.isDefault ?? !designs.length, damaged: !!open && !open.template },
		// What prints where this one printed by itself, said before it is deleted.
		instead: open?.isDefault ? (open.kind !== 'any' && any?.name) || 'the built-in layout' : null,
		template, looks: looksFor(size, 'any').concat(looksFor(size, 'kit').includes('case') ? ['case'] : []), fields,
		key: [f.id, open?.id ?? want, open?.updatedAt ?? ''].join(' '),
		chosen: scope ? { n: (await labelsFor(scope)).length, keep: [...url.searchParams].filter(([k]) => SCOPE_KEYS.includes(k)) } : null,
		canSave: can(locals.staff, 'settings'), hasLogo: s.hasLogo, look: s.look, program: { name: s.name },
		samples: await labelSamples(scope, fields, s.name), widths, warnings: templateWarnings(template, size),
		done: done === 'saved' && open ? `Saved. ${open.isDefault ? `${f.label.split(':')[0]} prints it by itself for ${kindWords(open.kind)} from now on.` : 'Choose it on the Labels page to print with it.'}`
			: done === 'copied' ? 'This is the copy. The first one is as it was.' : done === 'deleted' ? 'The design is deleted. Labels already on your gear keep scanning.' : null
	};
};

/** What the form said, to show it again when it was refused. */
const typed = (form: FormData) => ({ name: String(form.get('name') ?? ''), kind: String(form.get('kind') ?? 'any'), isDefault: form.has('is_default') });

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves the design that is open, or a new one (`as=new`). Refused without a code to scan.
	 * @returns fail(400) with what to put right and the design as it was sent, when it was refused.
	 * @throws error(403) without `settings`; error(404) when there is no such thing; redirect(303) to the design.
	 */
	save: async ({ url, request, locals }) => {
		requirePerm(locals, 'settings');
		const { f, grid, size } = await pick(url), form = await request.formData(), t = postedTemplate(form, size), id = form.get('as') === 'new' ? null : idOf(url), was = typed(form);
		if ('error' in t) return fail(400, { error: t.error });
		const input = { ...was, template: t.template }, r = id ? await changeDesign(id, grid, input, locals.staff?.id ?? null) : await makeDesign(f.id, grid, input, locals.staff?.id ?? null);
		if (!r.ok) return fail(400, { error: r.message, field: r.field, template: t.template, ...was, kind: isDesignKind(was.kind) ? was.kind : 'any' });
		redirect(303, here(url, String(r.id), 'saved'));
	},
	/**
	 * Lays the label out from the boxes without saving it, for a browser without scripts.
	 * @returns The design to show; fail(400) when it can’t be read.
	 * @throws error(403) without `labels`; error(404) when there is no such thing.
	 */
	show: async ({ url, request, locals }) => {
		requirePerm(locals, 'labels');
		const { size } = await pick(url), form = await request.formData(), t = postedTemplate(form, size), was = typed(form);
		return 'error' in t ? fail(400, { error: t.error }) : { template: t.template, ...was, kind: isDesignKind(was.kind) ? was.kind : ('any' as const) };
	},
	/**
	 * Makes a copy of the design that is open, which prints nothing by itself.
	 * @returns fail(400) when there are too many designs.
	 * @throws error(403) without `settings`; error(404) when there is no such thing; redirect(303) to the copy.
	 */
	copy: async ({ url, locals }) => {
		requirePerm(locals, 'settings');
		const { f, grid } = await pick(url), from = idOf(url) ? await designById(idOf(url)!, grid) : null;
		if (!from?.template) error(404, 'That design was deleted, or can’t be read.');
		const names = new Set((await designsFor(f.id, grid)).map((d) => d.name.toLowerCase())), base = from.name.slice(0, DESIGN_NAME_MAX - 9);
		let name = `${base} copy`;
		for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} copy ${i}`;
		const r = await makeDesign(f.id, grid, { name, kind: from.kind, template: from.template }, locals.staff?.id ?? null);
		if (!r.ok) return fail(400, { error: r.message });
		redirect(303, here(url, String(r.id), 'copied'));
	},
	/**
	 * Deletes the design that is open.
	 * @throws error(403) without `settings`; error(404) when there is no such thing; redirect(303) to the designs that are left.
	 */
	remove: async ({ url, locals }) => {
		requirePerm(locals, 'settings');
		await pick(url);
		if (!idOf(url) || !(await removeDesign(idOf(url)!, locals.staff?.id ?? null))) error(404, 'That design was deleted already.');
		redirect(303, here(url, '', 'deleted'));
	},
	/**
	 * Prints the chosen labels with what is on the screen, once, without saving it.
	 * @returns What some labels would lose (`lost`), with ways to print them, when something doesn’t fit; fail(400) when it can’t be printed.
	 * @throws error(403) without `labels`; error(404) when there is no such thing; redirect(307) to the PDF.
	 */
	once: async ({ url, request, locals }) => {
		requirePerm(locals, 'labels');
		const { f, size } = await pick(url), form = await request.formData(), t = postedTemplate(form, size), was = typed(form), scope = scopeOf(url);
		if ('error' in t) return fail(400, { error: t.error });
		const back = { template: t.template, ...was, kind: isDesignKind(was.kind) ? was.kind : ('any' as const) };
		if (!scope) return fail(400, { ...back, error: 'Choose which labels to print on the Labels page first.' });
		const labels = await labelsFor(scope), plan = (await planPrint(labels, f, { design: { template: t.template }, fit: false }, (await readSettings()).name))!;
		if (plan.refused) return fail(400, { ...back, error: plan.refused });
		const lines = lossLines(plan.losses);
		if (lines.length) return { ...back, lost: { n: lines.length, of: labels.length, bad: lines.some((l) => l.bad), lines: lines.slice(0, 10), helps: plan.helps } };
		redirect(307, `/admin/labels/design/print?${new URLSearchParams([...url.searchParams].filter(([k]) => k === 'format' || SCOPE_KEYS.includes(k)))}`);
	}
};
