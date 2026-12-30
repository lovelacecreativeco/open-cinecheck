<script lang="ts">
	import CombineGear from '$lib/components/CombineGear.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Combine {data.keep.name} • {data.program.name}</title></svelte:head>
<CombineGear kind="kit model" list={{ href: '/admin/kits/models', label: 'Kit models' }} {data} {form} />
