// The boxes of a production’s forms, and reading them back.
import type { FieldBlock, PageContext } from '../../lib/plugin-api.ts';
import { borrowerField, cap, str, toDay } from '../kit.ts';
import { answerText, checkQuestion, fieldsFor, hasAnswer, KIND_WORDS, KINDS, ordered, type Answers, type Question } from './form.ts';
import { P, type Prod, type Scene, type Crew, json, questionList, answersOf, classesOf, type ProdValues } from './approve.ts';

export const D = 'p_productions_drafts';

/** The fields of a question, empty to add one or filled to change one (`q`). A question with follow-ups can't
 *  become a follow-up itself, and can't follow itself. */
export function questionFields(qs: Question[], q?: Question): FieldBlock[] {
	const parents = qs.filter((p) => p.followOf === null && (p.kind === 'yesno' || p.kind === 'one') && p.id !== q?.id);
	const hasFollowUps = !!q && qs.some((f) => f.followOf === q.id);
	return [
		...(q ? [{ name: 'id', label: '', type: 'hidden' as const, value: q.id }] : []),
		{ name: 'label', label: 'Question', type: 'text', max: 200, required: true, value: q?.label, hint: 'As people will read it, like “Weapons or replicas?”' },
		{ name: 'kind', label: 'Answer', type: 'select', required: true, value: q?.kind ?? 'yesno', options: KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] })) },
		{ name: 'choices', label: 'Choices', type: 'textarea', max: 2000, value: q?.choices.join('\n'), hint: 'For Pick one and Pick any: one a line.' },
		{
			name: 'section', label: 'Asked', type: 'select', required: true, value: q?.section ?? 'production',
			options: [{ value: 'production', label: 'Once for the production' }, { value: 'scene', label: 'For each scene' }]
		},
		{ name: 'required', label: 'An answer is required', type: 'checkbox', value: q?.required ? 'yes' : undefined },
		...(hasFollowUps
			? [{ name: 'follow', label: '', type: 'hidden' as const, value: 'always' }]
			: [{
				name: 'follow', label: 'Ask it', type: 'select' as const, required: true,
				value: q?.followOf ? `${q.followOf}:${q.followWhen}` : 'always',
				hint: 'A follow-up, like “What kind, and who handles them?” after “Weapons? Yes”.',
				options: [
					{ value: 'always', label: 'Always' },
					...parents.flatMap((p) =>
						(p.kind === 'yesno' ? ['Yes', 'No'] : p.choices).map((c) => ({ value: `${p.id}:${c}`, label: `Only when “${p.label}” is ${c}${p.section === 'scene' ? ' (each scene)' : ''}` })))
				]
			}]),
		{ name: 'flagWhen', label: 'Flag the production when the answer is', type: 'text', max: 80, value: q?.flagWhen, hint: 'Yes, No, or one of its choices. Leave it empty to never flag.' },
		{ name: 'flagNote', label: 'What the flag says', type: 'text', max: 200, value: q?.flagNote, hint: 'Like “Weapons: needs a safety review”.' },
		{ name: 'hint', label: 'Help under the question', type: 'text', max: 300, value: q?.hint }
	] as FieldBlock[];
}

/** Read a question from the add or change form and check it against the others on the form. */
export function readQuestion(form: FormData, others: Question[]) {
	return checkQuestion(
		{
			label: str(form, 'label', 200), kind: str(form, 'kind', 10), choices: str(form, 'choices', 2000),
			required: form.get('required') === 'yes', hint: str(form, 'hint', 300), section: str(form, 'section', 12),
			follow: str(form, 'follow', 120).replace(/^always$/, ''), flagWhen: str(form, 'flagWhen', 80), flagNote: str(form, 'flagNote', 200)
		},
		others
	);
}

export const prodFields = async (ctx: PageContext, p?: Partial<Prod>, qs?: Question[]): Promise<FieldBlock[]> => {
	const a = answersOf(p);
	const classes = await classesOf(ctx);
	const questions = qs ?? (await questionList(ctx));
	return [
		{ name: 'title', label: 'Title', type: 'text' as const, max: 120, required: true, value: p?.title },
		await borrowerField(ctx.core, ctx.terms, { label: `${cap(ctx.terms.borrower, 'Borrower')} in charge`, value: p?.borrower_id }),
		...(classes?.length
			? [{
				name: 'class', label: 'Class', type: 'select' as const, required: true, value: p?.class_id ?? 0,
				hint: ctx.settings.approvers === 'instructor' ? 'Its instructor approves it.' : undefined,
				options: [{ value: 0, label: 'No class' }, ...classes.map((c) => ({ value: c.id, label: c.term ? `${c.name} (${c.term})` : c.name }))]
			}]
			: []),
		{
			name: 'starts_on', label: 'First day', type: 'date' as const, required: ctx.settings.needDates === true,
			value: p?.starts_on ?? (ctx.settings.needDates === true ? toDay(ctx.now, ctx.zone) : undefined)
		},
		{ name: 'ends_on', label: 'Last day', type: 'date' as const, required: ctx.settings.needDates === true, value: p?.ends_on ?? undefined },
		{ name: 'about', label: 'What it is', type: 'textarea' as const, max: 2000, required: ctx.settings.needAbout === true, hint: 'A line or two: the story, where, who’s on it.', value: p?.about },
		...fieldsFor(questions, 'production', a)
	];
};

