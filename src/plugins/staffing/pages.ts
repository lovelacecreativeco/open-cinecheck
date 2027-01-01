// When each person can work, and the week’s schedule that an administrator makes.
import type { Block, FieldBlock, PageContext, RowAction, PluginPage } from '../../lib/plugin-api.ts';
import { intOf, refuse, str } from '../kit.ts';
import {
	CELLS, DAY_END, DAY_NAMES, DAY_SHORT, GAP_WORDS, STEP, cellKey, cellsToRanges, clock, hoursWords, len, printOf, suggest, type Person,
	type Shift
} from './schedule.ts';
import { awayBlocks } from './leave.ts';
import {
	NEEDS, SH, LOOKBACK_DAYS, type Ctx, type Place, type ShiftRow, days, openHours, defaultMax, places, placeName, people, shiftRows,
	asShift, needRows, liveNeeds, saveAvailability, setMax, putShift, moveShift, acceptAll, tellShifts, publish, busyFor, busyWeights,
	setNeedsFromBusy, fromBusyTick, coverage
} from './week.ts';

const timeOptions = (withEnd: boolean) => [...CELLS, ...(withEnd ? [DAY_END] : [])].map((m) => ({ value: m, label: clock(m) }));
/** Hours typed as a number (7.5), as whole half hours in minutes; null for blank, NaN for nonsense. */
export function hoursField(f: FormData, k: string): number | null {
	const v = String(f.get(k) ?? '').trim();
	if (!v) return null;
	if (!/^\d{1,2}(\.\d{1,2})?$/.test(v)) return NaN;
	return Math.round((Number(v) * 60) / STEP) * STEP;
}

