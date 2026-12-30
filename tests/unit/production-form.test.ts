// The production form an administrator builds: seven kinds of answer, follow-ups asked only after a given answer,
// questions asked for each scene of a draft, answers that flag a production, and who approves (anyone who approves,
// the class's instructor through Class rosters, two people for a flagged one). A production keeps the questions it
// was sent with. Without Class rosters, the instructor rule falls back to anyone who approves, and says why.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { approveProduction, approverRule, productions, questionList } from '../../src/plugins/productions/index';
import { checkQuestion, fieldsFor, flagsOf, readAnswers, PRESETS, type Question } from '../../src/plugins/productions/form';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('pf'));
	setPluginSource(() => PLUGINS);
	for (const [name, role] of [['Admin One', 'admin'], ['Rosa Diaz', 'staff'], ['Sam Lee', 'staff']] as const)
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.replace(' ', '.').toLowerCase() + '@example.org'}, 'x', ${role}, ${new Date().toISOString()})`, s);
	await setEnabled('productions', true, 1, s);
});

const form = (v: Record<string, string | number>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, String(x));
	return f;
};
const ctx = (id = 1, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: id, staffRole: id === 1 ? 'admin' : 'staff', terms: { borrower: 'student' }, zone: 'UTC', now: new Date(), core: coreFor(id, s), ...extra });
const borrower = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid);

const q = (id: number, more: Partial<Question>): Question => ({ id, section: 'production', position: id, label: `Q${id}`, kind: 'text', choices: [], required: false, hint: '', followOf: null, followWhen: '', flagWhen: '', flagNote: '', ...more });

describe('questions and answers', () => {
	const qs = [
		q(1, { label: 'Weapons?', kind: 'yesno', required: true, flagWhen: 'Yes', flagNote: 'Weapons: needs a review' }),
		q(2, { label: 'What kind?', kind: 'long', required: true, followOf: 1, followWhen: 'Yes' }),
		q(3, { label: 'Where', kind: 'one', choices: ['Campus', 'Public'], flagWhen: 'Public', flagNote: 'Permit' }),
		q(4, { label: 'Gear', kind: 'many', choices: ['Drone', 'Car rig', 'Smoke'], required: true }),
		q(5, { label: 'Shoot day', kind: 'date' }),
		q(6, { label: 'Crew size', kind: 'number' })
	];

	it('draws each kind as its field; a follow-up sits after its question and is never required in the browser', () => {
		const f = fieldsFor(qs, 'production');
		expect(f.map((x) => [x.name, x.type])).toEqual([['q1', 'select'], ['q2', 'textarea'], ['q3', 'select'], ['q4_0', 'checkbox'], ['q4_1', 'checkbox'], ['q4_2', 'checkbox'], ['q5', 'date'], ['q6', 'number']]);
		expect(f[1]).toMatchObject({ required: false, hint: expect.stringContaining('Only if you answered “Yes” to “Weapons?”') });
		expect(f[3].group).toBe('Gear');
	});

	it('reads answers back: a follow-up is required only when asked, and dropped when not', () => {
		const yes = readAnswers(qs, 'production', form({ q1: 'Yes', q4_0: 'yes' }));
		expect(yes.problems).toEqual([{ field: 'q2', message: 'You answered “Yes” to “Weapons?”: now answer “What kind?”.' }]);
		const no = readAnswers(qs, 'production', form({ q1: 'No', q2: 'left from before', q4_1: 'yes', q4_2: 'yes', q5: '2026-12-20', q6: '7' }));
		expect(no.problems).toEqual([]);
		expect(no.answers).toEqual({ 1: 'No', 4: ['Car rig', 'Smoke'], 5: '2026-12-20', 6: '7' });
	});

	it('refuses an answer that isn’t one: a made-up choice, a bad date, words for a number, nothing ticked', () => {
		const r = readAnswers(qs, 'production', form({ q1: 'Maybe', q3: 'Moon', q5: 'Friday', q6: 'six' }));
		expect(r.problems.map((p) => p.field)).toEqual(['q1', 'q3', 'q5', 'q6', 'q4_0']);
	});

	it('flags the answers that ask for a review, with where they were given', () => {
		expect(flagsOf(qs, 'production', { 1: 'Yes', 3: 'Public' }, 'Scene 2, Roof')).toEqual([
			{ question: 1, label: 'Weapons?', answer: 'Yes', note: 'Weapons: needs a review', where: 'Scene 2, Roof' },
			{ question: 3, label: 'Where', answer: 'Public', note: 'Permit', where: 'Scene 2, Roof' }
		]);
		expect(flagsOf(qs, 'production', { 1: 'No', 3: 'Campus' })).toEqual([]);
	});

	it('checks a new question as typed: choices, a follow-up of the right kind and place, a flag that is one of its answers', () => {
		const base = { label: 'Fire?', kind: 'yesno', choices: '', required: false, hint: '', section: 'production', follow: '', flagWhen: '', flagNote: '' };
		expect(checkQuestion({ ...base, label: ' ' }, qs)).toEqual({ problem: { field: 'label', message: 'Write the question.' } });
		expect(checkQuestion({ ...base, kind: 'one', choices: 'Only one' }, qs)).toMatchObject({ problem: { field: 'choices' } });
		expect(checkQuestion({ ...base, follow: '6:Yes' }, qs)).toMatchObject({ problem: { field: 'follow' } });
		expect(checkQuestion({ ...base, follow: '1:Yes', section: 'scene' }, qs)).toMatchObject({ problem: { field: 'follow', message: expect.stringContaining('is asked once') } });
		expect(checkQuestion({ ...base, flagWhen: 'Sometimes' }, qs)).toMatchObject({ problem: { field: 'flagWhen', message: 'Write one of its answers: Yes, No.' } });
		expect(checkQuestion({ ...base, flagWhen: 'yes', follow: '3:Public' }, qs)).toMatchObject({ q: { flagWhen: 'Yes', followOf: 3, followWhen: 'Public' } });
	});
});

describe('the form page, drafts and scenes', () => {
	it('a ready-made set adds its questions with their follow-ups; a production is drafted, gets two scenes and is sent with its flags', async () => {
		const formPage = productions.pages!.form;
		expect(await formPage.actions!.preset({ ...ctx(), form: form({ preset: 'film-safety' }) })).toMatchObject({ ok: true });
		const qs = await questionList(ctx());
		expect(qs).toHaveLength(PRESETS[0].questions.length);
		const stunts = qs.find((x) => x.label === 'Stunts or fights?')!;
		expect(qs.find((x) => x.label === 'Who plans the stunts, and how?')).toMatchObject({ followOf: stunts.id, followWhen: 'Yes', section: 'scene' });

		const ada = await borrower('Ada Park');
		const byLabel = (l: string) => `q${qs.find((x) => x.label === l)!.id}`;
		const made = await productions.pages![''].actions!.create({ ...ctx(2), form: form({ title: 'Night Bus', borrower: ada, [byLabel('Course')]: 'Video 2', [byLabel('Director')]: 'Ada Park' }) });
		const draft = Number(String(made.redirect).match(/draft\?id=(\d+)/)![1]);
		const page = productions.pages!.draft;
		const safe = { [byLabel('Stunts or fights?')]: 'No', [byLabel('Weapons or replicas?')]: 'No', [byLabel('Moving vehicles?')]: 'No', [byLabel('Water, fire, smoke or heights?')]: 'No', [byLabel('Anyone under 18 on set?')]: 'No', [byLabel('Where is this scene shot?')]: 'On campus' };
		// Sending with no scenes is refused; a scene missing its required follow-up is refused in words.
		expect(await page.actions!.send({ ...ctx(2), form: form({ id: draft }) })).toMatchObject({ ok: false, message: 'Add at least one scene before you send it.' });
		expect(await page.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Bus stop', ...safe, [byLabel('Stunts or fights?')]: 'Yes' }) })).toMatchObject({ ok: false, errors: { [byLabel('Who plans the stunts, and how?')]: expect.any(String) } });
		await page.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Bus stop', ...safe }) });
		await page.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Rooftop', ...safe, [byLabel('Water, fire, smoke or heights?')]: 'Yes', [byLabel('Which, and who is the safety lead?')]: 'Fog machine; Sam Rivera' }) });
		// Someone else's draft isn't theirs to send.
		expect(await page.actions!.send({ ...ctx(3), form: form({ id: draft }) })).toMatchObject({ ok: false });
		// Send is a second button on the scene form: a third scene typed and not added stops it, and nothing is lost.
		expect(await page.actions!.addScene({ ...ctx(2), form: form({ id: draft, then: 'send', scene_name: 'Roof fire', [byLabel('Stunts or fights?')]: 'Yes' }) })).toMatchObject({ ok: false, errors: { scene_name: 'Scene 3 isn’t added yet. Add it, or clear it, then send.' }, values: { scene_name: 'Roof fire' } });
		const sent = await page.actions!.addScene({ ...ctx(2), form: form({ id: draft, then: 'send' }) });
		const pid = Number(String(sent.redirect).match(/id=(\d+)/)![1]);
		const row = (await pluginDb(s).get<{ flags: string; scenes: string; status: string }>(`SELECT flags, scenes, status FROM p_productions_items WHERE id = ?`, pid))!;
		expect(row.status).toBe('submitted');
		expect(JSON.parse(row.scenes).map((x: { name: string }) => x.name)).toEqual(['Bus stop', 'Rooftop']);
		expect(JSON.parse(row.flags)).toEqual([expect.objectContaining({ label: 'Water, fire, smoke or heights?', where: 'Scene 2, Rooftop' })]);
		// The draft is gone: a second press sends nothing.
		expect(await page.actions!.send({ ...ctx(2), form: form({ id: draft }) })).toMatchObject({ ok: false });

		// A flagged production: Approve needs the tick that the flagged answer was reviewed.
		expect(await approveProduction(ctx(1), pid)).toMatchObject({ ok: false, message: 'Tick that you reviewed the flagged answer.' });
		expect(await approveProduction(ctx(1), pid, false, { reviewed: true })).toMatchObject({ ok: true, number: expect.stringMatching(/^P-/) });
		// The approved page says who approved it and that the flagged answer was reviewed by them.
		const approved = JSON.stringify(await productions.pages!.view.load!({ ...ctx(1), url: new URL(`http://x/p/productions/view?id=${pid}`) }));
		expect(approved).toContain('"label":"Approved by","value":"Admin One, ');
		expect(approved).toContain('1 flagged answer, reviewed by Admin One');

		// Removing a question later never changes what was answered: the view reads the questions it was sent with.
		await formPage.actions!.remove({ ...ctx(), form: form({ id: qs.find((x) => x.label === 'Course')!.id }) });
		const view = JSON.stringify(await productions.pages!.view.load!({ ...ctx(1), url: new URL(`http://x/p/productions/view?id=${pid}`) }));
		expect(view).toContain('"label":"Course","value":"Video 2"');
		expect(view).toContain('Scene 2: Rooftop');
	});

	it('a production sent back has its scenes changed, added and removed before it goes again; its flags follow', async () => {
		await productions.pages!.form.actions!.preset({ ...ctx(), form: form({ preset: 'film-safety' }) });
		const qs = await questionList(ctx());
		const byLabel = (l: string) => `q${qs.find((x) => x.label === l)!.id}`;
		const safe = { [byLabel('Stunts or fights?')]: 'No', [byLabel('Weapons or replicas?')]: 'No', [byLabel('Moving vehicles?')]: 'No', [byLabel('Water, fire, smoke or heights?')]: 'No', [byLabel('Anyone under 18 on set?')]: 'No', [byLabel('Where is this scene shot?')]: 'On campus' };
		const ada = await borrower('Ada Park');
		const made = await productions.pages![''].actions!.create({ ...ctx(2), form: form({ title: 'Night Bus', borrower: ada, [byLabel('Course')]: 'Video 2', [byLabel('Director')]: 'Ada Park' }) });
		const draft = Number(String(made.redirect).match(/draft\?id=(\d+)/)![1]);
		await productions.pages!.draft.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Hallway', ...safe }) });
		// A draft's scene is changed in place too.
		await productions.pages!.draft.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Rooftop', ...safe }) });
		expect(await productions.pages!.scene.actions!.saveScene({ ...ctx(2), form: form({ of: 'draft', id: draft, scene: 1, scene_name: 'Rooftop at night', ...safe }) })).toMatchObject({ redirect: `/p/productions/draft?id=${draft}` });
		const sent = await productions.pages!.draft.actions!.send({ ...ctx(2), form: form({ id: draft }) });
		const pid = Number(String(sent.redirect).match(/id=(\d+)/)![1]);
		const flagsOf = async () => JSON.parse((await pluginDb(s).get<{ flags: string }>(`SELECT flags FROM p_productions_items WHERE id = ?`, pid))!.flags);
		expect(await flagsOf()).toEqual([]);
		await productions.pages!.view.actions!.sendBack({ ...ctx(1), form: form({ id: pid, note: 'Scene 2: who is the fire marshal?' }) });
		const view = (id: number) => Promise.resolve(productions.pages!.view.load!({ ...ctx(id), url: new URL(`http://x/p/productions/view?id=${pid}`) })).then((x: unknown) => JSON.stringify(x));
		expect(await view(2)).toContain('Its scenes');
		expect(await view(3)).not.toContain('Its scenes');
		// Only the sender (or an administrator) changes them, and only while it is sent back.
		expect(await productions.pages!.scene.actions!.saveScene({ ...ctx(3), form: form({ of: 'production', id: pid, scene: 1, scene_name: 'X', ...safe }) })).toMatchObject({ ok: false });
		const fire = { ...safe, [byLabel('Water, fire, smoke or heights?')]: 'Yes', [byLabel('Which, and who is the safety lead?')]: 'Fire bars; Sam Lee is the fire marshal' };
		expect(await productions.pages!.scene.actions!.saveScene({ ...ctx(2), form: form({ of: 'production', id: pid, scene: 1, scene_name: 'Rooftop at night', ...fire }) })).toMatchObject({ redirect: `/p/productions/view?id=${pid}#scenes` });
		await productions.pages!.view.actions!.putScene({ ...ctx(2), form: form({ id: pid, scene_name: 'Stairwell', ...safe }) });
		expect(await productions.pages!.view.actions!.dropScene({ ...ctx(2), form: form({ id: pid, scene: 0 }) })).toMatchObject({ ok: true });
		const scenes = JSON.parse((await pluginDb(s).get<{ scenes: string }>(`SELECT scenes FROM p_productions_items WHERE id = ?`, pid))!.scenes);
		expect(scenes.map((x: { name: string }) => x.name)).toEqual(['Rooftop at night', 'Stairwell']);
		// Sent again: the changed scene's flag goes with it, at its new place.
		await productions.pages!.view.actions!.resend({ ...ctx(2), form: form({ id: pid, title: 'Night Bus', borrower: ada, [byLabel('Course')]: 'Video 2', [byLabel('Director')]: 'Ada Park' }) });
		expect(await flagsOf()).toEqual([expect.objectContaining({ label: 'Water, fire, smoke or heights?', where: 'Scene 1, Rooftop at night' })]);
		// Waiting for approval, its scenes are fixed.
		expect(await productions.pages!.scene.actions!.saveScene({ ...ctx(2), form: form({ of: 'production', id: pid, scene: 0, scene_name: 'X', ...safe }) })).toMatchObject({ ok: false });
	});

	it('a date answer must be a real day and a number 0 or more', () => {
		const qs = [q(1, { kind: 'date', label: 'Shoot day' }), q(2, { kind: 'number', label: 'Crew size' })];
		const f = (v: Record<string, string>) => readAnswers(qs, 'production', form(v)).problems.map((x) => x.message);
		expect(f({ q1: '2026-13-45' })).toEqual(['Enter a date for “Shoot day”.']);
		expect(f({ q1: '2026-02-30' })).toEqual(['Enter a date for “Shoot day”.']);
		expect(f({ q2: '-3' })).toEqual(['Enter a number, 0 or more, for “Crew size”.']);
		expect(f({ q1: '2026-02-28', q2: '2.5' })).toEqual([]);
	});

	it('an approver’s own production with a flagged answer is not approved as they send it', async () => {
		await productions.pages!.form.actions!.add({ ...ctx(), form: form({ label: 'Fire?', kind: 'yesno', section: 'production', flagWhen: 'Yes' }) });
		const [fire] = await questionList(ctx());
		const ada = await borrower('Ada Park');
		const r = await productions.pages![''].actions!.create({ ...ctx(1), form: form({ title: 'Flames', borrower: ada, [`q${fire.id}`]: 'Yes' }) });
		expect(r.redirect).toMatch(/sent=1/);
		const r2 = await productions.pages![''].actions!.create({ ...ctx(1), form: form({ title: 'Calm', borrower: ada, [`q${fire.id}`]: 'No' }) });
		expect(r2.redirect).toMatch(/approved=1/);
	});
});

