<script lang="ts">
	import { at } from '$lib/addresses';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import SignedRecord from '../agreement-ui/SignedRecord.svelte';
	type Sig = {
		id: number; period: string; version: number; how: string; reason: string; name: string; drawing: string | null; no_draw: number;
		ticks: number; signed_at: string; fingerprint: string; pdf: string; text: { title: string; version: number };
		sections: { heading: string; body: string }[]
	};
	let { data }: { data: Record<string, unknown> } = $props();
	const who = $derived(data.borrower as { id: number; name: string } | undefined);
	const sigs = $derived((data.signatures ?? []) as Sig[]);
	const now = $derived((data.period as { key: string }).key);
</script>

{#if data.missing || !who}
	<PageHeader title="Signed user agreements" back={{ href: '/admin/borrowers', label: String(data.people ?? 'Borrowers') }} />
	<EmptyState>That person doesn’t exist.</EmptyState>
{:else}
	<PageHeader title="Signed user agreements" back={{ href: `/admin/borrowers/${who.id}`, label: who.name }} subtitle="Newest first. Signatures are never changed or deleted."></PageHeader>
	{#if !sigs.length}<EmptyState>Not signed yet.</EmptyState>{/if}
	{#each sigs as s (s.id)}
		<SignedRecord sig={s}>
			{#snippet badge()}{#if s.period === now}<StatusBadge status={s.how === 'paper' ? 'paper' : 'signed'} label="This period" />{:else}<StatusBadge tone="info">Period starting {s.period === 'always' ? 'when first signed' : s.period}</StatusBadge>{/if}{/snippet}
			{#snippet extra()}
				<p class="fp"><strong>Fingerprint</strong> <code>{s.fingerprint}</code> </p>
				<p class="papers"><PaperLink href="{at(s.pdf)}&view=1" label="Print the agreement" /> <a href={at(s.pdf)}>Download the agreement (PDF)</a></p>
			{/snippet}
		</SignedRecord>
	{/each}
{/if}

<style>
	.fp { margin: var(--space-4) 0 0; overflow-wrap: anywhere; }
	.papers { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; margin: var(--space-3) 0 0; }
</style>