/** When the needs were last set from busy times (null: never, or every such need was removed since). */
export async function needsSetFromBusyAt(ctx: Pick<Ctx, 'db'>): Promise<string | null> {
	return (await ctx.db.get<{ at: string | null }>(`SELECT max(created_at) AS at FROM ${NEEDS} WHERE from_busy = 1`))?.at ?? null;
}
/** "Wednesday, December 9 at 2:05 pm" in the program's time zone. */
const dayWords = (iso: string, zone: string) => new Date(iso).toLocaleString('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export const weekWords = (minutes: number) => (minutes ? hoursWords(minutes) : '0 h');
function availWords(p: Person, d: number[]): string {
	const parts: string[] = [];
	for (const wd of d) {
		const r = cellsToRanges(CELLS.filter((m) => p.avail.has(cellKey(wd, m))));
		if (r.length) parts.push(`${DAY_SHORT[wd]} ${r.map((x) => `${clock(x.start)}–${clock(x.end)}`).join(', ')}`);
	}
	return parts.join('; ') || 'Not said yet';
}

export const placeOptions = (ps: Place[]) => ps.map((p) => ({ value: p.key, label: p.name }));
const dayOptions = (d: number[]) => d.map((wd) => ({ value: wd, label: DAY_NAMES[wd] }));
const readShift = (ctx: PageContext & { form: FormData }): Shift =>
	({ personId: intOf(ctx.form, 'who') ?? 0, place: str(ctx.form, 'place', 20), weekday: intOf(ctx.form, 'day') ?? 0, start: intOf(ctx.form, 'start') ?? -1, end: intOf(ctx.form, 'end') ?? -1 });

export const availabilityPage: PluginPage = {
	async load(ctx) {
		const asked = intOf(ctx.url.searchParams, 'who');
		const who = ctx.staffRole === 'admin' && asked ? asked : ctx.staffId;
		const all = await people(ctx);
		const me = all.find((p) => p.id === who);
		if (!me) return { title: 'Your availability', blocks: [{ type: 'notice', tone: 'error', title: 'That person isn’t on staff.' }] };
		const d = days(ctx);
		const fields: FieldBlock[] = [
			{ name: 'who', label: '', type: 'hidden', value: who },
			{
				name: 'wish', label: 'Hours you’d like a week', type: 'number', min: 0, max: 80, value: me.wish ? String(me.wish / 60) : '',
				hint: 'Shifts are suggested to whoever is furthest under the hours they’d like.'
			}
		];
		for (const wd of d) for (const m of CELLS) fields.push({
			name: `a_${wd}_${m}`, label: `${DAY_SHORT[wd]} ${clock(m)}`, type: 'checkbox', value: me.avail.has(cellKey(wd, m)),
			group: DAY_NAMES[wd]
		});
		const own = who === ctx.staffId;
		return {
			title: own ? 'Your availability' : `${me.name}’s availability`,
			intro: 'Tick each half hour you can work, every week. Each box is the half hour starting then.',
			blocks: [
				{ type: 'facts', items: [{ label: 'You’ve said', value: availWords(me, d) }, { label: 'Most a week', value: hoursWords(me.max) }] },
				{ type: 'form', id: 'avail', action: 'save', submit: 'Save my availability', submitTop: true, layout: 'groups', fields },
				...(ctx.staffRole === 'admin' ? [{ type: 'links' as const, style: 'plain' as const, items: [{ label: 'Staffing schedule', href: '/p/staffing/schedule' }] }] : [])
			]
		};
	},
	actions: {
		async save(ctx) {
			const who = intOf(ctx.form, 'who') ?? ctx.staffId;
			if (who !== ctx.staffId && ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator changes someone else’s availability.' };
			const wish = hoursField(ctx.form, 'wish');
			const cells: Array<{ weekday: number; minute: number }> = [];
			const values: Record<string, string> = { wish: str(ctx.form, 'wish', 6) };
			for (const wd of days(ctx))
				for (const m of CELLS)
					if (ctx.form.get(`a_${wd}_${m}`) === 'yes') {
						cells.push({ weekday: wd, minute: m });
						values[`a_${wd}_${m}`] = 'yes';
					}
			if (Number.isNaN(wish) || (wish !== null && wish > 80 * 60)) return refuse('Hours you’d like: a number from 0 to 80, or leave it blank.', 'wish', values);
			return await saveAvailability(ctx, who, cells, wish);
		}
	}
};

export const schedulePage: PluginPage = {
	admin: true,
	async load(ctx) {
		const ps = await places(ctx);
		const d = days(ctx);
		const all = await people(ctx);
		const rows = await shiftRows(ctx);
		const needs = await needRows(ctx);
		const live = await liveNeeds(ctx);
		const shifts = rows.map(asShift);
		const cov = coverage(live, shifts);
		const unpublished = rows.filter((r) => !r.published).length;
		const busy = await busyFor(ctx);
		const fromBusyAt = await needsSetFromBusyAt(ctx);
		const open = openHours(ctx);
		const blocks: Block[] = [
			{
				type: 'stats',
				items: [
					{ label: 'Needed a week', value: weekWords(cov.need), hint: 'Person-hours' },
					{ label: 'Covered', value: weekWords(cov.covered), hint: cov.need ? `${Math.round((cov.covered / cov.need) * 100)}%` : undefined },
					{ label: 'Shifts', value: rows.length }
				]
			},
			...(unpublished
				? [{
					type: 'form' as const, id: 'publish',
					title: `${unpublished} ${unpublished === 1 ? 'shift isn’t' : 'shifts aren’t'} published yet`, action: 'publish',
					submit: 'Publish the week', fields: []
				}]
				: []),
			{
				type: 'links',
				items: [
					{ label: 'Suggest shifts', href: '/p/staffing/schedule?suggest=1#suggested' },
					{ label: 'How busy it gets', href: '/p/staffing/busy' },
					{ label: 'Download the week (CSV)', href: '/p/staffing/files/shifts' }
				]
			}
		];
		blocks.push(...await awayBlocks(ctx, (key) => placeName(ps, key)));
		if (ctx.url.searchParams.get('suggest') === '1') {
			const s = suggest(all, live, shifts, await busyWeights(ctx, busy));
			const name = (id: number) => all.find((p) => p.id === id)?.name ?? '—';
			blocks.push({
				type: 'section', id: 'suggested', title: 'Suggested shifts', note: 'Nothing is on the schedule until you accept it',
				blocks: [
					...(live.length ? [] : [{ type: 'notice' as const, tone: 'info' as const, title: 'No needs yet', text: 'Add what each place needs below, or set them from busy times.' }]),
					{
						type: 'table', first: 10, caption: 'Suggested shifts', columns: ['Day', 'From', 'Until', 'Where', 'Who', 'Hours'],
						empty: 'Nothing to suggest: every need is covered, or nobody can take what’s left.',
						rows: s.shifts.map((x) =>
							({
								cells: [DAY_NAMES[x.weekday], clock(x.start), clock(x.end), placeName(ps, x.place), name(x.personId), hoursWords(len(x))],
								actions: [{
									label: 'Accept', name: `Accept: ${name(x.personId)}, ${DAY_SHORT[x.weekday]} ${clock(x.start)}`, action: 'accept',
									values: { who: x.personId, place: x.place, day: x.weekday, start: x.start, end: x.end }
								} as RowAction]
							}))
					},
					...(s.shifts.length
						? [{
							type: 'form' as const, id: 'accept-all', action: 'acceptAll', submit: `Accept all ${s.shifts.length}`,
							fields: [{ name: 'seen', label: '', type: 'hidden' as const, value: printOf(s.shifts) }]
						}]
						: []),
					{
						type: 'table', first: 10, caption: 'Not covered', columns: ['Day', 'From', 'Until', 'Where', 'Short by', 'Why'],
						empty: 'Every need is covered.',
						rows: s.gaps.map((g) =>
							({ cells: [
								DAY_NAMES[g.weekday], clock(g.start), clock(g.end), placeName(ps, g.place),
								`${g.short} ${g.short === 1 ? 'person' : 'people'}`, { text: GAP_WORDS[g.reason], tone: 'warn' as const }
							] }))
					}
				]
			});
		}
		blocks.push(
			{
				type: 'section', id: 'week', title: 'The week',
				blocks: [
					{
						type: 'table', first: 10, caption: 'Shifts', columns: ['Day', 'From', 'Until', 'Where', 'Who', 'Published'],
						empty: 'No shifts yet.',
						rows: rows.map((r) =>
							({
								cells: [
									DAY_NAMES[r.weekday], clock(r.start_min), clock(r.end_min), placeName(ps, r.place), r.name,
									r.published ? { text: 'Published', tone: 'ok' as const } : { text: 'Not yet', tone: 'info' as const }
								],
								actions: [{
									label: 'Remove', name: `Remove: ${r.name}, ${DAY_SHORT[r.weekday]} ${clock(r.start_min)}`, action: 'removeShift',
									values: { id: r.id },
									confirm: `Remove ${r.name}’s shift on ${DAY_NAMES[r.weekday]}, ${clock(r.start_min)} to ${clock(r.end_min)}?`,
									tone: 'danger' as const
								}]
							}))
					},
					...(rows.length && all.length > 1
						? [{
							type: 'fold' as const, id: 'move-shift', title: 'Give a shift to somebody else', note: 'Checked against the hours they have',
							blocks: [{
								type: 'form' as const, id: 'move-shift-form', action: 'moveShift', submit: 'Give it to them',
								fields: [
									{
										name: 'id', label: 'Which shift', type: 'select' as const, required: true,
										options: rows.map((r) => ({ value: r.id, label: `${DAY_NAMES[r.weekday]} ${clock(r.start_min)} to ${clock(r.end_min)}, ${placeName(ps, r.place)}: ${r.name}` }))
									},
									{ name: 'who', label: 'Who takes it', type: 'select' as const, required: true, options: all.map((p) => ({ value: p.id, label: p.name })) }
								]
							}]
						}]
						: []),
					{
						type: 'fold', id: 'add-shift', title: 'Add a shift by hand', note: 'Checked like a suggestion',
						blocks: [{
							type: 'form', id: 'add-shift-form', action: 'addShift', submit: 'Add the shift',
							fields: [
								{ name: 'who', label: 'Who', type: 'select', required: true, options: all.map((p) => ({ value: p.id, label: p.name })) },
								{ name: 'place', label: 'Where', type: 'select', required: true, options: placeOptions(ps) },
								{ name: 'day', label: 'Day', type: 'select', required: true, options: dayOptions(d) },
								{ name: 'start', label: 'From', type: 'select', required: true, options: timeOptions(false) },
								{ name: 'end', label: 'Until', type: 'select', required: true, options: timeOptions(true) }
							]
						}]
					}
				]
			},
			{
				type: 'section', id: 'needs', title: 'What each place needs',
				blocks: [
					{
						type: 'notice', tone: 'info',
						title: fromBusyAt ? `Set from busy times on ${dayWords(fromBusyAt, ctx.zone)}` : 'Not set from busy times yet',
						text: `${fromBusyAt ? 'Needs added or removed by hand since then are kept below. ' : ''}Suggestions start with the busiest half hours, from pick-ups, returns and lab visits over the last ${LOOKBACK_DAYS} days. They are a starting point, not the best possible week: when hours are short a quieter block can be covered while a busier one is not, so look them over before you accept.`
					},
					{ type: 'form', id: 'from-busy', action: 'fromBusy', submit: 'Set needs from busy times', tone: 'quiet', fields: [fromBusyTick(ctx, open)] },
					{
						type: 'table', first: 10, caption: 'Needs', columns: ['Where', 'Day', 'From', 'Until', 'People'],
						empty: 'No needs yet. Add them, or set them from busy times.',
						rows: needs.map((n) =>
							({
								cells: [placeName(ps, n.place), DAY_NAMES[n.weekday], clock(n.start_min), clock(n.end_min), n.people],
								actions: [{
									label: 'Remove', name: `Remove: ${placeName(ps, n.place)}, ${DAY_SHORT[n.weekday]} ${clock(n.start_min)}`,
									action: 'removeNeed', values: { id: n.id }, tone: 'danger' as const
								}]
							}))
					},
					{
						type: 'fold', id: 'add-need', title: 'Add a need',
						blocks: [{
							type: 'form', id: 'add-need-form', action: 'addNeed', submit: 'Add the need',
							fields: [
								{ name: 'place', label: 'Where', type: 'select', required: true, options: placeOptions(ps) },
								{ name: 'day', label: 'Day', type: 'select', required: true, options: dayOptions(d) },
								{ name: 'start', label: 'From', type: 'select', required: true, options: timeOptions(false) },
								{ name: 'end', label: 'Until', type: 'select', required: true, options: timeOptions(true) },
								{ name: 'people', label: 'People', type: 'number', required: true, min: 1, max: 20, value: 1 }
							]
						}]
					}
				]
			},
			{
				type: 'section', id: 'people', title: 'People',
				blocks: [
					{
						type: 'table', first: 10, caption: 'People', people: [0], columns: ['Name', 'Available', 'Would like', 'Most a week', 'Scheduled'],
						empty: 'Nobody on staff.',
						rows: all.map((p) =>
							({ cells: [
								{ text: p.name, href: `/p/staffing/availability?who=${p.id}` }, availWords(p, d), p.wish ? hoursWords(p.wish) : '—',
								hoursWords(p.max), weekWords(shifts.filter((s) => s.personId === p.id).reduce((n, s) => n + len(s), 0))
							] }))
					},
					{
						type: 'form', id: 'max', title: 'Most hours a week for someone', action: 'setMax', submit: 'Save', tone: 'quiet',
						fields: [
							{ name: 'who', label: 'Who', type: 'select', required: true, options: all.map((p) => ({ value: p.id, label: p.name })) },
							{ name: 'hours', label: 'Hours a week', type: 'number', min: 0, max: 80, hint: `Leave blank for the default (${hoursWords(defaultMax(ctx))}).` }
						]
					}
				]
			}
		);
		return {
			title: 'Staffing schedule',
			intro: 'A repeating week. Suggestions fill the needs from people’s availability; nothing changes until you accept, and staff see their shifts once you publish.',
			blocks
		};
	},
	actions: {
		async accept(ctx) {
			return await putShift(ctx, readShift(ctx), true);
		},
		acceptAll: async (ctx) => await acceptAll(ctx, str(ctx.form, 'seen', 40)),
		async addShift(ctx) {
			const s = readShift(ctx);
			const r = await putShift(ctx, s, false);
			return r.ok ? r : { ...r, values: { who: String(s.personId), place: s.place, day: String(s.weekday), start: String(s.start), end: String(s.end) } };
		},
		async moveShift(ctx) {
			const r = await moveShift(ctx, intOf(ctx.form, 'id') ?? 0, intOf(ctx.form, 'who') ?? 0);
			return r.ok ? r : refuse(r.message, 'who', { id: str(ctx.form, 'id', 10), who: str(ctx.form, 'who', 10) });
		},
		async removeShift(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			return await ctx.core.transaction(async () => {
				const s = await ctx.db.get<ShiftRow>(`SELECT * FROM ${SH} WHERE id = ?`, id);
				if (!s) return { ok: false, message: 'That shift isn’t here.' };
				await ctx.db.run(`DELETE FROM ${SH} WHERE id = ?`, id);
				await ctx.core.audit('staffing_shift_removed', 'staffing_shift', id);
				// A shift nobody was shown yet goes quietly.
				if (Number(s.published)) await tellShifts(ctx, Number(s.staff_id), 'shift_gone', s);
				return { ok: true, message: 'Removed.' };
			});
		},
		async addNeed(ctx) {
			const ps = await places(ctx);
			const n = {
				place: str(ctx.form, 'place', 20), weekday: intOf(ctx.form, 'day') ?? 0, start: intOf(ctx.form, 'start') ?? -1,
				end: intOf(ctx.form, 'end') ?? -1, people: intOf(ctx.form, 'people') ?? 0
			};
			const values = { place: n.place, day: String(n.weekday), start: String(n.start), end: String(n.end), people: str(ctx.form, 'people', 3) };
			if (!ps.some((p) => p.key === n.place)) return refuse('Choose a place.', 'place', values);
			if (!days(ctx).includes(n.weekday)) return refuse('Choose a day.', 'day', values);
			if (!CELLS.includes(n.start)) return refuse('Choose when it starts.', 'start', values);
			if (!(n.end > n.start && n.end <= DAY_END && n.end % STEP === 0)) return refuse('Until has to be after From.', 'end', values);
			if (!(n.people >= 1 && n.people <= 20)) return refuse('People: 1 to 20.', 'people', values);
			const id = (await ctx.db.run(
				`INSERT INTO ${NEEDS} (place, weekday, start_min, end_min, people, created_at) VALUES (?, ?, ?, ?, ?, ?)`, n.place, n.weekday,
				n.start, n.end, n.people, ctx.now.toISOString()
			)).lastInsertRowid;
			await ctx.core.audit('staffing_need_added', 'staffing_need', id, { people: n.people });
			return { ok: true, message: `Added: ${placeName(ps, n.place)}, ${DAY_NAMES[n.weekday]} ${clock(n.start)} to ${clock(n.end)}.` };
		},
		async removeNeed(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`DELETE FROM ${NEEDS} WHERE id = ?`, id);
			return r.changes ? { ok: true, message: 'Removed.' } : { ok: false, message: 'That need isn’t here.' };
		},
		async setMax(ctx) {
			const who = intOf(ctx.form, 'who') ?? 0;
			const m = hoursField(ctx.form, 'hours');
			if (Number.isNaN(m)) return refuse('Hours a week: a number from 0 to 80, or blank.', 'hours', { who: String(who), hours: str(ctx.form, 'hours', 6) });
			const r = await setMax(ctx, who, m);
			return r.ok ? r : refuse(r.message, 'hours', { who: String(who), hours: str(ctx.form, 'hours', 6) });
		},
		publish: async (ctx) => await publish(ctx),
		async fromBusy(ctx) {
			if (ctx.form.get('sure') !== 'yes') return refuse('Tick that every need you have now is replaced.', 'sure');
			return await setNeedsFromBusy(ctx);
		}
	}
};
