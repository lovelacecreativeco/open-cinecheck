<!-- @component
What other plugins offer for the record a page shows (a workflow's button): one quiet list at the foot of the page, and
nothing at all when there is nothing.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `links` | `Array<{ label: string; href: string; plugin?: string }>` | none | The links, from `aboutLinks` in `$lib/server/plugins`, and the page's own after them. |

```svelte
<AlsoLinks links={data.links} />
```
-->
<script lang="ts">
	import Card from '$lib/components/ui/Card.svelte';
	let { links }: { links: Array<{ label: string; href: string; plugin?: string }> } = $props();
</script>

{#if links.length}
	<Card title="More for this page" headingId="also-h" weight="quiet">
		<ul>{#each links as l, i (`${l.plugin}${l.href}${i}`)}<li><a href={l.href}>{l.label}</a></li>{/each}</ul>
	</Card>
{/if}

<style>
	ul { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 0 var(--space-5); }
	a { display: inline-flex; align-items: center; min-height: var(--target); margin: 0; }
</style>
