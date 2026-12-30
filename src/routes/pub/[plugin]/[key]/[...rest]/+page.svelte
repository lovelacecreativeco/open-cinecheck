<script lang="ts">
	import PublicPage from '$lib/components/PublicPage.svelte';
	let { data, form } = $props();
</script>

<PublicPage {data} {form} />
