<script lang="ts">
	import CombineGear from '$lib/components/CombineGear.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Combine {data.keep.name} • {data.program.name}</title></svelte:head>
<CombineGear kind="model" list={{ href: '/admin/models', label: data.terms.gear }} {data} {form} />
