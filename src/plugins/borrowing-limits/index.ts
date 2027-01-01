// Borrowing limits: the example plugin for the booking hooks (src/lib/plugin-api.md, "Writing a plugin"). It is short on
// purpose: each hook does one thing a program asks for.
// - beforeBooking: a person can hold at most N live bookings at once (reserved or out).
// - availabilityRules with borrowerId: at most M of one model per person over the same days, across their bookings.
// - afterBooking + events: when someone reaches their limit, an audit entry that Webhooks can pass on.
import { numberOr as num } from '../kit.ts';
import type { HookContext, Plugin } from '../../lib/plugin-api.ts';

export const ID = 'borrowing-limits';
const LIVE = `('reserved', 'out')`;

const liveCount = async (ctx: HookContext, borrowerId: number) =>
	(await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM bookings WHERE borrower_id = ? AND status IN ${LIVE}`, borrowerId))?.n ?? 0;

export const borrowingLimits: Plugin = {
	id: ID,
	name: 'Borrowing limits',
	description: 'Cap how many bookings one person holds at once, and how many of one thing they can have over the same days.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'rental'],
	icon: 'hands',
	adds: ['A person can hold at most a set number of bookings at once', 'At most a set number of one model per person over the same days', 'A webhook event when someone reaches their limit'],
	settings: [
		{ key: 'max_bookings', label: 'Most bookings one person holds at once', type: 'number', default: 3, min: 1, max: 50, hint: 'Reserved and out bookings count. Staff see the refusal in words.' },
		{ key: 'max_each', label: 'Most of one model per person over the same days', type: 'number', default: 0, min: 0, max: 99, hint: '0 means no limit. Counts every booking of theirs that overlaps.' }
	],
	migrations: [],
	events: [{ type: 'reached', label: 'Someone reaches their booking limit (Borrowing limits plugin)', actions: ['borrowing_limit_reached'], about: 'booking' }],
	hooks: {
		async bookingSteps(ctx, e) {
			const max = num(ctx.settings.max_bookings, 3), n = await liveCount(ctx, e.borrowerId);
			return [{
				done: n < max,
				label: n < max ? `You have ${n} of the ${max} bookings you can have at once` : `You have ${n} ${n === 1 ? 'booking' : 'bookings'}, the most you can have at once`,
				...(n < max ? {} : { text: 'Bring one back, or ask us to cancel one, and you can book again.' })
			}];
		},
		async beforeBooking(ctx, e) {
			const max = num(ctx.settings.max_bookings, 3);
			const n = await liveCount(ctx, e.borrowerId);
			if (n >= max) return {
				ok: false,
				reason: `They already hold ${n} booking${n === 1 ? '' : 's'}, the most one person can at once (${max}). Close one first, or raise the limit under Plugins → Borrowing limits.`
			};
			// Several lines of one model (two options, or an option and any: opencinecheck.com/docs/catalog/counted-stock) count together against the
			// per-model limit; each line alone is checked by availabilityRules.
			const each = num(ctx.settings.max_each, 0);
			if (each) {
				const byModel = new Map<number, number>();
				for (const l of e.lines) if (l.modelId !== null) byModel.set(l.modelId, (byModel.get(l.modelId) ?? 0) + l.qty);
				for (const [modelId, want] of byModel) {
					if (e.lines.filter((l) => l.modelId === modelId).length < 2) continue;
					const held = Number((await ctx.db.get<{ n: number }>(
						`SELECT coalesce(sum(l.qty), 0) AS n FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
						 WHERE b.borrower_id = ? AND b.status IN ${LIVE} AND l.model_id = ? AND b.pickup_at < ? AND b.return_at > ?`,
						e.borrowerId, modelId, e.returnAt.toISOString(), e.pickupAt.toISOString()
					))?.n ?? 0);
					if (held + want > each) return {
						ok: false,
						reason: `That is ${held + want} of one model over these days, more than one person can have (${each}), whichever option. Ask for fewer, or raise the limit under Plugins → Borrowing limits.`
					};
				}
			}
			return { ok: true };
		},
		async availabilityRules(ctx, e) {
			const max = num(ctx.settings.max_each, 0);
			if (!max || e.borrowerId === null || e.modelId === null) return null;
			// What they already have of this model on their other bookings over these days, and on this booking's lines
			// for its other options (opencinecheck.com/docs/catalog/counted-stock: the limit is per model, whichever option).
			const held = (await ctx.db.get<{ n: number }>(
				`SELECT coalesce(sum(l.qty), 0) AS n FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
				 WHERE b.borrower_id = ? AND b.status IN ${LIVE} AND l.model_id = ? AND NOT (b.id = ? AND coalesce(l.option_id, 0) = ?) AND b.pickup_at < ? AND b.return_at > ?`,
				e.borrowerId, e.modelId, e.bookingId ?? 0, e.optionId ?? 0, e.returnAt.toISOString(), e.pickupAt.toISOString()
			))?.n ?? 0;
			return Math.max(0, max - held);
		},
		async afterBooking(ctx, e) {
			const max = num(ctx.settings.max_bookings, 3);
			if ((await liveCount(ctx, e.borrowerId)) === max) await ctx.core.audit('borrowing_limit_reached', 'booking', e.bookingId, { limit: max });
		}
	}
};
