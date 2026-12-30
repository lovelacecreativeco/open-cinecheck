// The pages where somebody writes a production’s request: the draft, its scenes, and the booking it goes with.
import type { Block, PageContext, RowAction, PluginPage } from '../../lib/plugin-api.ts';
import { lw, cap, day, intOf, refuse, str, toDay } from '../kit.ts';
import { answerText, fieldsFor, ordered, readAnswers } from './form.ts';
import { P, L, type Prod, linkedTo, questionList, readProd, sendProduction } from './approve.ts';
import { D, prodFields, draftOf, sceneHolder } from './fields.ts';

/** Send a draft with its scenes. Gone first, so a second press never sends it twice. */
async function sendDraft(ctx: PageContext, d: Awaited<ReturnType<typeof draftOf>>): ReturnType<typeof sendProduction> {
	if (!d) return { ok: false, message: 'That draft isn’t here. It may have been sent already.' };
	if (!d.list.length) return { ok: false, message: 'Add at least one scene before you send it.' };
	const gone = await ctx.db.run(`DELETE FROM ${D} WHERE id = ?`, d.id);
	if (!gone.changes) return { ok: false, message: 'That draft was sent a moment ago.' };
	return await sendProduction(ctx, d.v, d.list, [], d.qs ?? undefined);
}

