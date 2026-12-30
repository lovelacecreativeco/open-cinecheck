<!-- @component
A chart its page left for later: a box with its title at once, and the chart when it comes near the screen.
Never two at a time (`in-turn.ts`), so a page of charts opens fast and is easy on the database. Without
JavaScript a link asks for the page with its charts drawn.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The block's id on its page. The server is asked for it. |
| `title` | `string` | required | The chart's title. |

It takes no snippets.

```svelte
<Later id="busy-days" title="Busiest days" />
```
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import type { Block } from '$lib/plugin-api';
	import { inTurn } from '$lib/in-turn';
	import Card from './ui/Card.svelte';
	import Blocks from './Blocks.svelte';
	let { id, title }: { id: string; title: string } = $props();
	let blocks = $state.raw<Block[] | null>(null);
	let failed = $state(false);
	let near = $state(false);
	let tries = $state(0);
	let box: HTMLElement | undefined = $state();
	const href = $derived(`/admin/p/${page.params.plugin}/later/${encodeURIComponent(id)}${page.params.sub ? `/${page.params.sub}` : ''}${page.url.search}`);
	const all = $derived.by(() => {
		const q = new URLSearchParams(page.url.search);
		q.set('charts', 'all');
		return `?${q}`;
	});

	onMount(() => {
		const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { near = true; io.disconnect(); } }, { rootMargin: '300px' });
		io.observe(box!);
		return () => io.disconnect();
	});
	// Again when the page's own address changes (another day, other dates): the old chart stands until the new one is here.
	$effect(() => {
		if (!near) return;
		void tries;
		const at = href;
		const stop = new AbortController();
		failed = false;
		inTurn(async () => {
			const r = await fetch(at, { signal: stop.signal, headers: { accept: 'application/json' } });
			if (!r.ok) throw new Error(String(r.status));
			const got = (await r.json()) as { blocks: Block[] };
			if (!stop.signal.aborted) blocks = got.blocks;
		}, stop.signal).catch(() => { if (!stop.signal.aborted) failed = true; });
		return () => stop.abort();
	});
</script>

<div class="later" {id} bind:this={box} aria-busy={near && !failed && !blocks ? true : undefined}>
	{#if blocks && !failed}
		<Blocks {blocks} nested boxed />
	{:else}
		<Card {title}>
			{#if failed}
				<p>This chart didn’t load.</p>
				<button type="button" class="btn quiet small" onclick={() => (tries += 1)}>Try again</button>
			{:else}
				<div class="wait" aria-hidden="true"></div>
				<noscript><a class="btn quiet" href={all}>Show the charts</a></noscript>
			{/if}
		</Card>
	{/if}
</div>

<style>
	.later { scroll-margin-top: var(--space-6); }
	/* About as tall as the chart, so the page doesn't jump when it comes. */
	.wait { height: 12rem; border-radius: var(--radius); background: var(--quiet); }
	@media (scripting: none) { .wait { display: none; } }
	@media print { .wait { display: none; } }
</style>
