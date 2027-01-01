// The set-up guide (Settings → Set-up guide, opencinecheck.com/docs/settings/setup-guide): questions about how a place works, and what each
// answer would change. Plain data and pure functions: the page asks them, and so does an assistant connected over the
// API, so both suggest the same things. An answer only ever adds or sets something; nothing here removes a plugin.
import type { SetupChange } from './plugin-api.ts';
import { TEMPLATES } from './templates.ts';
import type { Terms } from './terms.ts';

/** One answer, and what it would change. */
export interface GuideOption { value: string; label: string; changes: SetupChange[] }
/** One question of the setup guide. */
export interface GuideQuestion { id: string; ask: string; hint?: string; /** Several answers may be ticked. */ many?: boolean; options: GuideOption[] }
/** The answers so far, by question. */
export type GuideAnswers = Record<string, string | string[]>;

const add = (...ids: string[]): SetupChange[] => ids.map((plugin) => ({ kind: 'install', plugin }));
const set = (plugin: string, key: string, value: string | number | boolean): SetupChange => ({ kind: 'setting', plugin, key, value });
const words = (t: Terms): SetupChange[] => (Object.keys(t) as (keyof Terms)[]).map((word) => ({ kind: 'word', word, value: t[word] }));

/**
 * The questions of the setup guide, in order. Each answer carries its own changes, so nothing has to be worked out
 * afterwards.
 */
export const GUIDE: GuideQuestion[] = [
	{ id: 'place', ask: 'What kind of place is this?', hint: 'Sets the words the app uses, like Student or Customer.',
		options: TEMPLATES.map((t) =>
			({ value: t.key === 'empty' ? 'other' : t.key, label: t.key === 'empty' ? 'Something else: keep the words as they are' : t.label, changes: t.key === 'empty' ? [] : words(t.terms) })) },
	{ id: 'money', ask: 'Do people pay for what they take?',
		options: [
			{ value: 'no', label: 'No, it’s lent for free', changes: [] },
			{ value: 'invoices', label: 'Yes: we send quotes and invoices', changes: add('pricing', 'crm') },
			{ value: 'online', label: 'Yes, and they should be able to rent from a website', changes: add('pricing', 'crm', 'storefront', 'portal') }
		] },
	{ id: 'sign', ask: 'What does someone sign before taking anything?',
		options: [
			{ value: 'nothing', label: 'Nothing', changes: [] },
			{ value: 'yearly', label: 'The rules, once a year', changes: add('user-agreement') },
			{ value: 'each', label: 'What they’re taking, every time', changes: add('checkout-agreement') },
			{ value: 'both', label: 'Both', changes: add('user-agreement', 'checkout-agreement') }
		] },
	{ id: 'late', ask: 'What should happen when something is late?',
		options: [
			{ value: 'list', label: 'It shows as overdue; we chase it ourselves', changes: [] },
			{ value: 'email', label: 'Email them before and after it’s due', changes: add('reminders') },
			{ value: 'hold', label: 'Email them, and after a few late returns stop them booking', changes: add('reminders', 'holds') }
		] },
	{ id: 'limits', ask: 'Which limits do you need on who can take what?', many: true,
		options: [
			{ value: 'trained', label: 'Some things only go to people trained on them', changes: add('certifications') },
			{ value: 'count', label: 'A person can only hold so many bookings at once', changes: add('borrowing-limits') },
			{ value: 'hours', label: 'Pick-ups and returns only while we’re open', changes: add('hours') }
		] },
	{ id: 'school', ask: 'Which of these does a class or course need?', hint: 'Skip this if you don’t teach.', many: true,
		options: [
			{ value: 'classes', label: 'Class lists and terms', changes: add('rosters', 'semesters') },
			{ value: 'productions', label: 'Student productions approved before gear goes out', changes: add('productions') },
			{ value: 'instructor', label: 'The class’s own instructor approves those productions', changes: [...add('rosters', 'productions'), set('productions', 'approvers', 'instructor')] },
			{ value: 'workers', label: 'Student workers, with hours and a schedule', changes: add('student-workers', 'time-tracking', 'staffing') }
		] },
	{ id: 'counter', ask: 'How do people get their gear?', many: true,
		options: [
			{ value: 'booked', label: 'They book ahead', changes: add('calendar') },
			{ value: 'walkup', label: 'They walk up and take it now', changes: add('walk-in') },
			{ value: 'wait', label: 'They wait in line for things that are always out', changes: add('waitlist') }
		] },
	{ id: 'damage', ask: 'What do you do when something comes back damaged?',
		options: [
			{ value: 'status', label: 'Mark it as in repair', changes: [] },
			{ value: 'flag', label: 'Flag it so it can’t go out until someone clears it', changes: add('maintenance') },
			{ value: 'report', label: 'Write up what happened and follow the repair', changes: add('maintenance', 'incidents') }
		] },
	{ id: 'spaces', ask: 'Do you also look after rooms?', many: true,
		options: [
			{ value: 'rooms', label: 'Rooms or studios people book', changes: add('rooms') },
			{ value: 'labs', label: 'A lab people sign in and out of', changes: add('lab-checkin') }
		] },
	{ id: 'alerts', ask: 'Where should your team hear about it?', hint: 'Slack and Teams each need an address from you afterwards.', many: true,
		options: [
			{ value: 'app', label: 'A bell in the app', changes: add('notify') },
			{ value: 'slack', label: 'A Slack channel', changes: add('slack') },
			{ value: 'teams', label: 'A Microsoft Teams channel', changes: add('teams') }
		] }
];

/** What a change is about: a later one about the same thing takes the earlier one's place. */
export const changeKey = (c: SetupChange): string =>
	(c.kind === 'install' ? `install ${c.plugin}` : c.kind === 'setting' ? `setting ${c.plugin} ${c.key}` : c.kind === 'word' ? `word ${c.word}` : `program ${c.key}`);

/** Each thing once, as it was last said, in the order it first came up. */
export function mergeChanges(list: SetupChange[]): SetupChange[] {
	const by = new Map<string, SetupChange>();
	for (const c of list) by.set(changeKey(c), c);
	return [...by.values()];
}

/**
 * The changes a set of answers asks for, or which answer isn't one of the guide's. A question left out changes nothing.
 * @param answers By the question's id.
 * @returns One list. When two answers set the same thing, it is in it once.
 */
export function changesFor(answers: GuideAnswers): { ok: true; changes: SetupChange[] } | { ok: false; message: string } {
	const out: SetupChange[] = [];
	for (const id of Object.keys(answers)) if (!GUIDE.some((q) => q.id === id)) return { ok: false, message: `The guide has no question “${id.slice(0, 40)}”.` };
	for (const q of GUIDE) {
		if (!Object.hasOwn(answers, q.id)) continue;
		const given = ([] as unknown[]).concat(answers[q.id]);
		if (!q.many && given.length > 1) return { ok: false, message: `“${q.ask}” takes one answer.` };
		for (const v of given) {
			const o = q.options.find((x) => x.value === v);
			if (!o) return { ok: false, message: `“${String(v).slice(0, 40)}” isn’t an answer to “${q.ask}” (${q.options.map((x) => x.value).join(', ')}).` };
			out.push(...o.changes);
		}
	}
	return { ok: true, changes: mergeChanges(out) };
}
