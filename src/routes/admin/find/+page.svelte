<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import FoundList from '$lib/components/FoundList.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { lower } from '$lib/terms';
	let { data } = $props();
</script>

<svelte:head><title>Find • {data.program.name}</title></svelte:head>

<PageHeader title="Find" subtitle="A page, a person, {lower(data.terms.gear)}, a label, a {lower(data.terms.booking)}’s number, a setting or a guide." />

<form method="GET" role="search" class="find">
	<label for="find-q">What are you looking for?</label>
	<!-- svelte-ignore a11y_autofocus -->
	<div class="find-row"><input id="find-q" name="q" type="search" value={data.q} maxlength="100" autocomplete="off" autofocus /><button class="btn"><Icon name="search" />Find</button></div>
</form>

{#if data.groups.length}<div class="found"><FoundList groups={data.groups} /></div>
{:else if data.q}<EmptyState inline>Nothing with “{data.q}”. Try one word of it, or the start of a name.</EmptyState>{/if}

<style>
	.find { margin-bottom: var(--space-4); }
	.find-row { display: flex; flex-wrap: nowrap; gap: var(--space-2); max-width: 34rem; }
	.find-row input { flex: 1 1 auto; min-width: 0; }
	.found { max-width: 44rem; }
</style>
