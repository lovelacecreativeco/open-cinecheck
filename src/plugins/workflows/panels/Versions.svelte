<script lang="ts">
	// Each time it was published, and putting one back in the drawing.
	import { enhance } from '$app/forms';
	import { whenText } from '$lib/format';
	import { addresses } from '../editor-page.ts';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EditorView } from '../editor-page.ts';
	let { d, data, quietly }: { d: EditorView; data: Record<string, unknown>; quietly: SubmitFunction } = $props();
	const { post } = $derived(addresses(d.id));
</script>

<h2>Versions</h2><p class="muted">Each time it was published. A version never changes, and a run keeps the one it began with.</p>
<ol class="history">{#each data.versions as Array<{ id: number; number: number; at: string; by: string; note: string; live: boolean; steps: number }> as v (v.id)}<li><strong>Version {v.number}</strong>{#if v.live}{' '}<span class="pill ok">On</span>{/if}<span class="why">{whenText(v.at)}, {v.by}, {v.steps} {v.steps === 1 ? 'step' : 'steps'}{v.note ? `. ${v.note}` : ''}</span><form method="POST" action={post('version')} use:enhance={quietly}><input type="hidden" name="version" value={v.id} /><button class="btn quiet small">Put it in the drawing</button></form></li>{:else}<li class="muted">None yet.</li>{/each}</ol>

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.small { font-size: var(--text-sm); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.history { list-style: none; margin: 0; padding: 0; }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
	.history li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.history form { margin-top: var(--space-1); }
</style>
