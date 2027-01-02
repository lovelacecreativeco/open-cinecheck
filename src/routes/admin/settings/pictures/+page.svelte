<script lang="ts">
	// The sites pictures may come from, and the links that wait or failed. Plain forms: works without JavaScript.
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import { moreId } from '$lib/more';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	let { data, form } = $props();
	const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;
	const q = (k: string) => (page.url.searchParams.has(k) ? Number(page.url.searchParams.get(k)) || 0 : null);
	const said = $derived(
		q('added') !== null ? `Allowed.${q('added') ? ` ${n(q('added')!, 'picture')} that waited ${q('added') === 1 ? 'is' : 'are'} being fetched.` : ''}`
		: q('removed') !== null ? 'Taken off the list. Pictures already here stay.'
		: q('again') !== null ? `Trying ${n(q('again')!, 'link')} again.`
		: q('forgot') !== null ? `${n(q('forgot')!, 'link')} taken off the list.`
		: null
	);
</script>

<svelte:head><title>Pictures from links • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="Pictures from links" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="A spreadsheet can give a link to a picture. It is fetched only from the sites listed here." />

{#if form?.error}<Notice tone="error" focus>{form.error}</Notice>
{:else if said}<Notice tone="ok" focus>{said}</Notice>{/if}

{#if data.held.length}
	<Card title="Waiting for their site" headingId="held-h">
		<p>These pictures are fetched once you allow the site they are on.</p>
		<ul class="rows">
			{#each data.held as h, i (h.site)}
				<li id={moreId(i, data.moreHeld)}>
					<span class="what"><b>{h.site}</b> <span class="muted">{n(h.n, 'picture')}</span></span>
					<div class="acts">
						<form method="POST" action="?/allow" use:enhance={busy}><input type="hidden" name="site" value={h.site} /><button class="btn small" data-busy="Allowing…">Allow <span class="visually-hidden">{h.site}</span></button></form>
						<form method="POST" action="?/forget" use:enhance={busy}><input type="hidden" name="site" value={h.site} /><button class="btn quiet small">Forget them<span class="visually-hidden">: {h.site}</span></button></form>
					</div>
				</li>
			{/each}
		</ul>
		<ShowMore more={data.moreHeld} many="sites" />
	</Card>
{/if}

<Card title="Allowed sites" headingId="sites-h">
	{#if data.sites.length}
		<ul class="rows">
			{#each data.sites as s, i (s)}
				<li id={moreId(i, data.moreSites)}>
					<span class="what">{s}</span>
					<form method="POST" action="?/remove" use:enhance={busy}><input type="hidden" name="site" value={s} /><button class="btn quiet small">Remove<span class="visually-hidden">{' '}{s}</span></button></form>
				</li>
			{/each}
		</ul>
		<ShowMore more={data.moreSites} many="sites" />
	{:else}
		<EmptyState plain title="No sites yet">Until you add one, no picture is fetched from a link.</EmptyState>
	{/if}
	<form method="POST" action="?/allow" use:enhance={busy} class="add">
		<Field id="site" label="Add a site" hint="Like example.com, or paste a link to one of the pictures. It covers every address under it, like images.example.com." error={form?.error}>
			{#snippet control(a)}<input type="text" name="site" {...a} maxlength="2000" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" defaultValue={form?.site ?? ''} />{/snippet}
		</Field>
		<button class="btn" data-busy="Allowing…">Allow this site</button>
	</form>
</Card>

{#if data.going}<p class="muted">{n(data.going, 'picture')} on {data.going === 1 ? 'its' : 'their'} way. A site that doesn’t answer is asked again after 10 minutes, then after an hour.</p>{/if}

{#if data.failed.length}
	<Card title="Couldn’t be fetched" headingId="failed-h">
		<ul class="rows">
			{#each data.failed as l, i (l.id)}
				<li id={moreId(i, data.more)}>
					<span class="what">
						<a href={l.href}>{l.name}</a>
						<span class="line">{l.why}</span>
						<span class="line muted url">{l.url}</span>
					</span>
					<div class="acts">
						<form method="POST" action="?/again" use:enhance={busy}><input type="hidden" name="link" value={l.id} /><button class="btn quiet small" data-busy="Trying…">Try again<span class="visually-hidden">: {l.name}</span></button></form>
						<form method="POST" action="?/forget" use:enhance={busy}><input type="hidden" name="link" value={l.id} /><button class="btn quiet small">Forget it<span class="visually-hidden">: {l.name}</span></button></form>
					</div>
				</li>
			{/each}
		</ul>
		<ShowMore more={data.more} many="links" />
		{#if data.more.total > 1}
			<div class="all">
				<form method="POST" action="?/again" use:enhance={busy}><button class="btn quiet" data-busy="Trying…">Try all {data.more.total.toLocaleString('en-US')} again</button></form>
				<form method="POST" action="?/forget" use:enhance={busy}><button class="btn quiet">Forget all {data.more.total.toLocaleString('en-US')}</button></form>
			</div>
		{/if}
	</Card>
{/if}

<Card title="How to use it" headingId="how-h">
	<p>Give the <a href="/admin/sheets?sheet=models">Models</a>, <a href="/admin/sheets?sheet=kit_models">Kit models</a> or <a href="/admin/sheets?sheet=items">Items</a> spreadsheet a <b>Picture link</b> column. The check names any site that isn’t allowed yet, and you can allow it there.</p>
</Card>

<style>
	.rows { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.rows li { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.rows li:last-child { border-bottom: 0; }
	.rows form, .all form { margin: 0; }
	.what { flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; }
	.line { display: block; }
	.url { font-size: var(--text-sm); }
	.add { margin-top: var(--space-4); }
	.acts, .all { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
</style>
