<script lang="ts">
	// What was changed in the drawing, newest first.
	import { whenText } from '$lib/format';
	let { data }: { data: Record<string, unknown> } = $props();
</script>

<h2>Changes</h2><p class="muted">The last 100. Undo goes back one at a time.</p>
<ol class="history">{#each data.edits as Array<{ said: string; at: string; by: string; now: boolean; later: boolean }> as e, i (i)}<li class:later={e.later}><strong>{e.said}</strong>{#if e.now}{' '}<span class="pill">Now</span>{/if}<span class="why">{whenText(e.at)}{e.by ? `, ${e.by}` : ''}{e.later ? ', undone' : ''}</span></li>{/each}</ol>

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.history { list-style: none; margin: 0; padding: 0; }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
	.history li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.history .later { opacity: 0.6; }
</style>
