// The list of productions, and one production with its decision.
import type { Block, RowAction, PluginPage } from '../../lib/plugin-api.ts';
import { lw, cap, day, intOf, refuse, str, when, namedBy } from '../kit.ts';
import { answerText, fieldsFor, flagsOf, ordered, readAnswers, type Flag, type Question } from './form.ts';
import {
	P, L, A, type Prod, type Scene, type Crew, json, approverRule, mayDecide, approveProduction, withdrawProduction, takeBackApproval,
	questionList, mayApprove, tell, readProd, type ProdValues, sendProduction
} from './approve.ts';
import { D, prodFields, crewFields, readCrew, answerFacts, type Draft, sceneHolder } from './fields.ts';

const STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'info' | 'danger' }> = {
	submitted: { text: 'Waiting for approval', tone: 'warn' }, approved: { text: 'Approved', tone: 'ok' }, returned: { text: 'Sent back', tone: 'danger' }, withdrawn: { text: 'Withdrawn', tone: 'info' }
};

const flagNotice = (flags: Flag[]): Block | null =>
	(flags.length
		? {
			type: 'notice', tone: 'warn',
			title: flags.length === 1 ? '1 answer is flagged for review' : `${flags.length} answers are flagged for review`,
			items: flags.map((f) => `${f.where ? `${f.where}: ` : ''}${f.note} (“${f.label}” ${f.answer})`)
		}
		: null);

