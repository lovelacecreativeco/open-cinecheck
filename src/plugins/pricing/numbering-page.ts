// Pricing → Document numbers (administrators): one rule per kind of document, a prefix, the next number and whether
// it starts again at 1 each year. Saving never makes a number reusable: one handed out stays in the register, and
// the next is the first free one at or after "next" (numbering.ts).
import type { Block, PageContext } from '../../lib/plugin-api.ts';
import { str, toDay } from '../kit.ts';
import { DOC_KINDS, DOC_KIND_KEYS, isDocKind, peekNumber, readRule, ruleOf, saveRule } from './numbering.ts';

export async function numberingPage(ctx: PageContext) {
	const year = toDay(ctx.now, ctx.zone).slice(0, 4);
	const blocks: Block[] = [
		{
			type: 'text',
			text: 'Each kind of document has its own numbers. A number is never handed out twice, even after its document is voided: setting “next” lower only skips ahead to the first free one. A yearly rule starts again at 1 each year and puts the year in the number (INV-2026-0001).'
		}
	];
	const rows = [];
	for (const k of DOC_KIND_KEYS) rows.push({ cells: [DOC_KINDS[k].label, await peekNumber(ctx, k)] });
	blocks.push({ type: 'table', caption: 'The next number of each kind', columns: ['Document', 'Next number'], rows } as Block);
	for (const k of DOC_KIND_KEYS) {
		const r = await ruleOf(ctx.db, k, year);
		blocks.push({
			type: 'fold',
			title: DOC_KINDS[k].label,
			id: `rule-${k}`,
			note: `${r.prefix}, ${r.yearly ? 'yearly' : 'running on'}`,
			blocks: [
				{
					type: 'form',
					action: 'rule',
					submit: `Save the rule for ${DOC_KINDS[k].label.toLowerCase()}`,
					fields: [
						{ name: 'kind', label: 'Kind', type: 'hidden', value: k },
						{ name: 'prefix', label: 'Prefix', type: 'text', required: true, value: r.prefix, hint: 'Letters and digits, starting with a letter.' },
						{ name: 'next', label: 'Next number', type: 'number', required: true, value: r.yearly && r.year !== year ? 1 : r.next },
						{ name: 'yearly', label: 'Start again at 1 each year, with the year in the number', type: 'checkbox', value: r.yearly }
					]
				}
			]
		} as Block);
	}
	return { title: 'Document numbers', blocks };
}

export const numberingActions = {
	async rule(ctx: PageContext & { form: FormData }) {
		if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can change numbering.' };
		const kind = str(ctx.form, 'kind', 20);
		if (!isDocKind(kind)) return { ok: false, message: 'Choose a kind of document.' };
		const r = readRule(ctx.form, kind);
		if (!r.ok) return { ok: false, message: 'Check the fields marked.', errors: r.errors, values: r.values };
		const year = toDay(ctx.now, ctx.zone).slice(0, 4);
		await ctx.core.transaction(() => saveRule(ctx.db, kind, { ...r.rule, year }));
		await ctx.core.audit('numbering_changed', 'numbering', null, { kind, yearly: r.rule.yearly });
		return { ok: true, message: `Saved. The next ${DOC_KINDS[kind].label.toLowerCase().replace(/s$/, '')} is ${await peekNumber(ctx, kind)}.` };
	}
};
