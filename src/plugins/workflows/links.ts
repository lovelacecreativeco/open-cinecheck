// Where workflows show up outside their own pages: under a list on Home, and in Find.
import { findSettings } from '../../lib/find-setting.ts';
import type { AttentionList, BlockLink, FoundHere, StaffContext } from '../../lib/plugin-api.ts';
import { when } from '../kit.ts';
import { F, parse, V } from './store.ts';
import { every } from './flow.ts';
import { closedEvents, startsClosed } from './reach.ts';
import { TEMPLATES } from './templates.ts';

/** The ready-made one that deals with everybody on a list. */
const FOR: Partial<Record<AttentionList['list'], { template: string; label: string; now: string; is: [string, string] }>> = {
	overdue: { template: 'late', label: 'Write to everybody who is late', now: 'Write to them now', is: ['overdue', 'yes'] }
};

/** What a workflow can do about a list on Home: the one that does it already with its next time, or the ready-made one, tried. */
export async function forList(ctx: StaffContext, e: AttentionList): Promise<BlockLink[]> {
	const w = FOR[e.list];
	if (!w) return [];
	const on = (await ctx.db.all<{ id: number; name: string; next_at: string | null; flow: string }>(
		`SELECT f.id, f.name, f.next_at, v.flow FROM ${F} f JOIN ${V} v ON v.id = f.version_id WHERE f.status = 'active' AND f.starts = 'schedule' ORDER BY f.id LIMIT 200`
	)).find((f) => every(parse(f.flow).steps).some((s) => s.kind === 'op:listBookings' && s.set[w.is[0]] === w.is[1]));
	const may = ctx.can('workflows.admin');
	// It writes at its hour; whoever may can have it go now too, and sees first what that sends.
	if (on) return [{
		note: `“${on.name.slice(0, 40)}” is on${on.next_at ? `: next ${when(on.next_at, ctx.zone)}` : ''}`,
		...(may ? { label: w.now, href: `/p/workflows/edit?id=${on.id}&panel=try&go=1#tried` } : { label: 'See it', href: `/p/workflows/edit?id=${on.id}` })
	}];
	return may ? [{ label: w.label, href: `/p/workflows/templates?see=${w.template}&try=1` }] : [];
}

/** The workflows there are, then the ready-made ones, that fit what somebody typed. */
export async function findHere(ctx: StaffContext, e: { words: string }): Promise<FoundHere> {
	const own = await ctx.db.all<{ id: number; name: string; about: string; status: string }>(`SELECT id, name, about, status FROM ${F} WHERE status <> 'archived' ORDER BY id DESC LIMIT 500`);
	const taken = new Set(own.map((f) => f.name)), say: Record<string, string> = { active: 'On', draft: 'A draft', paused: 'Off' };
	const closed = await closedEvents(ctx.core, ctx.can);
	const rows = [
		...own.map((f) => ({ label: f.name, where: 'workflow automation', words: f.about, note: say[f.status] ?? '', href: `/p/workflows/edit?id=${f.id}` })),
		...TEMPLATES.filter((t) => !taken.has(t.title) && !startsClosed(t.flow, closed)).map((t) =>
			({ label: t.title, where: 'workflow automation', words: t.does, note: 'Ready to use', href: `/p/workflows/templates?see=${t.id}` }))
	];
	return { label: 'Workflows', rows: findSettings(rows, e.words).map((r) => ({ label: r.label, note: r.note, href: r.href, icon: 'bolt' as const })) };
}
