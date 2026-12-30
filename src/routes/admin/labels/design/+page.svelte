<script lang="ts">
	import type { PageProps } from './$types';
	import Designer from './Designer.svelte';
	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>{data.open.id ? data.open.name : 'New label design'} • {data.program.name}</title></svelte:head>

<!-- Another design is another drawing: the screen starts over with it. -->
{#key data.key}<Designer {data} {form} />{/key}
