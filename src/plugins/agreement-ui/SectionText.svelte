<script lang="ts">
	// A section's body by the terms editor's line rules (termsBlocks, the same the PDF uses): "## " headings, "- "
	// list items, paragraphs, with **bold** and *italic*. Text only: nothing becomes HTML.
	import Runs from './Runs.svelte';
	import { termsBlocks, type TermsBlock } from '$lib/terms-blocks';
	let { body }: { body: string } = $props();
	type Block = { kind: 'h' | 'p'; text: string } | { kind: 'ul'; items: string[] };
	const blocks = $derived.by(() => {
		const out: Block[] = [];
		for (const b of termsBlocks(body) as TermsBlock[]) {
			const last = out[out.length - 1];
			if (b.kind === 'li') {
				if (last && 'items' in last) last.items.push(b.text);
				else out.push({ kind: 'ul', items: [b.text] });
			} else out.push({ kind: b.kind === 'h' ? 'h' : 'p', text: b.text });
		}
		return out;
	});
</script>

{#each blocks as b, i (i)}
	{#if b.kind === 'h'}<p class="terms-h"><strong><Runs text={b.text} /></strong></p>{:else if b.kind === 'p'}<p><Runs text={b.text} /></p>{:else if b.kind === 'ul'}<ul class="terms-list">{#each b.items as it, j (j)}<li><Runs text={it} /></li>{/each}</ul>{/if}
{/each}
