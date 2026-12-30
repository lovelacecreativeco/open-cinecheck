<script lang="ts">
	// The counter screen: three panels in large type, updated every minute. With JavaScript the data is fetched again
	// in place (no reload: nothing flashes, focus stays, and it stops when staff leave the page). Without it, a meta
	// refresh inside <noscript> reloads the page; with scripting on, browsers read that as text, so it never fires on
	// the next page of a session that has moved on.
	import { invalidateAll } from '$app/navigation';
	import type { Screen } from './index';
	let { data }: { data: Record<string, unknown> } = $props();
	const s = $derived(data as unknown as Screen);
	// Locked on a wall screen the names step down in size as a panel fills: three at full size, five a size smaller,
	// up to eight with the time beside the name. Unlocked, and on a phone, the sizes stay.
	// A name too long for one line at full size takes the height of two.
	const fill = (names: string[]) => { const n = names.reduce((t, x) => t + (x.length > 14 ? 1.5 : 1), 0); return n <= 3.5 ? '' : n <= 5 ? 'mid' : 'full'; };
	$effect(() => {
		const t = setInterval(() => void invalidateAll(), s.refresh * 1000);
		return () => clearInterval(t);
	});
</script>

<svelte:head><noscript><meta http-equiv="refresh" content={String(s.refresh)} /></noscript></svelte:head>

<div class="screen wide-kiosk" class:locked={s.locked}>
	<header class="top">
		<h1>Today at the counter</h1>
		<p class="updated">Updated {s.updated}{#if !s.locked}{' • '}<a href="/admin/p/counter-screen/screen">Reload now</a>{/if}</p>
	</header>
	<div class="panels">
		{#each s.panels as p (p.key)}
			<section class="panel-big {p.key}" class:late={p.key === 'overdue' && p.count > 0} aria-labelledby="cs-{p.key}">
				<div class="panel-head">
					<h2 id="cs-{p.key}">{p.title}</h2>
					<p class="count"><span class="num">{p.count}</span><span class="visually-hidden">{' '}{p.title.toLowerCase()}</span></p>
				</div>
				{#if p.entries.length}
					<ol class="names {fill(p.entries.map((e) => e.name))}">
						{#each p.entries as e (e.id)}
							<li><span class="who">{e.name}</span> <span class="what">{s.booking} #{e.id}{' • '}{p.key === 'pickups' ? '' : 'due '}{e.time}</span></li>
						{/each}
					</ol>
					{#if p.more}<p class="more">and {p.more} more</p>{/if}
				{:else if !p.count}<p class="none">{p.empty}</p>{/if}
			</section>
		{/each}
	</div>
</div>

<style>
	.screen { max-width: none; }
	.top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2) var(--space-5); margin-bottom: var(--space-5); }
	.top h1 { margin: 0; font-size: clamp(var(--text-2xl), 4vw, 3.25rem); line-height: var(--leading-tight); }
	.updated { margin: 0; color: var(--muted); font-size: clamp(var(--text-md), 1.6vw, var(--text-xl)); font-variant-numeric: tabular-nums; }
	.updated a { display: inline-flex; align-items: center; min-height: var(--target); }
	.panels { display: grid; gap: var(--space-5); grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); align-items: start; }
	.panel-big { background: var(--panel); border: 2px solid var(--line-strong); border-radius: var(--radius-card); box-shadow: var(--card-shadow); padding: var(--card-pad); min-width: 0; }
	.panel-big.pickups { border-color: var(--st-blue); }
	.panel-big.due { border-color: var(--st-teal); }
	.panel-big.late { border-color: var(--err); background: var(--err-bg); }
	.panel-big h2 { margin: 0; font-size: clamp(var(--text-xl), 2.4vw, 2.25rem); line-height: var(--leading-tight); }
	/* The heading and its count share a row: the count is the thing read first, and the names get the height. */
	.panel-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-4); margin-bottom: var(--space-3); }
	.count { margin: 0; }
	.num { display: block; font-size: clamp(3.5rem, 9vw, 7.5rem); font-weight: var(--weight-bold); line-height: 1; font-variant-numeric: tabular-nums; }
	.late .num, .late h2 { color: var(--err); }
	.names { list-style: none; margin: 0; padding: 0; }
	.names li { padding: var(--space-2) 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
	.who { display: block; font-size: clamp(var(--text-lg), 2.2vw, 2rem); font-weight: var(--weight-bold); line-height: var(--leading-tight); }
	.what { display: block; color: var(--muted); font-size: clamp(var(--text-md), 1.5vw, var(--text-xl)); font-variant-numeric: tabular-nums; }
	.late .what { color: var(--err); }
	.more, .none { margin: var(--space-3) 0 0; color: var(--muted); font-size: clamp(var(--text-md), 1.5vw, var(--text-xl)); }
	.late .more { color: var(--err); }

	/* Locked on a wide screen (a wall screen): the page fills the screen, and every size comes from the screen's width,
	   capped by its height so a short, wide screen still fits (for 16:9 the two are the same). Nothing has a rem cap,
	   so a 4K screen reads as large across the room as a 1080p one. At phone width the sizes above stay. */
	@media (min-width: 64rem) {
		.locked { flex: 1 1 auto; display: flex; flex-direction: column; }
		.locked .top { margin-bottom: min(1.25vw, 2.2vh); }
		.locked .top h1 { font-size: min(3vw, 5.33vh); line-height: 1.1; }
		.locked .updated { font-size: min(1.8vw, 3.2vh); }
		.locked .updated a { min-height: 0; }
		.locked .panels { flex: 1 1 auto; gap: min(1.5vw, 2.67vh); grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: stretch; }
		.locked .panel-big { padding: min(1.5vw, 2.67vh); border-width: max(2px, 0.15vw); border-radius: min(0.8vw, 1.4vh); }
		.locked .panel-head { margin-bottom: min(0.6vw, 1.07vh); }
		.locked .panel-big h2 { font-size: min(2.6vw, 4.6vh); }
		.locked .num { font-size: min(7vw, 12.4vh); }
		.locked .names li { padding: min(0.5vw, 0.9vh) 0; border-top-width: max(1px, 0.06vw); }
		.locked .who { font-size: min(3.5vw, 6.2vh); line-height: 1.1; }
		.locked .what { font-size: min(2.5vw, 4.4vh); line-height: 1.25; }
		.locked .more, .locked .none { margin-top: min(0.6vw, 1.07vh); font-size: min(2.2vw, 3.9vh); line-height: 1.3; }
		.locked .names.mid .who { font-size: min(2.7vw, 4.8vh); }
		.locked .names.mid .what { font-size: min(1.9vw, 3.4vh); }
		.locked .names.full li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 min(0.8vw, 1.4vh); padding: min(0.25vw, 0.45vh) 0; }
		.locked .names.full .who { display: inline; font-size: min(1.8vw, 3.2vh); }
		.locked .names.full .what { display: inline; font-size: min(1.3vw, 2.3vh); white-space: nowrap; }
		/* A busy panel's count steps down too, so its heading and count stay on one row and the names get the height. */
		.locked .panel-big:has(.names.mid) .num { font-size: min(5.5vw, 9.8vh); }
		.locked .panel-big:has(.names.full) .num { font-size: min(4.5vw, 8vh); }
	}
</style>
