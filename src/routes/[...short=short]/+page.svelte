<script lang="ts">
	import GearList from '$lib/components/GearList.svelte';
	import PublicPage from '$lib/components/PublicPage.svelte';
	let { data, form } = $props();
</script>

{#if 'list' in data && data.list}<GearList list={data.list} />{:else}<PublicPage data={data as Exclude<typeof data, { list: unknown }>} {form} />{/if}
