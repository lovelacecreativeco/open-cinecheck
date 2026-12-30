// The production form an administrator builds: questions of seven kinds, asked once per production or once per
// scene, a follow-up asked only after a given answer, and answers that flag a production for review. Pure: the plugin
// reads and writes the questions; this file turns them into fields, reads a post back and finds the flags.
import type { FieldBlock } from '../../lib/plugin-api.ts';

export const KINDS = ['yesno', 'one', 'many', 'text', 'long', 'date', 'number'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_WORDS: Record<Kind, string> = { yesno: 'Yes or no', one: 'Pick one', many: 'Pick any', text: 'Short answer', long: 'Long answer', date: 'Date', number: 'Number' };
export type Section = 'production' | 'scene';

export interface Question {
	id: number;
	section: Section;
	position: number;
	label: string;
	kind: Kind;
	choices: string[];
	required: boolean;
	hint: string;
	/** Asked only when this question's answer is `followWhen` (a yes/no or pick-one question in the same section). */
	followOf: number | null;
	followWhen: string;
	/** This answer flags the production for review ("Yes", or one of the choices); empty for never. */
	flagWhen: string;
	flagNote: string;
}

/** One answer: a word, or the choices ticked for a pick-any question. */
export type Answer = string | string[];
export type Answers = Record<string, Answer>;
export interface Flag { question: number; label: string; answer: string; note: string; /** "Scene 2: Night exterior", or '' for the production. */ where: string }

/** The questions in the order they are asked: each top question by position, its follow-ups straight after it. */
export function ordered(qs: Question[], section: Section): Question[] {
	const mine = qs.filter((q) => q.section === section).sort((a, b) => a.position - b.position || a.id - b.id);
	const tops = mine.filter((q) => q.followOf === null || !mine.some((p) => p.id === q.followOf));
	const out: Question[] = [];
	for (const t of tops) {
		out.push(t);
		for (const f of mine) if (f.followOf === t.id && f !== t) out.push(f);
	}
	return out;
}

const choicesOf = (q: Question) => (q.kind === 'yesno' ? ['Yes', 'No'] : q.choices);
export const hasAnswer = (a: Answer | undefined, v: string) => (Array.isArray(a) ? a.includes(v) : a === v);

/** Is this question asked, given the answers so far? A follow-up only when its question got the answer it waits for. */
export function asked(q: Question, all: Question[], answers: Answers): boolean {
	if (q.followOf === null) return true;
	const parent = all.find((p) => p.id === q.followOf);
	if (!parent) return true;
	return hasAnswer(answers[String(parent.id)], q.followWhen);
}

/** The form fields for these questions. Follow-ups are always drawn (the form works without JavaScript) and say in
 *  their hint which answer they wait for; they are never `required` in the browser, only on the server when asked. */
export function fieldsFor(qs: Question[], section: Section, values: Answers = {}): FieldBlock[] {
	const all = ordered(qs, section);
	const out: FieldBlock[] = [];
	for (const q of all) {
		const parent = q.followOf !== null ? all.find((p) => p.id === q.followOf) : undefined;
		const hint = [parent ? `Only if you answered “${q.followWhen}” to “${parent.label}”.` : '', q.hint].filter(Boolean).join(' ') || undefined;
		const name = `q${q.id}`;
		const v = values[String(q.id)];
		const required = q.required && !parent;
		// A follow-up of a pick-any question has no single value to wait for, so it always shows.
		const showWhen = parent && parent.kind !== 'many' ? { field: `q${parent.id}`, value: q.followWhen } : undefined;
		if (q.kind === 'many') {
			q.choices.forEach((c, i) =>
				out.push({ name: `${name}_${i}`, label: c, type: 'checkbox', value: hasAnswer(v, c), group: q.label + (q.required ? '' : ' (optional)'), hint: i === 0 ? hint : undefined, showWhen }));
			continue;
		}
		const base = { name, label: q.label, hint, required, showWhen, ...(parent ? { optionalText: false as const } : {}) };
		if (q.kind === 'yesno' || q.kind === 'one') out.push({ ...base, type: 'select', value: typeof v === 'string' ? v : '', options: choicesOf(q).map((c) => ({ value: c, label: c })) });
		else if (q.kind === 'long') out.push({ ...base, type: 'textarea', value: typeof v === 'string' ? v : '' });
		else if (q.kind === 'date') out.push({ ...base, type: 'date', value: typeof v === 'string' ? v : '' });
		else if (q.kind === 'number') out.push({ ...base, type: 'number', min: 0, value: typeof v === 'string' ? v : '' });
		else out.push({ ...base, type: 'text', value: typeof v === 'string' ? v : '' });
	}
	return out;
}

/** Read the answers back from a post. A required question that was asked and left empty, a choice that isn't one of
 *  the choices, a date or number that isn't one: each is a problem with its field's name. An answer to a follow-up
 *  that wasn't asked is dropped, so a changed mind leaves nothing behind. */
/** A day that exists: 2026-02-30 and 2026-13-45 are not. */
const realDay = (v: string) => {
	const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00Z`) : null;
	return !!d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export function readAnswers(qs: Question[], section: Section, f: FormData): { answers: Answers; problems: Array<{ field: string; message: string }>; raw: Record<string, string> } {
	const all = ordered(qs, section);
	const answers: Answers = {};
	const problems: Array<{ field: string; message: string }> = [];
	const raw: Record<string, string> = {};
	for (const q of all) {
		const name = `q${q.id}`;
		if (q.kind === 'many') {
			const picked = q.choices.filter((_, i) => f.get(`${name}_${i}`) === 'yes');
			q.choices.forEach((_, i) => {
				if (f.get(`${name}_${i}`) === 'yes') raw[`${name}_${i}`] = 'yes';
			});
			if (picked.length) answers[String(q.id)] = picked;
			continue;
		}
		const v = String(f.get(name) ?? '').trim().slice(0, q.kind === 'long' ? 2000 : 300);
		if (v) raw[name] = v;
		if (!v) continue;
		if ((q.kind === 'yesno' || q.kind === 'one') && !choicesOf(q).includes(v)) problems.push({ field: name, message: `Choose an answer to “${q.label}”.` });
		else if (q.kind === 'date' && !realDay(v)) problems.push({ field: name, message: `Enter a date for “${q.label}”.` });
		else if (q.kind === 'number' && !/^\d+(\.\d+)?$/.test(v)) problems.push({ field: name, message: `Enter a number, 0 or more, for “${q.label}”.` });
		else answers[String(q.id)] = v;
	}
	// Follow-ups not asked lose their answers; then what is asked and required must be answered.
	for (const q of all) {
		const shown = asked(q, all, answers);
		if (!shown) {
			delete answers[String(q.id)];
			continue;
		}
		const a = answers[String(q.id)];
		const empty = a === undefined || (Array.isArray(a) && !a.length);
		if (q.required && empty && !problems.some((p) => p.field.startsWith(`q${q.id}`))) {
			const parent = q.followOf !== null ? all.find((p) => p.id === q.followOf) : undefined;
			problems.push({
				field: q.kind === 'many' ? `q${q.id}_0` : `q${q.id}`,
				message: parent ? `You answered “${q.followWhen}” to “${parent.label}”: now answer “${q.label}”.` : `Answer “${q.label}”.`
			});
		}
	}
	return { answers, problems, raw };
}

/** The answers that flag a production for review, with where each was given. */
export function flagsOf(qs: Question[], section: Section, answers: Answers, where = ''): Flag[] {
	const out: Flag[] = [];
	for (const q of ordered(qs, section)) {
		if (!q.flagWhen) continue;
		const a = answers[String(q.id)];
		if (hasAnswer(a, q.flagWhen)) out.push({ question: q.id, label: q.label, answer: q.flagWhen, note: q.flagNote || 'Needs a review', where });
	}
	return out;
}

/** An answer in words, as read back on a production. */
export const answerText = (a: Answer | undefined) => (Array.isArray(a) ? a.join(', ') : (a ?? ''));

/** A question as typed on the form page, checked. Returns the problem in words with its field, or the question. */
export function checkQuestion(
	input: { label: string; kind: string; choices: string; required: boolean; hint: string; section: string; follow: string; flagWhen: string; flagNote: string },
	existing: Question[]
): { problem: { field: string; message: string } } | { q: Omit<Question, 'id' | 'position'> } {
	const label = input.label.replace(/\s+/g, ' ').trim().slice(0, 160);
	if (!label) return { problem: { field: 'label', message: 'Write the question.' } };
	if (!(KINDS as readonly string[]).includes(input.kind)) return { problem: { field: 'kind', message: 'Choose what kind of answer it takes.' } };
	const kind = input.kind as Kind;
	const section: Section = input.section === 'scene' ? 'scene' : 'production';
	const choices = kind === 'one' || kind === 'many' ? [...new Set(input.choices.split(/\r?\n/).map((c) => c.replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, 20) : [];
	if ((kind === 'one' || kind === 'many') && choices.length < 2) return { problem: { field: 'choices', message: 'Give at least two choices, one per line.' } };
	let followOf: number | null = null, followWhen = '';
	if (input.follow) {
		const m = /^(\d+):(.+)$/.exec(input.follow);
		const parent = m ? existing.find((q) => q.id === Number(m[1])) : undefined;
		if (!m || !parent || parent.followOf !== null || !['yesno', 'one'].includes(parent.kind)) return { problem: { field: 'follow', message: 'Choose a yes-or-no or pick-one question to follow.' } };
		if (parent.section !== section) return { problem: { field: 'follow', message: `“${parent.label}” is asked ${parent.section === 'scene' ? 'for each scene' : 'once'}: put this one there too.` } };
		if (!choicesOf(parent).includes(m[2])) return { problem: { field: 'follow', message: 'Choose one of that question’s answers.' } };
		followOf = parent.id;
		followWhen = m[2];
	}
	const flagWhen = input.flagWhen.replace(/\s+/g, ' ').trim();
	if (flagWhen) {
		const options = kind === 'yesno' ? ['Yes', 'No'] : choices;
		const hit = options.find((o) => o.toLowerCase() === flagWhen.toLowerCase());
		if (!options.length) return { problem: { field: 'flagWhen', message: 'Only a yes-or-no or pick question can flag a production.' } };
		if (!hit) return { problem: { field: 'flagWhen', message: `Write one of its answers: ${options.join(', ')}.` } };
		return {
			q: {
				section, label, kind, choices, required: input.required, hint: input.hint.trim().slice(0, 200), followOf, followWhen, flagWhen: hit,
				flagNote: input.flagNote.replace(/\s+/g, ' ').trim().slice(0, 120)
			}
		};
	}
	return { q: { section, label, kind, choices, required: input.required, hint: input.hint.trim().slice(0, 200), followOf, followWhen, flagWhen: '', flagNote: '' } };
}

/** Ready-made sets an administrator starts from, then changes freely. A follow-up names its question by index. */
export interface Preset { key: string; label: string; hint: string; questions: Array<Omit<Question, 'id' | 'position' | 'followOf'> & { follow?: number }> }
const yn = (label: string, more: Partial<Preset['questions'][number]> = {}): Preset['questions'][number] =>
	({ section: 'scene', label, kind: 'yesno', choices: [], required: true, hint: '', followWhen: '', flagWhen: '', flagNote: '', ...more });
const txt = (label: string, more: Partial<Preset['questions'][number]> = {}): Preset['questions'][number] =>
	({ section: 'production', label, kind: 'text', choices: [], required: false, hint: '', followWhen: '', flagWhen: '', flagNote: '', ...more });
export const PRESETS: Preset[] = [
	{
		key: 'film-safety',
		label: 'Student film, with a safety check per scene',
		hint: 'Course and locations once; for each scene: stunts, weapons, vehicles, water, fire, heights, minors and the location, each risky answer flagged.',
		questions: [
			txt('Course', { required: true }),
			txt('Director', { required: true }),
			{ ...txt('Locations'), kind: 'long', hint: 'Every place you will shoot.' },
			yn('Stunts or fights?', { flagWhen: 'Yes', flagNote: 'Stunts need a safety review' }),
			{ ...txt('Who plans the stunts, and how?'), section: 'scene', kind: 'long', required: true, follow: 3, followWhen: 'Yes' },
			yn('Weapons or replicas?', { flagWhen: 'Yes', flagNote: 'Weapons need a safety review' }),
			{ ...txt('What kind, and who handles them?'), section: 'scene', kind: 'long', required: true, follow: 5, followWhen: 'Yes' },
			yn('Moving vehicles?', { flagWhen: 'Yes', flagNote: 'Vehicles need a safety review' }),
			{ ...txt('Which vehicles, where, and who drives?'), section: 'scene', kind: 'long', required: true, follow: 7, followWhen: 'Yes' },
			yn('Water, fire, smoke or heights?', { flagWhen: 'Yes', flagNote: 'Water, fire or heights need a safety review' }),
			{ ...txt('Which, and who is the safety lead?'), section: 'scene', kind: 'long', required: true, follow: 9, followWhen: 'Yes' },
			yn('Anyone under 18 on set?', { flagWhen: 'Yes', flagNote: 'Minors on set' }),
			{ ...txt('Who are they, and which adult looks after them?'), section: 'scene', kind: 'long', required: true, follow: 11, followWhen: 'Yes' },
			{
				...txt('Where is this scene shot?'), section: 'scene', kind: 'one',
				choices: ['On campus', 'Off campus, private place', 'Off campus, public place'], required: true,
				flagWhen: 'Off campus, public place', flagNote: 'A public place may need a permit'
			}
		]
	},
	{
		key: 'short',
		label: 'Short shoot, no risks',
		hint: 'A course, where, and one yes-or-no that flags anything unusual.',
		questions: [
			txt('Course', { required: true }),
			txt('Where', { required: true }),
			{ ...yn('Anything risky (stunts, weapons, vehicles, fire, water, heights)?', { section: 'production', flagWhen: 'Yes', flagNote: 'Something risky needs a review' }) },
			{ ...txt('What, and how will you keep people safe?'), kind: 'long', required: true, follow: 2, followWhen: 'Yes' }
		]
	},
	{
		key: 'location',
		label: 'Location shoot',
		hint: 'For each scene: the address, permission, and whether it is public.',
		questions: [
			txt('Course', { required: true }),
			{ ...txt('Address'), section: 'scene', required: true },
			{ ...txt('Who gave permission?'), section: 'scene', required: true },
			yn('Public place?'),
			yn('Permit in hand?', { follow: 3, followWhen: 'Yes', flagWhen: 'No', flagNote: 'Public location with no permit yet' })
		]
	}
];
