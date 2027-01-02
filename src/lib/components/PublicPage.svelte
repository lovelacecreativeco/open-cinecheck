<!-- @component
A plugin's page as anybody sees it, with what search engines and link previews read about it. It draws the
plugin's own Svelte page when it has one, and its blocks when it hasn't. The long address and the short one both
use it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `data` | `PageData` | required | What `loadPublic` gave. |
| `form` | `ActionData` | required | The answer to the last post. |
| `drawer` | `boolean` | `false` | It is slid in over another page, whose head stays: the plugin's page is told, and draws itself narrow. |

It takes no snippets.

```svelte
<PublicPage {data} {form} />
```
-->
<script lang="ts">
	import Blocks from '$lib/components/Blocks.svelte';
	import { PUBLIC_PAGES } from '$plugins/components';
	import type { BlocksPage } from '$lib/plugin-api';
	let { data, form, drawer = false } = $props();
	const Page = $derived(data.component ? PUBLIC_PAGES[data.plugin]?.[data.key] : null);
	const h = $derived(data.head);
	// The name on top of the page, once: a shop may go by its own.
	const name = $derived(data.brand?.name ?? data.siteName);
	// Structured data blocks are made safe on the server (seo.ts escapes <, >, & and line separators): data, never run.
	const ld = $derived(data.open ? h.jsonLd.join('') : '');
</script>

<svelte:head>
	{#if !drawer}
	<title>{h.title} • {name}</title>
	<!-- A shop window keeps its canonical address and preview tags even on a page of it kept out of search (a catalog
	     with dates in its address points at the plain one). -->
	{#if data.open}
		{#if h.description}<meta name="description" content={h.description} />{/if}
		{#if h.canonical}<link rel="canonical" href={h.canonical} /><meta property="og:url" content={h.canonical} />{/if}
		<meta property="og:title" content={h.title} />
		<meta property="og:site_name" content={name} />
		<meta property="og:type" content={h.type} />
		{#if h.description}<meta property="og:description" content={h.description} />{/if}
		{#if h.image}<meta property="og:image" content={h.image} />{/if}
		<meta name="twitter:card" content={h.image ? 'summary_large_image' : 'summary'} />
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html ld}
	{/if}
	{#if !data.indexed}<meta name="robots" content="noindex" />{/if}
	{/if}
</svelte:head>
{#if Page}<Page data={data.pageData as Record<string, unknown>} form={(form ?? null) as Record<string, unknown> | null} {drawer} />
{:else}<Blocks page={data.pageData as unknown as BlocksPage} form={(form ?? null) as never} context={{}} />{/if}
