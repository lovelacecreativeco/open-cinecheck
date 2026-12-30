<script lang="ts">
	// What can be done with a workflow that is on.
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import RunNow from './RunNow.svelte';
	import { addresses, type EditorView } from '../editor-page.ts';
	let { d, quietly }: { d: EditorView; quietly: SubmitFunction } = $props();
</script>

<div class="pair">{#if d.live && /^Next run/.test(d.next)}<RunNow {d} />{/if}<form method="POST" action={addresses(d.id).post('pause')} use:enhance={quietly}><button class="btn quiet small">Turn it off</button></form></div>

<style>
	.small { font-size: var(--text-sm); }
	.pair { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
