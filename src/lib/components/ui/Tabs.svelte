<!-- @component
Tabs that are links. The tab is in the page's address, so they work without JavaScript and can be bookmarked. On
a phone the row scrolls sideways and brings the current one into view.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `tabs` | `Tab[]` | required | The tabs, with a count or a badge if you like. |
| `current` | `string` | none | The address of the tab this page is on, unless one of the tabs says `current` itself. |
| `label` | `string` | required | What the tabs are for, for screen readers. |
| `variant` | `'underline' \| 'chips' \| 'bar' \| 'filter'` | `'underline'` | `underline` for sections of a page, `chips` for saved views of one list, `bar` for the quiet row under a flat list's header, `filter` for states with their counts beside a search. |

It takes no snippets.

```svelte
<Tabs label="Bookings" variant="chips" tabs={[{ href: '?show=out', label: 'Out', count: 12, current: true }]} />
```
-->
<script lang="ts">
	type Tab = { href: string; label: string; current?: boolean; count?: number | string; badge?: string };
	let { tabs, current, label, variant = 'underline' }: { tabs: Tab[]; current?: string; label: string; variant?: 'underline' | 'chips' | 'bar' | 'filter' } = $props();
	let el: HTMLElement | undefined = $state();
	// On a phone the underline tabs are one row that scrolls sideways: bring the current one into view.
	function center() {
		const a = el?.querySelector<HTMLElement>('[aria-current="page"]');
		const ul = a?.closest('ul');
		if (!a || !ul || ul.scrollWidth <= ul.clientWidth) return;
		const ar = a.getBoundingClientRect(), ur = ul.getBoundingClientRect();
		ul.scrollLeft += ar.left - ur.left - (ur.width - ar.width) / 2;
	}
	$effect(() => {
		void tabs;
		center();
		// Again once the page is laid out and its fonts are in: measured before that, the current tab could still sit
		// off screen at 320 px.
		const raf = requestAnimationFrame(center);
		void document.fonts?.ready.then(center);
		window.addEventListener('resize', center);
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', center);
		};
	});
</script>

<nav bind:this={el} class="ui-tabs" class:chips={variant === 'chips'} class:bar={variant === 'bar'} class:filter={variant === 'filter'} aria-label={label}>
	<ul>
		{#each tabs as t (t.href)}
			<li>
				<!-- Switching tabs keeps the keyboard on the tab and the page where it was. -->
				<a href={t.href} data-sveltekit-keepfocus data-sveltekit-noscroll aria-current={(t.current ?? t.href === current) ? 'page' : undefined}
					>{t.label}{#if t.count !== undefined}{' '}<span class="n">{t.count}</span>{/if}{#if t.badge}{' '}<span class="pill warn">{t.badge}</span>{/if}</a
				>
			</li>
		{/each}
	</ul>
</nav>

<style>
	/* In a row with a search box it gives way and scrolls, instead of making the page wider than the screen. */
	.ui-tabs {
		min-width: 0;
		max-width: 100%;
	}
	.ui-tabs ul {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		margin: 0 0 var(--space-5);
		padding: 0;
		list-style: none;
		border-bottom: 1px solid var(--line);
	}
	.ui-tabs a {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--control-h);
		padding: 0 var(--space-4);
		color: var(--muted);
		text-decoration: none;
		font-weight: var(--weight-semibold);
		/* One line, like a button: a tall line box splits its leading unevenly once rounded, and the label rides high. */
		line-height: 1.1;
		border-bottom: 3px solid transparent;
		/* The same clear band on top, so the label centers in the whole tab, not above its underline. */
		border-top: 3px solid transparent;
		margin-bottom: -1px;
	}
	@media (prefers-reduced-motion: no-preference) {
		.ui-tabs a {
			transition:
				color var(--dur-fast) var(--ease-out),
				border-color var(--dur-base) var(--ease-out),
				background-color var(--dur-base) var(--ease-out);
		}
	}
	.ui-tabs a:hover {
		color: var(--text);
	}
	.ui-tabs a[aria-current='page'] {
		color: var(--text);
		border-bottom-color: var(--accent-ink);
	}
	/* One row that scrolls sideways on a phone, never three ragged rows. */
	@media (max-width: 40rem) {
		.ui-tabs:not(.chips) ul {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
			/* A shade at the edge where there is more to scroll to: it goes when that end is reached. */
			background:
				linear-gradient(to right, var(--tabs-ground, var(--canvas)) 40%, transparent) left / 2.5rem 100% no-repeat local,
				linear-gradient(to left, var(--tabs-ground, var(--canvas)) 40%, transparent) right / 2.5rem 100% no-repeat local,
				linear-gradient(to right, color-mix(in srgb, var(--text) 22%, transparent), transparent) left / 0.75rem 100% no-repeat scroll,
				linear-gradient(to left, color-mix(in srgb, var(--text) 22%, transparent), transparent) right / 0.75rem 100% no-repeat scroll;
		}
		.ui-tabs.filter ul {
			background: none;
		}
		.ui-tabs:not(.chips) li {
			flex: none;
		}
		.ui-tabs:not(.chips) a {
			padding: 0 var(--space-3);
			white-space: nowrap;
		}
	}
	.ui-tabs .n {
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.ui-tabs.chips ul {
		gap: var(--space-2);
		margin-bottom: var(--space-4);
		border-bottom: 0;
	}
	.ui-tabs.chips a {
		border: 1px solid var(--line);
		border-radius: var(--radius-pill);
		color: var(--text);
		margin-block: 0;
	}
	.ui-tabs.chips a[aria-current='page'] {
		background: var(--selected);
		color: var(--selected-text);
		border-color: var(--text);
		font-weight: var(--weight-strong);
	}
	/* Marked by more than a fill: a tick and a darker edge (never color alone). */
	.ui-tabs.chips a[aria-current='page']::before {
		content: '✓';
		margin-right: var(--space-1);
	}
	.ui-tabs.chips a[aria-current='page'] .n {
		color: inherit;
	}
	/* The quiet row and the filter chips: 8 px corners, no rule under them, the current one on a fill with a heavier word. */
	.ui-tabs:is(.bar, .filter) ul {
		flex-wrap: nowrap;
		gap: var(--space-1);
		margin: 0;
		border: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.ui-tabs:is(.bar, .filter) li {
		flex: none;
	}
	.ui-tabs:is(.bar, .filter) a {
		min-height: var(--chip-h, var(--control-h));
		margin: 0;
		padding: 0 var(--space-3);
		border: 1px solid transparent;
		border-radius: var(--radius-menu);
		font-weight: var(--w-ui);
		white-space: nowrap;
	}
	.ui-tabs:is(.bar, .filter) a:hover {
		background: var(--quiet);
	}
	/* On a phone the filters take a second line, so none of them is out of sight. */
	@media (max-width: 40rem) {
		.ui-tabs.filter ul {
			flex-wrap: wrap;
			overflow-x: visible;
		}
		.ui-tabs.filter a {
			min-height: var(--target);
		}
	}
	/* The focus ring is drawn inside: the row clips what is outside it. */
	.ui-tabs:is(.bar, .filter) a:focus-visible {
		outline-offset: -2px;
	}
	.ui-tabs.bar a[aria-current='page'] {
		background: var(--quiet);
		font-weight: var(--w-emph);
	}
	.ui-tabs.filter a[aria-current='page'] {
		background: var(--selected);
		color: var(--selected-text);
		border-color: var(--accent-ink);
		font-weight: var(--w-emph);
	}
	.ui-tabs.filter a[aria-current='page'] .n {
		color: inherit;
	}
</style>
