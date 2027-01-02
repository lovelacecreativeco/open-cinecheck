<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import DemoFront from '$lib/components/DemoFront.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Open a demo • Try Open CineCheck</title></svelte:head>

<DemoFront title="Open this demo here too" subtitle="It is the one on the other screen: what you change on one, both have.">
{#if data.works}
	<form method="POST" use:enhance={busy}><button class="btn">Open it on this device</button></form>
{:else}
	<Notice tone="error">This code has run out. Open the demo page on the other device again for a new one, or <a href="/demo">start a demo of your own</a>.</Notice>
{/if}
</DemoFront>
