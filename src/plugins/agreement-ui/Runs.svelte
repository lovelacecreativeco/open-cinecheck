<script lang="ts">
	import { runs } from './inline';
	let { text }: { text: string } = $props();
</script>

{#each runs(text) as r, i (i)}{#if r.b && r.i}<strong><em>{r.text}</em></strong>{:else if r.b}<strong>{r.text}</strong>{:else if r.i}<em>{r.text}</em>{:else}{r.text}{/if}{/each}
