import { requirePerm } from '$lib/server/roles';
import { audit } from '$lib/server/db';
import { labelsFor, scopeFrom } from '$lib/server/label-data';
import { labelsPrinted } from '$lib/server/label-queue';
import { formatChoices, STOCK_COOKIE } from '$lib/server/label-formats';
import { planPrint, readChoice } from '$lib/server/label-print';
import { readSettings } from '$lib/server/settings';

const words = (text: string) => new Response(text, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

/**
 * The labels to print, as a PDF. `design` picks how they look: a saved design's number, a ready-made look
 * (`look:classic`) or, left out, what prints by itself. The audit log keeps how many were printed, and those on the
 * print list come off it.
 * @throws error(403) without `labels`.
 */
export const GET = async ({ url, locals, cookies }) => {
	requirePerm(locals, 'labels');
	// A stock from a plugin (Label stocks) is checked again here; one no longer offered is refused in words.
	const want = url.searchParams.get('format')?.trim() || 'sheet30', f = (await formatChoices()).formats.find((x) => x.id === want);
	if (!f) return words('That label stock isn’t offered any more (deleted, or its plugin uninstalled). Go back to Labels and choose another.');
	const choice = readChoice(url.searchParams.get('design'));
	const plan = choice && await planPrint(await labelsFor(scopeFrom(url.searchParams)), f, choice, (await readSettings()).name);
	if (!plan) return words('That label design was deleted, or is for labels of another size. Go back to Labels and choose another.');
	if (!plan.labels.length) return words('There is nothing to print: what was chosen is gone, or it has no label. Go back to Labels and choose again.');
	if (plan.refused) return words(plan.refused);
	const used = url.searchParams.get('skip')?.trim() || '0', skip = /^\d{1,3}$/.test(used) ? Number(used) : -1;
	if (skip < 0 || skip >= f.perPage) return words(`Labels already used is a whole number from 0 to ${f.perPage - 1} on this stock. Go back to Labels and change it.`);
	const pdf = await plan.file({ skip });
	await labelsPrinted(plan.labels.map((l) => l.code));
	await audit('labels_printed', 'labels', null, { labels: plan.labels.length, format: f.id, designed: plan.designed }, locals.staff?.id ?? null);
	// The next labels start on the same stock.
	cookies.set(STOCK_COOKIE, f.id, { path: '/admin', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
	return new Response(new Uint8Array(pdf), {
		headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="labels-${f.id.replace(/[^a-z0-9-]/g, '-')}.pdf"`, 'cache-control': 'no-store' }
	});
};