export const listPage: PluginPage = {
	async load(ctx) {
		const all = await ctx.db.all<Prod>(`SELECT p.*, b.name AS borrower FROM ${P} p JOIN borrowers b ON b.id = p.borrower_id ORDER BY p.created_at DESC LIMIT 300`);
		const waiting = all.filter((p) => p.status === 'submitted');
		const approved = all.filter((p) => p.status === 'approved');
		const returned = all.filter((p) => p.status === 'returned').sort((a, b) => Number(b.created_by === ctx.staffId) - Number(a.created_by === ctx.staffId));
		const qs = await questionList(ctx);
		const hasScenes = qs.some((q) => q.section === 'scene');
		const drafts = await ctx.db.all<Draft>(`SELECT * FROM ${D} WHERE created_by = ? ORDER BY id DESC LIMIT 20`, ctx.staffId);
		const flagCell = (p: Prod) => (json<Flag[]>(p.flags, []).length ? { text: `Flagged (${json<Flag[]>(p.flags, []).length})`, tone: 'warn' as const } : '—');
		const row = (p: Prod) => ({ cells: [{ text: p.title, href: `/p/productions/view?id=${p.id}` }, p.number ?? '—', p.borrower, STATUS[p.status] ?? { text: p.status, tone: 'info' as const }] });
		// A waiting row carries its decision for someone who may decide and didn't send it. A flagged one opens
		// its page instead: its flagged answers are read before it is approved.
		const decide = async (p: Prod) => {
			const flagged = json<Flag[]>(p.flags, []).length > 0;
			const can = p.created_by !== ctx.staffId && (await mayDecide(ctx, p));
			const base = { cells: [...row(p).cells, flagCell(p)] };
			if (!can) return { ...base, actions: [{ label: 'Open', action: 'open', values: { id: p.id } }] };
			if (flagged) return { ...base, actions: [{ label: 'Review', action: 'open', values: { id: p.id }, name: `Review ${p.title}` }] };
			return {
				...base,
				actions: [
					{ label: 'Approve', action: 'approve', values: { id: p.id }, confirm: `Approve “${p.title}” and give it a number?` },
					{ label: 'Send back', action: 'open', values: { id: p.id } }
				]
			};
		};
		// Said from the same rule a production's page uses: with Class rosters off there is no instructor to ask.
		const rosterOn = ctx.settings.approvers === 'instructor' && !!(await ctx.core.use?.('rosters', 'classes'));
		const rule = ctx.settings.approvers !== 'instructor'
			? 'Administrators and anyone whose role has Approve productions approve.'
			: rosterOn ? 'The class’s instructor approves (administrators always can).' : 'Class rosters is off, so administrators and anyone whose role has Approve productions approve.';
		const blocks: Block[] = [
			{
				type: 'stats',
				items: [
					{ label: 'Waiting', value: waiting.length, ...(waiting.length ? { href: '/p/productions#waiting' } : {}) },
					{ label: 'Approved', value: approved.length, ...(approved.length ? { href: '/p/productions#approved' } : {}) },
					{ label: 'Sent back', value: returned.length, ...(returned.length ? { href: '/p/productions#sent-back' } : {}) }
				]
			},
			// Sent back comes first for the one who sent it: it is theirs to change and send again.
			...(returned.length
				? [{
					type: 'section' as const, id: 'sent-back', title: 'Sent back',
					blocks: [{
						type: 'table' as const, caption: 'Sent back', columns: ['Title', 'In charge', 'What needs changing'],
						rows: returned.map((p) =>
							({
								cells: [{ text: p.title, href: `/p/productions/view?id=${p.id}#resend` }, p.borrower, p.note || '—'],
								actions: p.created_by === ctx.staffId ? [{ label: 'Change it and send again', action: 'resendOpen', values: { id: p.id }, name: `Change it and send again: ${p.title}` }] : []
							}))
					}]
				}]
				: []),
			{
				type: 'section', id: 'waiting', title: 'Waiting for approval',
				blocks: [{
					type: 'table', caption: 'Waiting for approval', columns: ['Title', 'Number', 'In charge', 'Status', 'Flags'],
					empty: 'Nothing is waiting.', rows: await Promise.all(waiting.map(decide))
				}]
			},
			// Approved productions are open above the form: the numbers people come here to look up.
			...(approved.length
				? [{
					type: 'section' as const, id: 'approved', title: 'Approved productions',
					blocks: [{ type: 'table' as const, caption: 'Approved productions', columns: ['Title', 'Number', 'In charge', 'Status'], rows: approved.map(row) }]
				}]
				: []),
			...(drafts.length
				? [{
					type: 'table' as const, caption: 'Your drafts, not sent yet', columns: ['Title', 'Scenes'],
					rows: drafts.map((d) =>
						({ cells: [{ text: json<ProdValues>(d.data, {} as ProdValues).title || 'Untitled', href: `/p/productions/draft?id=${d.id}` }, String(json<Scene[]>(d.scenes, []).length)] }))
				}]
				: []),
			{
				type: 'form', id: 'new', title: 'Send a production for approval', action: 'create',
				submit: hasScenes ? 'Next: add its scenes' : 'Send for approval',
				layout: qs.some((q) => q.kind === 'many' && q.section === 'production') ? 'groups' : undefined,
				fields: await prodFields(ctx, undefined, qs)
			},
			{
				type: 'fold', title: 'Every production', note: `${all.length}`,
				blocks: [{ type: 'table', caption: 'Productions', columns: ['Title', 'Number', 'In charge', 'Status'], empty: 'None yet.', rows: all.map(row) }]
			}
		];
		if (ctx.settings.require === true) blocks.unshift({
			type: 'notice', tone: 'info', title: 'An approved production is required before checkout',
			text: 'A scan on a booking with no approved production linked waits until one is.'
		});
		if (ctx.staffRole === 'admin') blocks.push({
			type: 'links', style: 'plain',
			items: [{ label: qs.length ? `The form: ${qs.length} question${qs.length === 1 ? '' : 's'}` : 'Build the form', href: '/p/productions/form' }]
		});
		return {
			title: 'Productions',
			intro: `A production gets its number once it is approved. ${rule} Staff, student workers included, send one for the ${lw(ctx.terms.borrower, 'borrower')} in charge of it.`,
			blocks
		};
	},
	actions: {
		approve: async (ctx) => await approveProduction(ctx, intOf(ctx.form, 'id') ?? 0),
		open: async (ctx) => ({ redirect: `/p/productions/view?id=${intOf(ctx.form, 'id') ?? 0}#decide` }),
		resendOpen: async (ctx) => ({ redirect: `/p/productions/view?id=${intOf(ctx.form, 'id') ?? 0}#resend` }),
		async create(ctx) {
			const qs = await questionList(ctx);
			const r = await readProd(ctx, qs);
			if (r.problem) return r.problem;
			// With questions asked for each scene, it waits as a draft while its scenes are added.
			if (qs.some((q) => q.section === 'scene')) {
				const id = Number((await ctx.db.run(
					`INSERT INTO ${D} (created_by, data, form, created_at) VALUES (?, ?, ?, ?)`, ctx.staffId, JSON.stringify(r.v),
					JSON.stringify(qs), ctx.now.toISOString()
				)).lastInsertRowid);
				return { redirect: `/p/productions/draft?id=${id}` };
			}
			return await sendProduction(ctx, r.v!, [], []);
		}
	}
};

