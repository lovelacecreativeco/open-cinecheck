<script lang="ts">
	// Every vehicle: where it is now, what needs doing, and its next two weeks as a strip.
	import { at } from '$lib/addresses';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	type Bar = { from: number; to: number; label: string; kind: 'out' | 'booked' | 'away'; href: string | null };
	type Row = {
		id: number; name: string; plate: string; about: string; where: { text: string; href?: string; tone: 'ok' | 'info' | 'warn' };
		warn: Array<{ text: string; tone: 'danger' | 'warn' }>; bars: Bar[]; book: string
	};
	let { data }: { data: Record<string, unknown> } = $props();
	const d = $derived(data as { rows: Row[]; loose: Array<{ href: string; text: string; trip: string }>; days: Array<{ word: string; n: number; full: string }>; admin: boolean; saved: string });
	const W = 1400, day = $derived(W / d.days.length);
	const wide = (b: Bar) => Math.max(10, (b.to - b.from) * W - 4);
	const next = (r: Row) => r.bars.find((b) => b.kind === 'booked');
	const told = (r: Row) => (r.bars.length ? `The next two weeks of ${r.name}: ${r.bars.map((b) => b.label).join('; ')}` : `${r.name} is free for the next two weeks`);
</script>

<PageHeader title="Vehicles" subtitle="Each with the gear that lives in it, under one label.">
	{#snippet actions()}<a class="btn quiet" href={at('/p/vehicles/trips')}>Trips</a>{#if d.admin}<a class="btn" href={at('/p/vehicles/add')}>Add a vehicle</a>{/if}{/snippet}
</PageHeader>
{#if d.saved}<Notice tone="ok">{d.saved}</Notice>{/if}
{#if d.rows.length}
	{#if d.loose.length}<Notice tone="info" title="Not decided yet which one goes"><ul class="loose">{#each d.loose as l (l.href)}<li>{l.text}. <a href={at(l.trip)}>Choose which</a></li>{/each}</ul></Notice>{/if}
	<div class="card wide">
		<div class="head" aria-hidden="true"><span></span><ol>{#each d.days as x, i (i)}<li class:first={!i}><span>{i ? x.word : 'Today'}</span><b>{x.n}</b></li>{/each}</ol></div>
		<ul class="list">{#each d.rows as r (r.id)}<li class="car">
			<div class="who">
				<a class="name" href={at(`/p/vehicles/vehicle?id=${r.id}`)}>{r.name}</a>
				{#if r.plate || r.about}<span class="muted">{[r.plate, r.about].filter(Boolean).join(', ')}</span>{/if}
				<span class="now">{#if r.where.tone === 'ok'}<StatusBadge tone="ok">{r.where.text}</StatusBadge>{:else if r.where.href}<a href={at(r.where.href)} class:late={r.where.tone === 'warn'}>{r.where.text}</a>{:else}<span class:late={r.where.tone === 'warn'}>{r.where.text}</span>{/if}</span>
				{#each r.warn as w (w.text)}<span class="warn {w.tone}">{w.text}</span>{/each}
			</div>
			<div class="when">
				<span class="ends" aria-hidden="true"><span>Today</span><span>{d.days.at(-1)?.word} {d.days.at(-1)?.n}</span></span>
				<svg viewBox="0 0 {W} 30" preserveAspectRatio="none" role="img" aria-label={told(r)}>
					{#each d.days as _, i (i)}{#if i}<line x1={i * day} x2={i * day} y1="0" y2="30" />{/if}{/each}
					{#each r.bars as b, i (i)}<rect class={b.kind} x={b.from * W + 2} y="5" width={wide(b)} height="20" rx="3"><title>{b.label}</title></rect>{/each}
				</svg>
				<span class="next">{#if next(r)}Next: <a href={at(next(r)!.href!)}>{next(r)!.label}</a>{:else}<span class="muted">Nothing {r.bars.length ? 'else ' : ''}booked for it in the next two weeks</span>{/if}<a class="book btn quiet small" href={at(r.book)}>Book it<span class="visually-hidden">: {r.name}</span></a></span>
			</div>
		</li>{/each}</ul>
	<ul class="key" aria-label="What the colors mean"><li><i class="out"></i>Out</li><li><i class="booked"></i>Booked</li><li><i class="away"></i>Off the road</li></ul>
	</div>
{:else}<EmptyState title="No vehicles yet">Add the van, and put what always rides in it into its kit. One scan then takes it all out, and what doesn’t come back with it is on the list.{#snippet action()}{#if d.admin}<a class="btn" href={at('/p/vehicles/add')}>Add a vehicle</a>{/if}{/snippet}</EmptyState>{/if}

<style>
	.loose, .list, .key, .head ol { list-style: none; margin: 0; padding: 0; }
	.head { display: none; }
	.car { display: grid; gap: var(--space-2) var(--space-5); padding: var(--space-4) 0; border-top: 1px solid var(--line); }
	@media (max-width: 63.99rem) { .car:first-child { padding-top: 0; border-top: 0; } }
	.who { display: grid; gap: 2px; align-content: start; font-size: var(--text-sm); overflow-wrap: anywhere; min-width: 0; }
	.who .name { justify-self: start; margin: 0; padding: 0; font-size: var(--text-page); font-weight: var(--weight-semibold); }
	@media (pointer: coarse), (max-width: 40rem) { .who .name { display: flex; align-items: center; min-height: var(--target); } }
	.late, .warn.warn { color: var(--warn); }
	.warn.danger { color: var(--err); }
	.when { min-width: 0; }
	/* On a phone the strip says where it begins and ends; from a desk's width the days stand above the list. */
	.ends { display: flex; justify-content: space-between; font-size: var(--text-xs); color: var(--muted); }
	svg { display: block; width: 100%; height: 1.875rem; border: 1px solid var(--line); border-radius: var(--radius-xs); }
	line { stroke: var(--line); stroke-width: 1; vector-effect: non-scaling-stroke; }
	.out { fill: var(--accent); background: var(--accent); }
	.booked { fill: var(--st-blue-fill); background: var(--st-blue-fill); stroke: var(--accent); stroke-width: 1; vector-effect: non-scaling-stroke; }
	.away { fill: var(--line-strong); background: var(--line-strong); }
	.next { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: center; font-size: var(--text-sm); min-height: 1.75rem; }
	.next .book { margin-left: auto; }
	.key { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-top: var(--space-3); font-size: var(--text-sm); color: var(--muted); }
	.key li { display: flex; gap: var(--space-2); align-items: center; }
	.key i { width: 1rem; height: .625rem; border-radius: 2px; }
	.key i.booked { border: 1px solid var(--accent); }
	@media (min-width: 64rem) {
		.head, .car { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); }
		.head { gap: 0 var(--space-5); }
		.ends { display: none; }
		.head ol { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); font-size: var(--text-xs); color: var(--muted); }
		.head li { display: grid; gap: 1px; padding: 0 0 var(--space-1) 2px; }
		.head b { font-weight: var(--weight-semibold); color: var(--text); font-variant-numeric: tabular-nums; }
	}
</style>
