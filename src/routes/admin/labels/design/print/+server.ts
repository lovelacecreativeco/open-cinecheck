// Prints what is on the designer's screen, saved or not.
import { error, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { audit } from '$lib/server/db';
import { labelsFor, SCOPE_KEYS, scopeFrom } from '$lib/server/label-data';
import { designPdf } from '$lib/server/label-design';
import { postedTemplate } from '$lib/server/label-form';
import { formatChoices, STOCK_COOKIE } from '$lib/server/label-formats';
import { gridOf, sizeOf } from '$lib/server/label-grids';
import { labelFields } from '$lib/server/label-pieces';
import { planPrint } from '$lib/server/label-print';
import { labelsPrinted } from '$lib/server/label-queue';
import { labelSamples } from '$lib/server/label-samples';
import { readSettings } from '$lib/server/settings';

const words = (text: string) => new Response(text, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
const file = (pdf: Uint8Array) => new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="labels.pdf"', 'cache-control': 'no-store' } });

/**
 * Opened by its address, or loaded again in its tab, there is no design to print: the designer opens instead.
 * @throws error(403) without `labels`; redirect(303) to the designer, with the same labels.
 */
export const GET = ({ url, locals }) => {
	requirePerm(locals, 'labels');
	redirect(303, `/admin/labels/design${url.search}`);
};

/**
 * The design that was sent, as a PDF: the label showing on the screen (`try`, its place in the list of samples), or the
 * chosen labels. Only the chosen ones count as printed: they come off the print list and the audit log says how many.
 * @throws error(403) without `labels`; error(404) when there is no such thing.
 */
export const POST = async ({ url, request, locals, cookies }) => {
	requirePerm(locals, 'labels');
	const f = (await formatChoices()).formats.find((x) => x.id === (url.searchParams.get('format') ?? 'sheet30')), grid = f ? gridOf(f.id, f.stock) : null;
	if (!f || !grid) error(404, 'That label format isn’t offered now.');
	const form = await request.formData(), t = postedTemplate(form, sizeOf(grid)), s = await readSettings();
	if ('error' in t) return words(t.error);
	const at = String(form.get('try') ?? '');
	if (/^\d{1,2}$/.test(at)) {
		const chosen = SCOPE_KEYS.some((k) => url.searchParams.has(k)) ? scopeFrom(url.searchParams) : null;
		const one = (await labelSamples(chosen, await labelFields(), s.name))[Number(at)];
		if (!one) error(404, 'That label isn’t there any more. Load the page again.');
		return file(await designPdf([one], grid, t.template, { program: s.name, kits: new Map(one.contents ? [[one.code, one.contents]] : []) }));
	}
	const plan = (await planPrint(await labelsFor(scopeFrom(url.searchParams)), f, { design: { template: t.template }, fit: form.get('fit') === '1' }, s.name))!;
	if (!plan.labels.length) return words('There is nothing to print: what was chosen is gone, or it has no label. Go back to Labels and choose again.');
	if (plan.refused) return words(plan.refused);
	const pdf = await plan.file();
	await labelsPrinted(plan.labels.map((l) => l.code));
	await audit('labels_printed', 'labels', null, { labels: plan.labels.length, format: f.id, designed: true }, locals.staff?.id ?? null);
	cookies.set(STOCK_COOKIE, f.id, { path: '/admin', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
	return file(pdf);
};
