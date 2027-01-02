<script lang="ts">
	// The search, the filters and the order of the shop's list, with what they leave beside them. It is one plain form in the
	// address, so a filtered list can be sent to somebody and works without JavaScript; with it, the list follows along.
	import type { Snippet } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import { js } from '$lib/js-on.svelte';
	import type { ShopData } from '../pages.ts';
	let { d, results }: { d: Extract<ShopData, { view: 'list' }>; results: Snippet } = $props();
	/** How many choices of one filter show before the rest fold away. */
	const FIRST = 8;
	let form = $state<HTMLFormElement>(), box = $state<HTMLInputElement>(), fold = $state<HTMLDetailsElement>();
	let typing: ReturnType<typeof setTimeout> | undefined, mine = false;
	const words = $derived(d.found === 1 ? `1 ${d.what === 'packages' ? 'package' : 'thing'}` : `${d.found} ${d.what === 'packages' ? 'packages' : 'things'}`);
	const on = $derived(d.chips.length - (d.q ? 1 : 0));

	/** The list for what is chosen now, in its place: the boxes that are empty stay out of the address. */
	async function narrow(e?: SubmitEvent) {
		e?.preventDefault();
		clearTimeout(typing);
		const q = new URLSearchParams([...new FormData(form!)].flatMap(([k, v]) => (typeof v === 'string' && v.trim() ? [[k, v.trim()]] : [])));
		mine = true;
		await goto(q.size ? `${d.here}?${q}` : d.here, { replace: true, reset: false });
	}
	const typed = () => { clearTimeout(typing); typing = setTimeout(() => void narrow(), 350); };
	// A filter taken off by its link, or Back: the search box says what the list shows. Not while somebody types in it.
	afterNavigate(() => { if (!mine && box) box.value = d.q; mine = false; });
	$effect(() => () => clearTimeout(typing));
</script>

{#snippet option(name: string, o: { value: string; label: string; n: number; on: boolean })}
	<label class="pick" class:off={!o.n && !o.on}><input type="checkbox" {name} value={o.value} checked={o.on} disabled={!o.n && !o.on} /><span class="pick-name">{o.label}</span><span class="pick-n"><span class="visually-hidden">(</span>{o.n}<span class="visually-hidden">)</span></span></label>
{/snippet}

<div class="browse">
	<form method="GET" action={d.here} id="shop-find" role="search" aria-label={d.what === 'packages' ? 'Packages' : 'Gear'} bind:this={form} onsubmit={narrow} onchange={(e) => { if (e.target !== box) void narrow(); }}>
		{#if d.dates.from}<input type="hidden" name="from" value={d.dates.from} />{/if}{#if d.dates.to}<input type="hidden" name="to" value={d.dates.to} />{/if}
		{#if d.filters.length || d.chosen}
			<details class="side-filters" bind:this={fold}>
				<summary class="btn quiet"><Icon name="filter" />Filter{#if on}{' '}<span class="site-count">{on}</span>{/if}</summary>
				<div class="filter-body">
					{#if d.chosen}<fieldset><legend>Your dates</legend><label class="pick"><input type="checkbox" name="free" value="1" checked={d.onlyFree} /><span class="pick-name">Only what’s free</span></label></fieldset>{/if}
					{#each d.filters as f (f.name)}
						{@const first = f.options.slice(0, f.options.length > FIRST + 2 ? FIRST : f.options.length)}{@const rest = f.options.slice(first.length)}
						<fieldset>
							<legend>{f.label}</legend>
							{#each first as o (o.value)}{@render option(f.name, o)}{/each}
							{#if rest.length}<details class="rest" open={rest.some((o) => o.on)}><summary>{rest.length} more</summary>{#each rest as o (o.value)}{@render option(f.name, o)}{/each}</details>{/if}
						</fieldset>
					{/each}
					{#if js.on}<button type="button" class="btn primary only-narrow-shop" onclick={() => { fold!.open = false; fold!.querySelector('summary')!.focus(); }}>Show {words}</button>{:else}<button class="btn">Show these</button>{/if}
				</div>
			</details>
		{/if}
	</form>
	<div class="results">
		<div class="find-row">
			<div class="find-box">
				<label class="visually-hidden" for="q">Search</label><Icon name="search" />
				<input id="q" name="q" type="search" form="shop-find" maxlength="80" placeholder={d.what === 'packages' ? 'Search packages' : 'Search gear'} defaultValue={d.q} oninput={typed} bind:this={box} autocomplete="off" />
				{#if !js.on}<button class="btn quiet" form="shop-find">Search</button>{/if}
			</div>
			{#if d.currency}<div class="order"><label class="visually-hidden" for="sort">Order</label><select id="sort" name="sort" form="shop-find" value={d.sort} onchange={() => void narrow()}><option value="">In our order</option><option value="low">Lowest price first</option><option value="high">Highest price first</option></select></div>{/if}
		</div>
		<div class="found">
			<p role="status">{d.chips.length ? (d.found ? `${words} of ${d.total}` : 'Nothing matches') : words}</p>
			{#if d.chips.length}
				<ul aria-label="Filtered by">
					{#each d.chips as c (c.href)}<li><a href={c.href} data-sveltekit-reset="false"><span class="visually-hidden">Take off:</span>{' '}{c.label}<Icon name="close" /></a></li>{/each}
				</ul>
				<a class="clear" href={d.all}>{d.chips.length > 1 ? 'Clear all' : 'Show everything'}</a>
			{/if}
		</div>
		{@render results()}
	</div>
</div>