/** The crew: picked from the class's students with Class rosters, else typed, one name a line. */
export async function crewFields(ctx: PageContext, classId: number | null | undefined, crew: Crew[]): Promise<{ fields: FieldBlock[]; layout?: 'groups' }> {
	const students = classId ? await ctx.core.use?.<Array<{ id: number; name: string }>>('rosters', 'students', { classId }) : null;
	if (students?.length) return {
		layout: 'groups',
		fields: students.map((st) => ({ name: `crew_${st.id}`, label: st.name, type: 'checkbox' as const, value: crew.some((c) => c.id === st.id), group: 'Crew from the class' }))
	};
	return { fields: [{ name: 'crew', label: 'Crew', type: 'textarea' as const, max: 4000, hint: 'One name a line.', value: crew.map((c) => c.name).join('\n') }] };
}
export async function readCrew(ctx: PageContext & { form: FormData }, classId: number | null | undefined): Promise<Crew[]> {
	const students = classId ? await ctx.core.use?.<Array<{ id: number; name: string }>>('rosters', 'students', { classId }) : null;
	if (students?.length) return students.filter((st) => ctx.form.get(`crew_${st.id}`) === 'yes').map((st) => ({ id: st.id, name: st.name }));
	return [...new Set(str(ctx.form, 'crew', 4000).split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 120)).filter(Boolean))].slice(0, 60).map((name) => ({ name }));
}

/** The answers given, read back from the questions they were asked (older productions: their labels). */
export function answerFacts(p: Prod): {
	production: Array<{ label: string; value: string; flagged?: boolean }>;
	scenes: Array<{ title: string; items: Array<{ label: string; value: string; flagged?: boolean }> }>
} {
	const form = json<Question[]>(p.form, []);
	const a = answersOf(p) as Answers;
	if (!form.length) return { production: Object.entries(a).map(([label, value]) => ({ label, value: answerText(value) })), scenes: [] };
	// An answer the question flags is marked where it is read, not only in the banner at the top.
	const flagged = (q: Question, v: Answers[string]) => !!q.flagWhen && hasAnswer(v, q.flagWhen);
	const facts = (section: 'production' | 'scene', ans: Answers) =>
		ordered(form, section).filter((q) => ans[String(q.id)] !== undefined).map((q) =>
			({ label: q.label, value: answerText(ans[String(q.id)]), ...(flagged(q, ans[String(q.id)]) ? { flagged: true } : {}) }));
	return { production: facts('production', a), scenes: json<Scene[]>(p.scenes, []).map((sc, i) => ({ title: `Scene ${i + 1}: ${sc.name}`, items: facts('scene', sc.answers) })) };
}

export interface Draft { id: number; created_by: number | null; data: string; scenes: string; form: string; created_at: string }
export const draftOf = async (ctx: PageContext, id: number) => {
	const d = await ctx.db.get<Draft>(`SELECT * FROM ${D} WHERE id = ?`, id);
	if (!d || (ctx.staffRole !== 'admin' && d.created_by !== ctx.staffId)) return null;
	return { ...d, v: json<ProdValues>(d.data, {} as ProdValues), list: json<Scene[]>(d.scenes, []), qs: d.form ? json<Question[]>(d.form, []) : null };
};

/** Where scenes can still change: a draft, or a production sent back or withdrawn, by its sender or an administrator.
 *  Its scene questions are the ones it was answered against. */
export async function sceneHolder(ctx: PageContext, kind: string, id: number): Promise<{ list: Scene[]; qs: Question[]; back: string; save: (list: Scene[]) => Promise<void> } | null> {
	if (kind === 'draft') {
		const d = await draftOf(ctx, id);
		if (!d) return null;
		return {
			list: d.list, qs: d.qs ?? (await questionList(ctx)), back: `/p/productions/draft?id=${d.id}`,
			save: async (list) => void (await ctx.db.run(`UPDATE ${D} SET scenes = ? WHERE id = ?`, JSON.stringify(list), d.id))
		};
	}
	const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
	if (!p || !['returned', 'withdrawn'].includes(p.status) || (ctx.staffRole !== 'admin' && p.created_by !== ctx.staffId)) return null;
	const old = json<Question[]>(p.form, []);
	const qs = old.some((q) => q.section === 'scene') ? old : await questionList(ctx);
	return {
		list: json<Scene[]>(p.scenes, []), qs, back: `/p/productions/view?id=${p.id}#scenes`,
		save: async (list) => void (await ctx.db.run(`UPDATE ${P} SET scenes = ? WHERE id = ? AND status IN ('returned', 'withdrawn')`, JSON.stringify(list), p.id))
	};
}
