// The form’s questions, which an administrator writes.
import type { Block, RowAction, PluginPage } from '../../lib/plugin-api.ts';
import { intOf, kept, refuse, str } from '../kit.ts';
import { KIND_WORDS, ordered, PRESETS } from './form.ts';
import { Q, questionList, addQuestion } from './approve.ts';
import { questionFields, readQuestion } from './fields.ts';

export const formPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const qs = await questionList(ctx);
		const table = (section: 'production' | 'scene', caption: string): Block => ({
			type: 'table',
			caption, ordered: true,
			columns: ['Question', 'Answer', 'Asked', 'Flags'],
			empty: section === 'scene' ? 'None: a production has no scenes.' : 'None yet.',
			rows: ordered(qs, section).map((q, i, list) => {
				const parent = q.followOf !== null ? qs.find((p) => p.id === q.followOf) : undefined;
				return {
					cells: [
						parent ? `↳ ${q.label}` : q.label,
						`${KIND_WORDS[q.kind]}${q.choices.length ? `: ${q.choices.join(', ')}` : ''}${q.required ? ', required' : ''}`,
						parent ? `If “${q.followWhen}” to “${parent.label}”` : 'Always',
						q.flagWhen ? { text: `${q.flagWhen}: ${q.flagNote || 'Needs a review'}`, tone: 'warn' as const } : '—'
					],
					actions: [
						{ label: 'Change', action: 'edit', values: { id: q.id }, name: `Change “${q.label}”` },
						...(i > 0 && !parent ? [{ label: 'Up', action: 'move', values: { id: q.id, dir: -1 }, name: `Move “${q.label}” up` }] : []),
						...(i < list.length - 1 && !parent ? [{ label: 'Down', action: 'move', values: { id: q.id, dir: 1 }, name: `Move “${q.label}” down` }] : []),
						{
							label: 'Remove', action: 'remove', values: { id: q.id }, tone: 'danger' as const, name: `Remove “${q.label}”`,
							confirm: `Remove “${q.label}”${qs.some((f) => f.followOf === q.id) ? ' and its follow-ups' : ''}? Productions already sent keep their answers.`
						}
					] as RowAction[]
				};
			})
		});
		const presetForm: Block = {
			type: 'form', id: 'preset', title: qs.length ? 'Add a ready-made set' : 'Start from a ready-made set', action: 'preset',
			submit: 'Add these questions', tone: qs.length ? 'quiet' : undefined,
			fields: [{ name: 'preset', label: 'Set', type: 'select', required: true, options: PRESETS.map((p) => ({ value: p.key, label: p.label })) }]
		};
		const presetCards: Block = { type: 'cards', label: 'The ready-made sets', items: PRESETS.map((p) => ({ title: p.label, text: p.hint })) };
		const addForm: Block = { type: 'form', id: 'add', title: 'Add a question', action: 'add', submit: 'Add the question', fields: questionFields(qs) };
		const links: Block = {
			type: 'links', style: 'plain',
			items: [{ label: 'See the form as people see it', href: '/p/productions/preview' }, { label: 'Settings: who approves', href: '/settings/plugins/productions' }]
		};
		// An empty form starts with the sets, the fastest start; a full one with a way to the add form, then the lists.
		const blocks: Block[] = qs.length
			? [
					{
						type: 'links', style: 'plain',
						items: [{ label: 'Add a question', href: '#add' }, { label: 'Add a ready-made set', href: '#preset' }, { label: 'See the form as people see it', href: '/p/productions/preview' }]
					},
					table('production', 'Asked once for each production'),
					table('scene', 'Asked for each scene'),
					addForm,
					presetCards,
					presetForm,
					{
						type: 'form', id: 'clear', title: 'Start again', action: 'clearAll', submit: 'Remove every question', tone: 'danger',
						fields: [{ name: 'sure', label: `Yes, remove all ${qs.length} questions. Productions already sent keep their answers.`, type: 'checkbox', required: true }]
					},
					links
				]
			: [presetCards, presetForm, addForm, links];
		if (ctx.url.searchParams.get('changed') === '1') blocks.unshift({ type: 'notice', tone: 'ok', title: 'The question is saved', text: 'Productions already sent keep it as it was.' });
		return {
			title: 'The production form',
			intro: 'What people answer when they send a production. A production keeps the questions it was sent with, so changing them never changes an answer already given.',
			blocks, context: undefined
		};
	},
	actions: {
		async add(ctx) {
			const qs = await questionList(ctx);
			if (qs.length >= 60) return { ok: false, message: 'The form holds at most 60 questions.' };
			const values = kept(ctx.form, ['label', 'kind', 'choices', 'section', 'follow', 'flagWhen', 'flagNote', 'hint']);
			const r = readQuestion(ctx.form, qs);
			if ('problem' in r) return refuse(r.problem.message, r.problem.field, values);
			await addQuestion(ctx, r.q);
			await ctx.core.audit('production_form_changed', 'plugin', null, {});
			return { ok: true, message: `Added “${r.q.label}”.` };
		},
		async preset(ctx) {
			const p = PRESETS.find((x) => x.key === str(ctx.form, 'preset', 40));
			if (!p) return refuse('Choose a set.', 'preset');
			const qs = await questionList(ctx);
			if (qs.length + p.questions.length > 60) return { ok: false, message: 'That would make more than 60 questions.' };
			// A set added twice would ask everything twice: refused when most of its questions are already there.
			const have = new Set(qs.map((q) => `${q.section}:${q.label.toLowerCase()}`));
			if (p.questions.filter((q) => have.has(`${q.section}:${q.label.toLowerCase()}`)).length * 2 > p.questions.length) return {
				ok: false, message: `The form already has most of “${p.label}”. Change those questions instead, or remove them first.`
			};
			const ids: number[] = [];
			for (const q of p.questions) ids.push(await addQuestion(ctx, { ...q, followOf: q.follow !== undefined ? (ids[q.follow] ?? null) : null }));
			await ctx.core.audit('production_form_changed', 'plugin', null, {});
			return { ok: true, message: `Added ${p.questions.length} questions from “${p.label}”. Change or remove any of them.` };
		},
		edit: async (ctx) => ({ redirect: `/p/productions/question?id=${intOf(ctx.form, 'id') ?? 0}` }),
		async clearAll(ctx) {
			if (ctx.form.get('sure') !== 'yes') return refuse('Tick that you mean every question.', 'sure');
			const r = await ctx.db.run(`DELETE FROM ${Q}`);
			if (r.changes) await ctx.core.audit('production_form_changed', 'plugin', null, {});
			return { ok: true, message: r.changes ? 'Every question is removed. Productions already sent keep their answers.' : 'The form has no questions.' };
		},
		async remove(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`DELETE FROM ${Q} WHERE id = ? OR follow_of = ?`, id, id);
			if (r.changes) await ctx.core.audit('production_form_changed', 'plugin', null, {});
			return r.changes ? { ok: true, message: 'Removed. Productions already sent keep their answers.' } : { ok: false, message: 'That question isn’t here.' };
		},
		async move(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, dir = Number(ctx.form.get('dir')) < 0 ? -1 : 1;
			const qs = await questionList(ctx);
			const q = qs.find((x) => x.id === id);
			if (!q) return { ok: false, message: 'That question isn’t here.' };
			const tops = ordered(qs, q.section).filter((x) => x.followOf === null);
			const i = tops.findIndex((x) => x.id === id), j = i + dir;
			if (i < 0 || j < 0 || j >= tops.length) return { ok: true, message: 'It is already there.' };
			[tops[i], tops[j]] = [tops[j], tops[i]];
			for (const [k, t] of tops.entries()) await ctx.db.run(`UPDATE ${Q} SET position = ? WHERE id = ?`, k + 1, t.id);
			return { ok: true, message: `Moved “${q.label}” ${dir < 0 ? 'up' : 'down'}.` };
		}
	}
};

