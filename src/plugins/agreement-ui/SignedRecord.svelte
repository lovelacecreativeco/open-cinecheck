<script lang="ts">
	// One signature as a printable record: what was agreed (the version they signed), how, and when.
	import type { Snippet } from 'svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import Fact from '$lib/components/ui/Fact.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { whenText } from '$lib/format';
	import SectionText from './SectionText.svelte';
	type Sig = {
		id: number; version: number; name: string | null; drawing: string | null; ticks: number; signed_at: string;
		how?: string; reason?: string; text: { title: string }; sections: { heading: string; body: string }[]; total?: number
	};
	let { sig, badge, extra }: { sig: Sig; badge?: Snippet; extra?: Snippet } = $props();
	const paper = $derived(sig.how === 'paper');
</script>

<Card class="record-card" title="{sig.text.title}, version {sig.version}" headingId="sig-{sig.id}-h">
	{#if badge}<p class="badge-line">{@render badge()}</p>{/if}
	<FactGrid>
		<Fact label={paper ? 'Recorded' : 'Signed'}>{whenText(sig.signed_at)}</Fact>
		{#if paper}<Fact label="How">On paper</Fact><Fact label="Where the paper is">{sig.reason}</Fact>
		{:else}<Fact label="Name typed">{sig.name}</Fact><Fact label="Sections agreed">{sig.ticks} of {sig.total ?? sig.sections.length}</Fact>{/if}
	</FactGrid>
	{@render extra?.()}
	{#if !paper}
		<div class="signature">
			<p class="label">Signature</p>
			{#if sig.drawing}<img class="drawn" src={sig.drawing} alt="Signature drawn by {sig.name}" />
			{:else}<p class="typed">{sig.name} <span class="muted">(signed with their typed name: they couldn’t draw one)</span></p>{/if}
		</div>
	{/if}
	<details class="text-fold">
		<summary>What they agreed to</summary>
		<ol class="agreed">
			{#each sig.sections as s, i (i)}
				<li>
					<h3>{s.heading}</h3>
					<SectionText body={s.body} />
					{#if !paper}<p class="mark"><StatusBadge tone="ok">✓ Agreed</StatusBadge></p>{/if}
				</li>
			{/each}
		</ol>
	</details>
</Card>

<style>
	.badge-line { margin: 0 0 var(--space-3); }
	.signature { margin-top: var(--space-5); }
	.label { font-weight: var(--weight-bold); margin: 0 0 var(--space-2); }
	/* White behind the ink in both themes, sized by class (CSP: no style attributes). */
	.drawn { display: block; width: 100%; max-width: 26rem; height: auto; background: var(--photo-bg); border: 1px solid var(--line); border-radius: var(--radius); }
	.text-fold { margin-top: var(--space-5); }
	.agreed { margin: var(--space-3) 0 0; padding-left: var(--space-6); }
	.agreed h3 { margin: var(--space-4) 0 var(--space-2); font-size: var(--text-md); }
	.mark { margin: 0; }
	@media print { .text-fold:not([open]) > :not(summary) { display: block; } }
</style>