export const draftPage: PluginPage = {
	async load(ctx) {
		const d = await draftOf(ctx, intOf(ctx.url.searchParams, 'id') ?? 0);
		if (!d) return {
			title: 'No such draft',
			blocks: [{ type: 'notice', tone: 'error', title: 'That draft isn’t here. It may have been sent already.', action: { label: 'Productions', href: '/p/productions' } }]
		};
		const qs = d.qs ?? (await questionList(ctx));
		const sceneQs = ordered(qs, 'scene');
		const n = d.list.length;
		const inCharge = (await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, d.v.borrowerId))?.name ?? '—';
		const blocks: Block[] = [
			{
				type: 'facts',
				items: [
					{ label: 'Title', value: d.v.title }, { label: 'In charge', value: inCharge },
					...(d.v.className ? [{ label: 'Class', value: d.v.className }] : []),
					{ label: 'Dates', value: d.v.starts_on ? `${day(d.v.starts_on + 'T12:00:00Z', 'UTC')}${d.v.ends_on ? ` to ${day(d.v.ends_on + 'T12:00:00Z', 'UTC')}` : ''}` : 'Not given' },
					...ordered(qs, 'production').filter((q) => (d.v.answers ?? {})[String(q.id)] !== undefined).map((q) => ({ label: q.label, value: answerText((d.v.answers ?? {})[String(q.id)]) }))
				]
			},
			{ type: 'links', style: 'plain', items: [{ label: 'Change these details', href: '#details' }] },
			{
				type: 'table', caption: 'Scenes', columns: ['Scene', 'Answers'], empty: 'No scenes yet. Add the first below.',
				rows: d.list.map((sc, i) =>
					({
						cells: [
							`Scene ${i + 1}, ${sc.name}`,
							sceneQs.filter((q) => sc.answers[String(q.id)] !== undefined).map((q) => `${q.label} ${answerText(sc.answers[String(q.id)])}`).join(' · ') || '—'
						],
						actions: [
							{ label: 'Change', action: 'editScene', values: { of: 'draft', id: d.id, scene: i }, name: `Change scene ${i + 1}, ${sc.name}` },
							{ label: 'Remove', action: 'removeScene', values: { id: d.id, scene: i }, name: `Remove scene ${i + 1}, ${sc.name}`, tone: 'danger' as const }
						] as RowAction[]
					}))
			},
			// Send is a second button on the scene form, offered once there is a scene to send, so a scene typed and not
			// added can't go unnoticed: Send refuses while the box holds anything (addScene with then=send).
			{
				type: 'form', id: 'scene', title: `Add scene ${n + 1}`, action: 'addScene', submit: `Add scene ${n + 1}`,
				tone: n ? 'quiet' : undefined, ...(n ? { also: { label: `Send it with ${n} scene${n === 1 ? '' : 's'}`, value: 'send' } } : {}),
				layout: sceneQs.some((q) => q.kind === 'many') ? 'groups' : undefined,
				fields: [
					{ name: 'id', label: '', type: 'hidden', value: d.id },
					{
						name: 'scene_name', label: 'Scene', type: 'text', max: 80, required: true,
						hint: n ? 'A few words, like “Rooftop at night”. Leave the scene empty to send it as it is.' : 'A few words, like “Rooftop at night”.'
					},
					...fieldsFor(qs, 'scene')
				]
			},
			...(n ? [] : [{ type: 'text' as const, muted: true, text: 'Add a scene first: then it can be sent for approval.' }]),
			{
				type: 'fold', id: 'details', title: 'Change the details',
				blocks: [{
					type: 'form', id: 'details-form', action: 'details', submit: 'Save the details',
					fields: [
						{ name: 'id', label: '', type: 'hidden', value: d.id },
						...(await prodFields(
							ctx,
							{ title: d.v.title, borrower_id: d.v.borrowerId, class_id: d.v.classId, starts_on: d.v.starts_on, ends_on: d.v.ends_on, about: d.v.about, answers: JSON.stringify(d.v.answers) },
							qs
						))
					]
				}]
			},
			{
				type: 'fold', id: 'discard', title: 'Throw this draft away',
				blocks: [{
					type: 'form', id: 'discard-form', action: 'discard', submit: 'Throw it away', tone: 'danger',
					fields: [{ name: 'id', label: '', type: 'hidden', value: d.id }, { name: 'sure', label: 'Yes, throw this draft away', type: 'checkbox', required: true }]
				}]
			}
		];
		return { title: d.v.title || 'Draft production', intro: 'Not sent yet. Add each scene, then send it for approval.', blocks };
	},
	actions: {
		async addScene(ctx) {
			const d = await draftOf(ctx, intOf(ctx.form, 'id') ?? 0);
			if (!d) return { ok: false, message: 'That draft isn’t here.' };
			const qs = d.qs ?? (await questionList(ctx));
			const r = readAnswers(qs, 'scene', ctx.form);
			const name = str(ctx.form, 'scene_name', 80);
			const values = { scene_name: name, ...r.raw };
			if (ctx.form.get('then') === 'send') {
				// Sent from the scene form: only with the scene box empty, so nothing typed is thrown away.
				const typed = name || Object.values(r.raw).some((v) => (Array.isArray(v) ? v.length : String(v ?? '').trim()));
				if (typed) return refuse(`Scene ${d.list.length + 1} isn’t added yet. Add it, or clear it, then send.`, 'scene_name', values);
				return await sendDraft(ctx, d);
			}
			if (!name) return refuse('Name the scene.', 'scene_name', values);
			if (r.problems.length) return refuse(r.problems[0].message, r.problems[0].field, values);
			if (d.list.length >= 60) return { ok: false, message: 'A production holds at most 60 scenes.' };
			await ctx.db.run(`UPDATE ${D} SET scenes = ? WHERE id = ?`, JSON.stringify([...d.list, { name, answers: r.answers }]), d.id);
			return { redirect: `/p/productions/draft?id=${d.id}#scene` };
		},
		editScene: async (ctx) => ({ redirect: `/p/productions/scene?of=draft&id=${intOf(ctx.form, 'id') ?? 0}&scene=${intOf(ctx.form, 'scene') ?? 0}` }),
		async removeScene(ctx) {
			const d = await draftOf(ctx, intOf(ctx.form, 'id') ?? 0);
			if (!d) return { ok: false, message: 'That draft isn’t here.' };
			const i = intOf(ctx.form, 'scene') ?? -1;
			if (i < 0 || i >= d.list.length) return { ok: false, message: 'That scene isn’t here.' };
			await ctx.db.run(`UPDATE ${D} SET scenes = ? WHERE id = ?`, JSON.stringify(d.list.filter((_, j) => j !== i)), d.id);
			return { ok: true, message: `Scene ${i + 1} removed.` };
		},
		async details(ctx) {
			const d = await draftOf(ctx, intOf(ctx.form, 'id') ?? 0);
			if (!d) return { ok: false, message: 'That draft isn’t here.' };
			const r = await readProd(ctx, d.qs ?? undefined);
			if (r.problem) return r.problem;
			await ctx.db.run(`UPDATE ${D} SET data = ? WHERE id = ?`, JSON.stringify(r.v), d.id);
			return { ok: true, message: 'Saved.' };
		},
		async discard(ctx) {
			if (ctx.form.get('sure') !== 'yes') return refuse('Tick that you want to throw it away.', 'sure');
			const d = await draftOf(ctx, intOf(ctx.form, 'id') ?? 0);
			if (d) await ctx.db.run(`DELETE FROM ${D} WHERE id = ?`, d.id);
			return { redirect: '/p/productions' };
		},
		async send(ctx) {
			return await sendDraft(ctx, await draftOf(ctx, intOf(ctx.form, 'id') ?? 0));
		}
	}
};

