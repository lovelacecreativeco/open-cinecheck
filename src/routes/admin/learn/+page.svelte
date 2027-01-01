<script lang="ts">
	import Icon, { type IconName } from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Education • {data.program.name}</title></svelte:head>

<PageHeader title="Education" subtitle="How everything works, in plain words. It is all in the app, so it opens without the internet." />

<form method="GET" class="card find" role="search">
	<label for="learn-q">Search the guides</label>
	<div class="find-row"><input id="learn-q" name="q" type="search" value={data.q} maxlength="100" placeholder="late gear, labels, invoice" /><button class="btn quiet"><Icon name="search" />Search</button></div>
</form>

{#if data.q}
	<h2 class="found-h">{data.found.length ? `${data.found.length === 20 ? 'The first 20' : data.found.length} ${data.found.length === 1 ? 'place' : 'places'} with “${data.q}”` : `Nothing with “${data.q}”`}</h2>
	{#if data.found.length}
		<ul class="card found">{#each data.found as f (f.href)}<li><a href={f.href}><strong>{f.heading}</strong><span class="muted">{f.guide}</span></a><p class="muted">{f.text}</p></li>{/each}</ul>
	{:else}<EmptyState>Try one word of it, or <a href="/admin/learn">see every guide</a>.</EmptyState>{/if}
{:else}
	<ul class="guides">
		{#each data.guides as g (g.id)}
			<li><a href="/admin/learn/{g.id}"><span class="mark"><Icon name={g.icon as IconName} /></span><span><strong>{g.label}</strong><span class="muted">{g.about}</span></span></a></li>
		{/each}
	</ul>
	<p class="card muted more">For whoever runs the server, or writes a plugin or an app: <a href="{data.source}">the source and its documentation</a>.</p>
{/if}

<style>
	.find-row { display: flex; flex-wrap: nowrap; gap: var(--space-2); max-width: 34rem; }
	.find-row input { flex: 1 1 auto; min-width: 0; }
	.guides, .found { list-style: none; }
	.guides { margin: 0; padding: 0; }
	.guides { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); }
	.guides a { display: flex; gap: var(--space-3); height: 100%; padding: var(--space-4); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); color: var(--text); text-decoration: none; transition: background-color var(--fast) var(--ease); }
	.guides a:hover { background: var(--hover); }
	.guides a > span:last-child { display: grid; gap: var(--space-1); align-content: start; min-width: 0; }
	.mark { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: var(--radius-menu); background: var(--selected); color: var(--accent-ink); }
	.found-h { margin: 0 0 var(--space-2); font-size: var(--text-title); }
	.found li { padding: var(--space-3) 0; }
	.found li + li { border-top: 1px solid var(--line); }
	.found a { display: inline-flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: center; min-height: var(--target); }
	.found p { margin: 0; }
	.more { margin-top: var(--stack-gap); max-width: none; }
</style>