export const questionPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const qs = await questionList(ctx);
		const q = qs.find((x) => x.id === Number(ctx.url.searchParams.get('id')));
		if (!q) return {
			title: 'Change a question',
			blocks: [
				{ type: 'notice', tone: 'warn', title: 'That question isn’t on the form', text: 'It may have been removed.' },
				{ type: 'links', style: 'plain', items: [{ label: 'Back to the form', href: '/p/productions/form' }] }
			]
		};
		const follow = qs.filter((f) => f.followOf === q.id);
		return {
			title: `Change “${q.label}”`,
			intro: 'Productions already sent, and drafts already begun, keep the question as it was.',
			blocks: [
				...(follow.length
					? [{
						type: 'text' as const, muted: true,
						text: `It has ${follow.length === 1 ? 'a follow-up' : `${follow.length} follow-ups`} (${follow.map((f) => `“${f.label}”`).join(', ')}), so it stays a question of its own, asked ${q.section === 'scene' ? 'for each scene' : 'once'}, and keeps the answers they follow.`
					}]
					: []),
				{ type: 'form', id: 'change', title: 'The question', action: 'change', submit: 'Save the question', fields: questionFields(qs, q) },
				{ type: 'links', style: 'plain', items: [{ label: 'Back to the form', href: '/p/productions/form' }] }
			]
		};
	},
	actions: {
		async change(ctx) {
			const qs = await questionList(ctx);
			const q = qs.find((x) => x.id === (intOf(ctx.form, 'id') ?? 0));
			if (!q) return { ok: false, message: 'That question isn’t on the form.' };
			const values = kept(ctx.form, ['label', 'kind', 'choices', 'section', 'follow', 'flagWhen', 'flagNote', 'hint']);
			const r = readQuestion(ctx.form, qs.filter((x) => x.id !== q.id));
			if ('problem' in r) return refuse(r.problem.message, r.problem.field, values);
			// Its follow-ups hang on its answers and its place: those have to stay.
			const follow = qs.filter((f) => f.followOf === q.id);
			if (follow.length) {
				if (r.q.section !== q.section) return refuse(`It has follow-ups, so it stays asked ${q.section === 'scene' ? 'for each scene' : 'once'}.`, 'section', values);
				const answers = r.q.kind === 'yesno' ? ['Yes', 'No'] : r.q.kind === 'one' ? r.q.choices : [];
				const lost = follow.filter((f) => !answers.includes(f.followWhen));
				if (lost.length) return refuse(
					`“${lost[0].label}” follows the answer “${lost[0].followWhen}”: keep that answer, or remove the follow-up first.`,
					r.q.kind === 'one' ? 'choices' : 'kind', values
				);
			}
			const pos = r.q.section === q.section ? q.position : Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(max(position), 0) AS n FROM ${Q} WHERE section = ?`, r.q.section))?.n ?? 0) + 1;
			await ctx.db.run(
				`UPDATE ${Q} SET section = ?, position = ?, label = ?, kind = ?, choices = ?, required = ?, hint = ?, follow_of = ?, follow_when = ?, flag_when = ?, flag_note = ? WHERE id = ?`,
				r.q.section, pos, r.q.label, r.q.kind, r.q.choices.join('\n'), r.q.required ? 1 : 0, r.q.hint, r.q.followOf, r.q.followWhen,
				r.q.flagWhen, r.q.flagNote, q.id
			);
			await ctx.core.audit('production_form_changed', 'plugin', null, {});
			return { redirect: '/p/productions/form?changed=1' };
		}
	}
};
