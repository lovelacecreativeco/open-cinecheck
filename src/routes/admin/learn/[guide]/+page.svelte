<script lang="ts">
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data } = $props();
	const heads = $derived(data.guide.blocks.flatMap((b) => (b.type === 'heading' && b.level === 2 ? [{ id: b.id, text: b.bits.map((x) => x.text).join('') }] : [])));
</script>

<svelte:head><title>{data.guide.title} • Education • {data.program.name}</title></svelte:head>

<PageHeader title={data.guide.title} back={{ href: '/admin/learn', label: 'Education' }} />

<div class="guide">
	<Markdown blocks={data.guide.blocks} />
	{#if heads.length > 2}
		<nav class="here" aria-label="On this page"><p class="nav-heading">On this page</p><ul>{#each heads as h (h.id)}<li><a href="#{h.id}">{h.text}</a></li>{/each}</ul></nav>
	{/if}
</div>
{#if data.next}<p class="next">Next: <a href="/admin/learn/{data.next.id}">{data.next.label}</a></p>{/if}

<style>
	.guide { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-5); }
	.here { order: -1; }
	.here .nav-heading { margin-inline: 0; }
	.here ul { list-style: none; margin: 0; padding: 0; columns: 16rem; overflow-wrap: anywhere; }
	.here a { display: flex; align-items: center; min-height: var(--target); color: var(--text); text-decoration: none; }
	.here a:hover { text-decoration: underline; }
	.next { margin: var(--space-6) 0 0; padding-top: var(--space-4); border-top: 1px solid var(--line); max-width: 44rem; }
	@media (min-width: 80rem) {
		.guide { grid-template-columns: minmax(0, 44rem) 14rem; gap: var(--space-8); align-items: start; }
		.here { order: 0; position: sticky; top: 4.5rem; max-height: calc(100vh - 6rem); overflow-y: auto; }
		.here ul { columns: auto; }
	}
</style>