export const scenePage: PluginPage = {
	async load(ctx) {
		const of = ctx.url.searchParams.get('of') === 'draft' ? 'draft' : 'production';
		const id = intOf(ctx.url.searchParams, 'id') ?? 0;
		const i = intOf(ctx.url.searchParams, 'scene') ?? -1;
		const h = await sceneHolder(ctx, of, id);
		const sc = h?.list[i];
		if (!h || !sc) return {
			title: 'No such scene',
			blocks: [{
				type: 'notice', tone: 'error',
				title: 'That scene can’t be changed now. A production waiting for approval or approved keeps its scenes.',
				action: { label: 'Productions', href: '/p/productions' }
			}]
		};
		const sq = ordered(h.qs, 'scene');
		return {
			title: `Change scene ${i + 1}`,
			intro: sc.name,
			blocks: [
				{
					type: 'form', id: 'scene', action: 'saveScene', submit: 'Save the scene',
					layout: sq.some((q) => q.kind === 'many') ? 'groups' : undefined,
					fields: [
						{ name: 'of', label: '', type: 'hidden', value: of }, { name: 'id', label: '', type: 'hidden', value: id },
						{ name: 'scene', label: '', type: 'hidden', value: i },
						{ name: 'scene_name', label: 'Scene', type: 'text', max: 80, required: true, value: sc.name },
						...fieldsFor(h.qs, 'scene', sc.answers)
					]
				},
				{ type: 'links', style: 'plain', items: [{ label: 'Back without saving', href: h.back }] }
			]
		};
	},
	actions: {
		async saveScene(ctx) {
			const of = ctx.form.get('of') === 'draft' ? 'draft' : 'production';
			const h = await sceneHolder(ctx, of, intOf(ctx.form, 'id') ?? 0);
			const i = intOf(ctx.form, 'scene') ?? -1;
			if (!h || !h.list[i]) return { ok: false, message: 'That scene can’t be changed now.' };
			const r = readAnswers(h.qs, 'scene', ctx.form);
			const name = str(ctx.form, 'scene_name', 80);
			const values = { scene_name: name, ...r.raw };
			if (!name) return refuse('Name the scene.', 'scene_name', values);
			if (r.problems.length) return refuse(r.problems[0].message, r.problems[0].field, values);
			await h.save(h.list.map((x, j) => (j === i ? { name, answers: r.answers } : x)));
			return { redirect: h.back };
		}
	}
};

export const linkPage: PluginPage = {
	async load(ctx) {
		const bookingId = intOf(ctx.url.searchParams, 'booking') ?? 0;
		const b = await ctx.core.booking(bookingId);
		if (!b) return { title: 'No such booking', blocks: [{ type: 'notice', tone: 'error', title: `That ${lw(ctx.terms.booking, 'booking')} isn’t here.` }] };
		const now = await linkedTo(ctx.db, bookingId);
		const choices = await ctx.db.all<Prod>(
			`SELECT p.*, br.name AS borrower FROM ${P} p JOIN borrowers br ON br.id = p.borrower_id WHERE p.status = 'approved' AND (p.ends_on IS NULL OR p.ends_on >= ?) ORDER BY (p.borrower_id = ?) DESC, p.decided_at DESC LIMIT 300`,
			toDay(ctx.now, ctx.zone), b.borrower_id
		);
		const blocks: Block[] = [{ type: 'links', items: [{ label: `Back to ${lw(ctx.terms.booking, 'booking')} #${b.id}`, href: `/bookings/${b.id}` }] }];
		blocks.push({
			type: 'facts',
			items: [{ label: cap(ctx.terms.booking, 'Booking'), value: `#${b.id} for ${b.borrower}` }, { label: 'Linked now', value: now ? `${now.number ?? 'no number'} • ${now.title}` : 'Nothing' }]
		});
		if (choices.length)
			blocks.push({
				type: 'form', id: 'link', title: 'Link an approved production', action: 'link', submit: 'Link it',
				fields: [
					{ name: 'booking', label: '', type: 'hidden', value: b.id },
					{
						name: 'production', label: 'Production', type: 'select', required: true, value: now?.id,
						options: choices.map((p) => ({ value: p.id, label: `${p.number} • ${p.title} (${p.borrower})` }))
					}
				]
			});
		else blocks.push({ type: 'notice', tone: 'info', title: 'No approved productions yet', action: { label: 'Send one for approval', href: '/p/productions' } });
		if (now) blocks.push({ type: 'form', id: 'unlink', action: 'unlink', submit: 'Unlink it', tone: 'danger', fields: [{ name: 'booking', label: '', type: 'hidden', value: b.id }] });
		return { title: `Link a production to #${b.id}`, blocks };
	},
	actions: {
		async link(ctx) {
			const bookingId = intOf(ctx.form, 'booking') ?? 0, pid = intOf(ctx.form, 'production') ?? 0;
			const b = await ctx.core.booking(bookingId);
			if (!b || !['reserved', 'out', 'draft'].includes(b.status)) return { ok: false, message: 'That booking can’t take a production now.' };
			const p = await ctx.db.get<Prod>(`SELECT * FROM ${P} WHERE id = ? AND status = 'approved'`, pid);
			if (!p) return refuse('Choose an approved production.', 'production');
			if (p.ends_on && p.ends_on < toDay(ctx.now, ctx.zone)) return refuse('That production has ended. Choose a current one.', 'production');
			await ctx.db.run(`DELETE FROM ${L} WHERE booking_id = ?`, bookingId);
			await ctx.db.run(`INSERT INTO ${L} (booking_id, production_id, linked_by, linked_at) VALUES (?, ?, ?, ?)`, bookingId, pid, ctx.staffId, ctx.now.toISOString());
			await ctx.core.audit('production_linked', 'booking', bookingId, { production: pid });
			return { redirect: `/bookings/${bookingId}` };
		},
		async unlink(ctx) {
			const bookingId = intOf(ctx.form, 'booking') ?? 0;
			const r = await ctx.db.run(`DELETE FROM ${L} WHERE booking_id = ?`, bookingId);
			if (r.changes) await ctx.core.audit('production_unlinked', 'booking', bookingId, {});
			return r.changes ? { ok: true, message: 'Unlinked.' } : { ok: false, message: 'Nothing was linked.' };
		}
	}
};
