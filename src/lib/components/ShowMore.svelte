<!-- @component
Under a long list: how much of it is shown, and a press for the next rows (`more.ts`). It is a plain link, so it
works without JavaScript. With it the new rows join the list in place, ticks stay, the page doesn't move, and
the keyboard goes to the first new row.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `more` | `More` | required | How much is shown and how much there is, from `moreOf` or `cut` on the server. |
| `many` | `string` | required | What the list holds, in the plural ("rentals"). |

It takes no snippets.

```svelte
<ShowMore more={data.more} many="rentals" />
```
-->
<script lang="ts">
	import { navigating, page } from '$app/state';
	import { ALL_UP_TO, moreHref, MOST, nextShown, SIZES, type More } from '$lib/more';
	let { more, many }: { more: More; /** What the list holds, in the plural ("rentals"). */ many: string } = $props();
	const n = (x: number) => x.toLocaleString('en-US');
	const next = $derived(nextShown(more));
	// Rows at a time is a person's own choice at the counter; a visitor on a public page isn't asked.
	const pick = $derived(!!more.pick && !!page.data.staff && more.total > SIZES[0]);
	/** The list from its start: a new size begins again. */
	const back = $derived.by(() => {
		const q = new URLSearchParams(page.url.search);
		for (const k of [...q.keys()]) if (k.startsWith('/') || k === more.key) q.delete(k);
		return `${page.url.pathname}${q.size ? `?${q}` : ''}`;
	});
	const left = $derived(more.total - more.shown);
	const loading = $derived(navigating.to?.url.pathname === page.url.pathname && navigating.to.url.searchParams.get(more.key) !== page.url.searchParams.get(more.key));
	let from: string | null = null;
	const press = () => (from = `${more.key}-${more.shown}`);
	$effect(() => {
		void more.shown;
		if (!from) return;
		const row = document.getElementById(from);
		if (!row) return;
		from = null;
		row.querySelector<HTMLElement>('a[href]:not([tabindex="-1"]), button, input:not([type="hidden"])')?.focus({ preventScroll: true });
	});
</script>

{#if left > 0 || more.asked || pick}
	<nav class="show-more" aria-label="More {many}">
		<p role="status">{left > 0 ? `${n(more.shown)} of ${n(more.total)} shown` : more.asked ? `All ${n(more.total)} shown` : ''}</p>
		{#if left > 0 && more.shown < MOST}
			<a class="btn quiet" href={moreHref(page.url, more, next)} onclick={press} aria-busy={loading || undefined} data-sveltekit-noscroll data-sveltekit-keepfocus data-sveltekit-replacestate>{loading ? 'Loading…' : next === more.total ? `Show the last ${n(left)}` : `Show ${n(next - more.shown)} more`}</a>
			{#if next < more.total && more.total <= ALL_UP_TO}<a class="all" href={moreHref(page.url, more, more.total)} onclick={press} data-sveltekit-noscroll data-sveltekit-keepfocus data-sveltekit-replacestate>Show all {n(more.total)}</a>{/if}
		{:else if left > 0}<p>Search to find the rest.</p>{/if}
		{#if pick}
			<form method="POST" action="/admin/rows" class="size">
				<input type="hidden" name="back" value={back} />
				<div role="group" aria-label="Rows at a time">
					<span aria-hidden="true">At a time</span>
					{#each SIZES as s (s)}<button name="rows" value={s} aria-label="{s} at a time" aria-pressed={s === more.step}>{s}</button>{/each}
				</div>
			</form>
		{/if}
	</nav>
{/if}

<style>
	.show-more { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-3) var(--space-4); }
	p:empty { display: none; }
	p { margin: 0; color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
	.all { display: inline-flex; align-items: center; min-height: var(--target); color: var(--accent-ink); }
	/* The choice of size: plain numbers, the one in use on a quiet ground (as the filter chips are). */
	.size > div { display: flex; align-items: center; }
	.size { margin: 0 0 0 auto; color: var(--muted); font-size: var(--text-sm); }
	.size span { margin-right: var(--space-2); }
	.size button { min-width: var(--target); min-height: var(--target); padding: 0 var(--space-2); border: 0; border-radius: var(--radius-btn); background: none; color: var(--accent-ink); font: inherit; font-variant-numeric: tabular-nums; cursor: pointer; }
	.size button:hover { background: var(--hover); }
	.size button[aria-pressed='true'] { background: var(--quiet); color: var(--text); font-weight: var(--w-emph); }
	@media (max-width: 40rem) {
		.size { margin-inline: 0; flex: 1 1 100%; }
		p { flex: 1 1 100%; }
		.btn { flex: 1 1 auto; }
	}
	@media print { .show-more :is(a, form) { display: none; } }
</style>