export const viewPage: PluginPage = {
	record: { kind: 'production', name: 'A production', named: namedBy('p_productions_items', "title") },
	async load(ctx) {
		const id = intOf(ctx.url.searchParams, 'id') ?? 0;
		const p = await ctx.db.get<Prod>(`SELECT p.*, b.name AS borrower FROM ${P} p JOIN borrowers b ON b.id = p.borrower_id WHERE p.id = ?`, id);
		if (!p) return { title: 'No such production', blocks: [{ type: 'notice', tone: 'error', title: 'That production isn’t here.', action: { label: 'All productions', href: '/p/productions' } }] };
		const links = await ctx.db.all<{ booking_id: number; status: string }>(
			`SELECT l.booking_id, b.status FROM ${L} l JOIN bookings b ON b.id = l.booking_id WHERE l.production_id = ? ORDER BY l.booking_id DESC`,
			id
		);
		const st = STATUS[p.status] ?? { text: p.status, tone: 'info' as const };
		const flags = json<Flag[]>(p.flags, []);
		const crew = json<Crew[]>(p.crew, []);
		const rule = await approverRule(ctx, p);
		const given = await ctx.db.all<{ name: string; staff_id: number; at: string }>(
			`SELECT s.name, a.staff_id, a.at FROM ${A} a JOIN staff s ON s.id = a.staff_id WHERE a.production_id = ? ORDER BY a.at`, id
		);
		const decides = await mayDecide(ctx, p, rule);
		const blocks: Block[] = [];
		if (ctx.url.searchParams.get('approved') && p.status === 'approved') blocks.push({
			type: 'notice', tone: 'ok', title: `Approved. Its number is ${p.number}.`,
			text: 'Your own productions are approved as you send them.'
		});
		if (ctx.url.searchParams.get('sent')) blocks.push({ type: 'notice', tone: 'ok', title: 'Sent for approval.', text: `It gets its number once it is approved. Who approves: ${rule.who}.` });
		if (p.status === 'returned' && p.note) blocks.push({ type: 'notice', tone: 'warn', title: 'Sent back', text: p.note });
		if (p.status === 'withdrawn') blocks.push({ type: 'notice', tone: 'info', title: p.number ? `Withdrawn: ${p.number} no longer opens a checkout` : 'Withdrawn', text: p.note || undefined });
		// Approved: the flagged answers were reviewed, and the page says by whom (the school's record that someone looked).
		const by = p.status === 'approved' && given.length ? given.map((g) => g.name).join(' and ') : '';
		const fn = flagNotice(flags);
		if (fn && p.status !== 'withdrawn') blocks.push(
			by && fn.type === 'notice' ? { ...fn, tone: 'info', title: `${flags.length === 1 ? '1 flagged answer' : `${flags.length} flagged answers`}, reviewed by ${by}` } : fn
		);
		blocks.push({
			type: 'facts',
			items: [
				{ label: 'Status', value: st.text }, { label: 'Number', value: p.number ?? 'Not yet' },
				{ label: `${cap(ctx.terms.borrower, 'Borrower')} in charge`, value: p.borrower },
				...(p.class_name ? [{ label: 'Class', value: p.class_name }] : []),
				{ label: 'Dates', value: p.starts_on ? `${day(p.starts_on + 'T12:00:00Z', 'UTC')}${p.ends_on ? ` to ${day(p.ends_on + 'T12:00:00Z', 'UTC')}` : ''}` : 'Not given' },
				{ label: 'Sent', value: when(p.created_at, ctx.zone) },
				...(by ? [{ label: 'Approved by', value: given.map((g) => `${g.name}, ${when(g.at, ctx.zone)}`).join('; ') }] : [])
			]
		});
		// Who approves reads as a sentence across the page, not squeezed into a fact's narrow cell.
		if (p.status === 'submitted') blocks.push({
			type: 'text',
			text: `Who approves: ${rule.who + (rule.needs === 2 ? ` (${given.length} of 2 so far${given.length ? `: ${given.map((g) => g.name).join(', ')}` : ''})` : '')}`
		});
		if (rule.note && p.status === 'submitted') blocks.push({ type: 'text', muted: true, text: rule.note });
		if (p.about) blocks.push({ type: 'text', text: p.about });
		const af = answerFacts(p);
		if (af.production.length) blocks.push({ type: 'facts', items: af.production });
		for (const sc of af.scenes) blocks.push({
			type: 'section', title: sc.title,
			blocks: sc.items.length ? [{ type: 'facts', items: sc.items }] : [{ type: 'text', muted: true, text: 'No answers.' }]
		});
		const mine = ctx.staffRole === 'admin' || p.created_by === ctx.staffId;
		// The crew can change while it waits, is sent back or is approved: who is on set isn't what was approved.
		const crewOpen = ['submitted', 'returned', 'approved'].includes(p.status);
		if (crew.length || (mine && crewOpen)) {
			const inner: Block[] = [{ type: 'text', text: crew.length ? crew.map((c) => c.name).join(', ') : 'Nobody named yet.' }];
			if (mine && crewOpen) {
				const cf = await crewFields(ctx, p.class_id, crew);
				inner.push({
					type: 'fold', id: 'crew-edit', title: crew.length ? 'Change the crew' : 'Name the crew',
					blocks: [{ type: 'form', id: 'crew-form', action: 'crew', submit: 'Save the crew', layout: cf.layout, fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }, ...cf.fields] }]
				});
			}
			blocks.push({ type: 'section', id: 'crew', title: 'Crew', blocks: inner });
		}
		// With Training and certifications: who on it lacks a certification the linked gear needs. The scan still
		// checks the person each checkout is for; this is for the rest of the crew, who handle it too.
		if (links.length && p.status !== 'withdrawn') {
			const people = [{ id: p.borrower_id, name: p.borrower }, ...crew.filter((c) => c.id && c.id !== p.borrower_id)];
			const lacks = await ctx.core.use<string[]>('certifications', 'missing', { people, bookingIds: links.map((l) => l.booking_id) });
			if (lacks?.length) blocks.push({
				type: 'notice', tone: 'warn',
				title: lacks.length === 1 ? 'Someone on it lacks a certification the gear needs' : `${lacks.length} certifications the gear needs are missing`,
				items: lacks.map((x) => `${x}.`), action: { label: 'Training and certifications', href: '/p/certifications' }
			});
		}
		blocks.push({
			type: 'table', caption: `Linked ${lw(ctx.terms.bookings, 'bookings')}`, columns: [cap(ctx.terms.booking, 'Booking'), 'Status'],
			empty: 'None yet.',
			rows: links.map((l) => ({ cells: [{ text: `#${l.booking_id}`, href: `/bookings/${l.booking_id}` }, l.status] }))
		});
		if (p.status === 'approved')
			blocks.push(
				{ type: 'text', muted: true, text: `To link it, open the ${lw(ctx.terms.booking, 'booking')} and choose “Link a production”.` },
				{ type: 'links', items: [{ label: `Link it to a ${lw(ctx.terms.booking, 'booking')}`, href: '/bookings' }] }
			);
		const already = given.some((g) => g.staff_id === ctx.staffId);
		if (p.status === 'submitted' && decides && (p.created_by !== ctx.staffId || rule.alone) && !already) {
			if (p.created_by === ctx.staffId) blocks.push({
				type: 'notice', tone: 'info', title: 'You sent it, and nobody else can approve it',
				text: 'So you approve it yourself, after the same review. Add a staff account with Approve productions (Settings → People) for a second look.'
			});
			blocks.push({
				type: 'form', id: 'decide', title: rule.needs === 2 ? `Approve (${given.length + 1} of 2)` : 'Approve', action: 'approve',
				submit: rule.needs === 2 && given.length === 0 ? 'Give the first approval' : 'Approve and give it a number',
				fields: [
					{ name: 'id', label: '', type: 'hidden', value: p.id },
					...flags.map((f, i) =>
						({ name: `reviewed_${i}`, label: `Reviewed: ${f.where ? `${f.where}, ` : ''}${f.label} (“${f.answer}”)${f.note ? `. ${f.note}` : ''}`, type: 'checkbox' as const, required: true }))
				]
			});
			// Sending your own back is withdrawing it (below); sendBack refuses it.
			if (p.created_by !== ctx.staffId) blocks.push({
				type: 'form', id: 'back', title: 'Send it back', action: 'sendBack', submit: 'Send it back', tone: 'danger',
				fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }, { name: 'note', label: 'What needs changing', type: 'textarea', max: 1000, required: true }]
			});
		} else if (p.status === 'submitted') blocks.push({
			type: 'notice', tone: 'info', title: already ? 'Your approval is in' : 'Waiting for approval',
			text: already ? 'It needs another approver.' : p.created_by === ctx.staffId ? 'Someone other than you approves it.' : `Who approves: ${rule.who}.`
		});
		if (p.status === 'approved' && mayApprove(ctx)) blocks.push({
			type: 'fold', id: 'take-back', title: 'Take back the approval', note: 'Its number stops working',
			blocks: [{
				type: 'form', id: 'take-back-form', action: 'takeBack', submit: 'Take back the approval', tone: 'danger',
				fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }, { name: 'reason', label: 'Why', type: 'text', max: 500, required: true }]
			}]
		});
		if ((p.status === 'submitted' || p.status === 'returned') && mine) blocks.push({
			type: 'fold', id: 'withdraw', title: 'Withdraw it', note: 'It won’t get a number',
			blocks: [{
				type: 'form', id: 'withdraw-form', action: 'withdraw', submit: 'Withdraw it', tone: 'danger',
				fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }, { name: 'sure', label: 'Yes, withdraw this production', type: 'checkbox', required: true }]
			}]
		});
		if ((p.status === 'returned' || p.status === 'withdrawn') && mine) {
			// Its scenes can change before it goes again: most of what an approver sends back is about a scene.
			const holder = await sceneHolder(ctx, 'production', p.id);
			if (holder && holder.qs.some((q) => q.section === 'scene')) {
				const sq = ordered(holder.qs, 'scene');
				const m = holder.list.length;
				blocks.push({ type: 'section', id: 'scenes', title: 'Its scenes', blocks: [
					{
						type: 'table', caption: 'Scenes', columns: ['Scene', 'Answers'], empty: 'No scenes. Add one below.',
						rows: holder.list.map((sc, i) =>
							({
								cells: [`Scene ${i + 1}, ${sc.name}`, sq.filter((q) => sc.answers[String(q.id)] !== undefined).map((q) => `${q.label} ${answerText(sc.answers[String(q.id)])}`).join(' · ') || '—'],
								actions: [
									{ label: 'Change', action: 'editScene', values: { of: 'production', id: p.id, scene: i }, name: `Change scene ${i + 1}, ${sc.name}` },
									...(m > 1
										? [{
											label: 'Remove', action: 'dropScene', values: { id: p.id, scene: i }, name: `Remove scene ${i + 1}, ${sc.name}`,
											tone: 'danger' as const, confirm: `Remove scene ${i + 1}, ${sc.name}?`
										}]
										: [])
								] as RowAction[]
							}))
					},
					{
						type: 'fold', id: 'add-scene', title: `Add scene ${m + 1}`,
						blocks: [{
							type: 'form', id: 'add-scene-form', action: 'putScene', submit: `Add scene ${m + 1}`, tone: 'quiet',
							layout: sq.some((q) => q.kind === 'many') ? 'groups' : undefined,
							fields: [
								{ name: 'id', label: '', type: 'hidden', value: p.id },
								{ name: 'scene_name', label: 'Scene', type: 'text', max: 80, required: true, hint: 'A few words, like “Rooftop at night”.' },
								...fieldsFor(holder.qs, 'scene')
							]
						}]
					}
				] });
			}
			// Sent again with the questions asked now; its scenes keep the answers they were given.
			const qs = await questionList(ctx);
			blocks.push({
				type: 'form', id: 'resend',
				title: p.status === 'withdrawn' ? (p.number ? `Send it again (it keeps ${p.number} once approved)` : 'Send it again') : 'Change it and send again',
				action: 'resend', submit: 'Send again',
				layout: qs.some((q) => q.kind === 'many' && q.section === 'production') ? 'groups' : undefined,
				fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }, ...(await prodFields(ctx, p, qs))]
			});
		}
		return { title: p.title, intro: p.number ? `Production ${p.number}` : 'Production', blocks };
	},
	actions: {
		async approve(ctx) {
			// One tick per flagged answer, each named: all of them, or it isn't reviewed.
			const pid = intOf(ctx.form, 'id') ?? 0;
			const row = await ctx.db.get<{ flags: string }>(`SELECT flags FROM ${P} WHERE id = ?`, pid);
			const n = json<Flag[]>(row?.flags ?? '[]', []).length;
			const reviewed = n > 0 && Array.from({ length: n }, (_, i) => ctx.form.get(`reviewed_${i}`) === 'yes').every(Boolean);
			return await approveProduction(ctx, pid, false, { reviewed });
		},
		takeBack: async (ctx) => await takeBackApproval(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'reason', 500)),
		async withdraw(ctx) {
			if (ctx.form.get('sure') !== 'yes') return refuse('Tick that you want to withdraw it.', 'sure');
			return await withdrawProduction(ctx, intOf(ctx.form, 'id') ?? 0);
		},
		async crew(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
			if (!p || !['submitted', 'returned', 'approved'].includes(p.status)) return { ok: false, message: 'The crew can’t change once it is withdrawn.' };
			if (ctx.staffRole !== 'admin' && p.created_by !== ctx.staffId) return { ok: false, message: 'Only the person who sent it, or an administrator, can change the crew.' };
			const crew = await readCrew(ctx, p.class_id);
			await ctx.db.run(`UPDATE ${P} SET crew = ? WHERE id = ?`, JSON.stringify(crew), id);
			return { ok: true, message: crew.length ? `Crew saved: ${crew.length} ${crew.length === 1 ? 'person' : 'people'}.` : 'Crew cleared.' };
		},
		async sendBack(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const note = str(ctx.form, 'note', 1000);
			if (!note) return refuse('Say what needs changing.', 'note');
			const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
			if (!p || !(await mayDecide(ctx, p))) return { ok: false, message: 'Only someone who decides on this production can send it back.' };
			if (p.created_by === ctx.staffId) return { ok: false, message: 'Someone else has to decide on a production you sent.' };
			const r = await ctx.db.run(
				`UPDATE ${P} SET status = 'returned', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'submitted'`, note,
				ctx.staffId, ctx.now.toISOString(), id
			);
			if (r.changes) {
				await ctx.db.run(`DELETE FROM ${A} WHERE production_id = ?`, id);
				await ctx.core.audit('production_sent_back', 'production', id, {});
				await tell(ctx, p, 'returned', note);
			}
			return r.changes ? { ok: true, message: 'Sent back with your note.' } : { ok: false, message: 'That production isn’t waiting for approval.' };
		},
		editScene: async (ctx) => ({ redirect: `/p/productions/scene?of=production&id=${intOf(ctx.form, 'id') ?? 0}&scene=${intOf(ctx.form, 'scene') ?? 0}` }),
		async dropScene(ctx) {
			const h = await sceneHolder(ctx, 'production', intOf(ctx.form, 'id') ?? 0);
			if (!h) return { ok: false, message: 'Only a production sent back or withdrawn can have its scenes changed.' };
			const i = intOf(ctx.form, 'scene') ?? -1;
			if (i < 0 || i >= h.list.length) return { ok: false, message: 'That scene isn’t here.' };
			if (h.list.length < 2) return { ok: false, message: 'A production keeps at least one scene.' };
			await h.save(h.list.filter((_, j) => j !== i));
			return { ok: true, message: `Scene ${i + 1} removed. Send it again when it’s ready.` };
		},
		async putScene(ctx) {
			const h = await sceneHolder(ctx, 'production', intOf(ctx.form, 'id') ?? 0);
			if (!h) return { ok: false, message: 'Only a production sent back or withdrawn can have its scenes changed.' };
			const r = readAnswers(h.qs, 'scene', ctx.form);
			const name = str(ctx.form, 'scene_name', 80);
			const values = { scene_name: name, ...r.raw };
			if (!name) return refuse('Name the scene.', 'scene_name', values);
			if (r.problems.length) return refuse(r.problems[0].message, r.problems[0].field, values);
			if (h.list.length >= 60) return { ok: false, message: 'A production holds at most 60 scenes.' };
			await h.save([...h.list, { name, answers: r.answers }]);
			return { redirect: h.back };
		},
		async resend(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const qs = await questionList(ctx);
			const r = await readProd(ctx, qs);
			if (r.problem) return r.problem;
			const v = r.v!;
			// Sent back or withdrawn (a slip on Withdraw, or an approval taken back). Only the
			// person who sent it, or an administrator; the sender stays the sender.
			const cur = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ?`, id);
			if (!cur || !['returned', 'withdrawn'].includes(cur.status)) return { ok: false, message: 'Only a production that was sent back or withdrawn can be sent again.' };
			if (ctx.staffRole !== 'admin' && cur.created_by !== ctx.staffId) return { ok: false, message: 'Only the person who sent it, or an administrator, can send it again.' };
			// Its scenes were answered against the form it was sent with: keep those questions for them.
			const oldForm = json<Question[]>(cur.form, []);
			const scenes = json<Scene[]>(cur.scenes, []);
			const form = [...qs.filter((q) => q.section === 'production'), ...(oldForm.length ? oldForm : qs).filter((q) => q.section === 'scene')];
			const flags = [...flagsOf(qs, 'production', v.answers), ...scenes.flatMap((sc, i) => flagsOf(form, 'scene', sc.answers, `Scene ${i + 1}, ${sc.name}`))];
			const u = await ctx.db.run(
				`UPDATE ${P} SET title = ?, borrower_id = ?, starts_on = ?, ends_on = ?, about = ?, answers = ?, form = ?, flags = ?, class_id = ?, class_name = ?, status = 'submitted', created_by = coalesce(created_by, ?), created_at = ? WHERE id = ? AND status IN ('returned', 'withdrawn')`,
				v.title, v.borrowerId, v.starts_on, v.ends_on, v.about, JSON.stringify(v.answers), JSON.stringify(form), JSON.stringify(flags),
				v.classId, v.className, ctx.staffId, ctx.now.toISOString(), id
			);
			if (!u.changes) return { ok: false, message: 'Only a production that was sent back or withdrawn can be sent again.' };
			await ctx.db.run(`DELETE FROM ${A} WHERE production_id = ?`, id);
			if (mayApprove(ctx) && ctx.settings.ownApproved !== false && !flags.length) return await approveProduction(ctx, id, true);
			await tell(ctx, { ...cur, title: v.title, class_id: v.classId, flags: JSON.stringify(flags) }, 'sent');
			return { ok: true, message: 'Sent again for approval.' };
		}
	}
};