describe('who approves', () => {
	const classWith = async (instructor: string) => {
		await setEnabled('rosters', true, 1, s);
		return Number((await pluginDb(s).run(`INSERT INTO p_rosters_classes (name, instructor, term, created_at) VALUES ('Video 2', ?, 'Fall 2026', ?)`, instructor, new Date().toISOString())).lastInsertRowid);
	};
	const send = async (settings: Record<string, unknown>, extra: Record<string, string | number> = {}) => {
		const ada = await borrower('Ada Park');
		const r = await productions.pages![''].actions!.create({ ...ctx(3, { settings }), form: form({ title: 'Night Bus', borrower: ada, ...extra }) });
		return Number(String(r.redirect).match(/id=(\d+)/)![1]);
	};

	it('with the instructor rule, the class’s instructor approves even without the role, and another staff member can’t', async () => {
		const settings = { approvers: 'instructor' };
		const cls = await classWith('Rosa Diaz');
		const pid = await send(settings, { class: cls });
		const rosa = (id: number) => ctx(id, { settings, can: () => false });
		expect(await approverRule(rosa(2), { class_id: cls, class_name: 'Video 2', flags: '[]' })).toMatchObject({ staff: 2, who: 'Rosa Diaz, the instructor of Video 2' });
		expect(await approveProduction(ctx(3, { settings, can: () => true }), pid)).toMatchObject({ ok: false });
		expect(await approveProduction(rosa(2), pid)).toMatchObject({ ok: true });
	});

	it('falls back to anyone who approves, and says why: rosters off, no class, no staff account for the instructor', async () => {
		const settings = { approvers: 'instructor' };
		expect(await approverRule(ctx(1, { settings }), { class_id: 7, class_name: 'Video 2', flags: '[]' })).toMatchObject({ staff: null, note: 'Class rosters is off, so anyone who approves productions decides.' });
		expect(await approverRule(ctx(1, { settings }), { class_id: null, class_name: '', flags: '[]' })).toMatchObject({ staff: null, note: expect.stringContaining('names no class') });
		const cls = await classWith('Professor Nobody');
		expect(await approverRule(ctx(1, { settings }), { class_id: cls, class_name: 'Video 2', flags: '[]' })).toMatchObject({ staff: null, note: expect.stringContaining('No staff account is named Professor Nobody') });
	});

	const approverRole = async (staffId: number) => {
		await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Approver', '["productions.approve"]', ${new Date().toISOString()})`, s);
		await run(sql`UPDATE staff SET role_id = (SELECT max(id) FROM roles) WHERE id = ${staffId}`, s);
	};

	it('a flagged production can need two different approvers', async () => {
		const settings = { twoForFlagged: true };
		await approverRole(2);
		await productions.pages!.form.actions!.add({ ...ctx(), form: form({ label: 'Fire?', kind: 'yesno', section: 'production', flagWhen: 'Yes' }) });
		const [fire] = await questionList(ctx());
		const pid = await send(settings, { [`q${fire.id}`]: 'Yes' });
		const first = await approveProduction(ctx(1, { settings }), pid, false, { reviewed: true });
		expect(first).toMatchObject({ ok: true, message: 'Your approval is in. It needs 1 more, from someone else.' });
		expect(first.number).toBeUndefined();
		// The same person twice is still one approval.
		expect((await approveProduction(ctx(1, { settings }), pid, false, { reviewed: true })).number).toBeUndefined();
		expect(await approveProduction(ctx(2, { settings, can: (p) => p === 'productions.approve' }), pid, false, { reviewed: true })).toMatchObject({ ok: true, number: expect.stringMatching(/^P-/) });
	});

	it('two approvals are asked only of two people besides the sender: with one, one is enough, and the page says why', async () => {
		const settings = { twoForFlagged: true };
		await productions.pages!.form.actions!.add({ ...ctx(), form: form({ label: 'Fire?', kind: 'yesno', section: 'production', flagWhen: 'Yes' }) });
		const [fire] = await questionList(ctx());
		// Staff 3 sends; staff 2 has no role that approves, so the administrator is the only one who can.
		const pid = await send(settings, { [`q${fire.id}`]: 'Yes' });
		const rule = await approverRule(ctx(1, { settings }), { class_id: null, class_name: '', flags: '[{"q":1}]', created_by: 3 });
		expect(rule).toMatchObject({ needs: 1, note: expect.stringContaining('only one person besides the sender can approve') });
		const view = JSON.stringify(await productions.pages!.view.load!({ ...ctx(1, { settings }), url: new URL(`http://x/p/productions/view?id=${pid}`) }));
		expect(view).toContain('so one is enough');
		expect(view).not.toContain('Give the first approval');
		expect(await approveProduction(ctx(1, { settings }), pid, false, { reviewed: true })).toMatchObject({ ok: true, number: expect.stringMatching(/^P-/) });
	});

	it('in a program where nobody else can approve, the sender approves their own flagged one, after the review', async () => {
		await productions.pages!.form.actions!.add({ ...ctx(), form: form({ label: 'Fire?', kind: 'yesno', section: 'production', flagWhen: 'Yes' }) });
		const [fire] = await questionList(ctx());
		await run(sql`UPDATE staff SET removed_at = ${new Date().toISOString()} WHERE id IN (2, 3)`, s);
		const ada = await borrower('Ada Park');
		const r = await productions.pages![''].actions!.create({ ...ctx(1, { settings: { twoForFlagged: true } }), form: form({ title: 'Flames', borrower: ada, [`q${fire.id}`]: 'Yes' }) });
		const pid = Number(String(r.redirect).match(/id=(\d+)/)![1]);
		expect(await approverRule(ctx(1, { settings: { twoForFlagged: true } }), { class_id: null, class_name: '', flags: '[{"q":1}]', created_by: 1 })).toMatchObject({ alone: true, needs: 1 });
		const view = JSON.stringify(await productions.pages!.view.load!({ ...ctx(1, { settings: { twoForFlagged: true } }), url: new URL(`http://x/p/productions/view?id=${pid}`) }));
		expect(view).toContain('You sent it, and nobody else can approve it');
		// Sending your own back is always refused, so it isn't offered; withdrawing it is.
		expect(view).not.toContain('sendBack');
		expect(view).toContain('"withdraw"');
		expect(view).toContain('"name":"reviewed_0"');
		// Not ticked: refused. Ticked: approved, by the one person there is.
		expect(await productions.pages!.view.actions!.approve({ ...ctx(1, { settings: { twoForFlagged: true } }), form: form({ id: pid }) })).toMatchObject({ ok: false });
		expect(await productions.pages!.view.actions!.approve({ ...ctx(1, { settings: { twoForFlagged: true } }), form: form({ id: pid, reviewed_0: 'yes' }) })).toMatchObject({ ok: true, number: expect.stringMatching(/^P-/) });
		// With a second administrator, the sender can't.
		await run(sql`UPDATE staff SET removed_at = NULL, role = 'admin' WHERE id = 2`, s);
		const r2 = await productions.pages![''].actions!.create({ ...ctx(1), form: form({ title: 'Flames again', borrower: ada, [`q${fire.id}`]: 'Yes' }) });
		const pid2 = Number(String(r2.redirect).match(/id=(\d+)/)![1]);
		expect(await approveProduction(ctx(1), pid2, false, { reviewed: true })).toMatchObject({ ok: false, message: 'Someone else has to approve a production you sent.' });
	});

	it('a question is changed in place; its follow-ups keep it a question of its own with their answer', async () => {
		const add = (v: Record<string, string>) => productions.pages!.form.actions!.add({ ...ctx(), form: form(v) });
		await add({ label: 'Stunts?', kind: 'yesno', section: 'scene', flagWhen: 'Yes' });
		const [stunts] = await questionList(ctx());
		await add({ label: 'Explain', kind: 'text', section: 'scene', follow: `${stunts.id}:Yes` });
		const change = (v: Record<string, string | number>) => productions.pages!.question.actions!.change({ ...ctx(), form: form(v) });
		expect(await change({ id: stunts.id, label: 'Stunts or fights?', kind: 'yesno', section: 'scene', follow: 'always', flagWhen: 'Yes', required: 'yes' })).toMatchObject({ redirect: '/p/productions/form?changed=1' });
		const after = await questionList(ctx());
		expect(after.find((q) => q.id === stunts.id)).toMatchObject({ label: 'Stunts or fights?', required: true, position: stunts.position });
		// Its follow-up hangs on "Yes" and its place: those stay.
		expect(await change({ id: stunts.id, label: 'Stunts?', kind: 'text', section: 'scene', follow: 'always' })).toMatchObject({ ok: false, errors: { kind: expect.stringContaining('follows the answer “Yes”') } });
		expect(await change({ id: stunts.id, label: 'Stunts?', kind: 'yesno', section: 'production', follow: 'always' })).toMatchObject({ ok: false, errors: { section: expect.any(String) } });
		const view = JSON.stringify(await productions.pages!.question.load!({ ...ctx(), url: new URL(`http://x/p/productions/question?id=${stunts.id}`) }));
		expect(view).toContain('Stunts or fights?');
	});

	it('a ready-made set is not added twice, and Remove every question needs its tick', async () => {
		const preset = () => productions.pages!.form.actions!.preset({ ...ctx(), form: form({ preset: 'film-safety' }) });
		expect(await preset()).toMatchObject({ ok: true });
		const n = (await questionList(ctx())).length;
		expect(await preset()).toMatchObject({ ok: false, message: expect.stringContaining('already has most of') });
		expect((await questionList(ctx())).length).toBe(n);
		expect(await productions.pages!.form.actions!.clearAll({ ...ctx(), form: form({}) })).toMatchObject({ ok: false });
		expect(await productions.pages!.form.actions!.clearAll({ ...ctx(), form: form({ sure: 'yes' }) })).toMatchObject({ ok: true });
		expect(await questionList(ctx())).toEqual([]);
	});

	it('a removed instructor is not named: anyone who approves decides', async () => {
		const settings = { approvers: 'instructor' };
		const cls = await classWith('Rosa Diaz');
		await run(sql`UPDATE staff SET removed_at = ${new Date().toISOString()} WHERE id = 2`, s);
		expect(await approverRule(ctx(1, { settings }), { class_id: cls, class_name: 'Video 2', flags: '[]' })).toMatchObject({ staff: null, note: expect.stringContaining('No staff account is named Rosa Diaz') });
	});
});

