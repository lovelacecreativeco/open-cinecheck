<script lang="ts">
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import PaletteForm from '$lib/components/PaletteForm.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Colors • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="Colors" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Pick a main color. The second and third are made from it, and kept readable in light and dark.{data.isAdmin ? '' : ' Only an administrator can change them.'}" />

<div class="card"><PaletteForm palette={data.palette} isAdmin={data.isAdmin} form={form as never} /></div>