describe('changing the form while a draft waits', () => {
	it('the draft keeps its questions, so an answer never moves to another question; a removed question’s id is never given out again', async () => {
		const page = productions.pages!.form;
		await page.actions!.add({ ...ctx(), form: form({ label: 'Where is this scene shot?', kind: 'one', choices: 'On campus\nOff campus, public place', section: 'scene', flagWhen: 'Off campus, public place', flagNote: 'Needs a permit' }) });
		const [where] = await questionList(ctx());
		const ada = await borrower('Ada Park');
		const made = await productions.pages![''].actions!.create({ ...ctx(2), form: form({ title: 'Night Bus', borrower: ada }) });
		const draft = Number(String(made.redirect).match(/draft\?id=(\d+)/)![1]);
		await productions.pages!.draft.actions!.addScene({ ...ctx(2), form: form({ id: draft, scene_name: 'Bus stop', [`q${where.id}`]: 'Off campus, public place' }) });
		// The form changes while the draft waits: the question goes, another comes.
		await page.actions!.remove({ ...ctx(), form: form({ id: where.id }) });
		await page.actions!.add({ ...ctx(), form: form({ label: 'Is the set indoors?', kind: 'text', section: 'scene' }) });
		const [indoors] = await questionList(ctx());
		expect(indoors.id).toBeGreaterThan(where.id);
		const draftPage = JSON.stringify(await productions.pages!.draft.load!({ ...ctx(2), url: new URL(`http://x/p/productions/draft?id=${draft}`) }));
		expect(draftPage).toContain('Where is this scene shot?');
		expect(draftPage).not.toContain('Is the set indoors?');
		const sent = await productions.pages!.draft.actions!.send({ ...ctx(2), form: form({ id: draft }) });
		const pid = Number(String(sent.redirect).match(/id=(\d+)/)![1]);
		const row = (await pluginDb(s).get<{ flags: string; status: string }>(`SELECT flags, status FROM p_productions_items WHERE id = ?`, pid))!;
		expect(row.status).toBe('submitted');
		expect(JSON.parse(row.flags)).toEqual([expect.objectContaining({ label: 'Where is this scene shot?', answer: 'Off campus, public place' })]);
	});
});
