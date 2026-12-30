<script lang="ts">
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import TextEditor from '../agreement-ui/TextEditor.svelte';
	import { whenText } from '$lib/format';
	import { page } from '$app/state';
	import { siteWords } from '$lib/terms';
	const t = $derived((page.data.terms ?? {}) as Record<string, string>);
	type Text = { version: number; title: string; body: string; created_at: string };
	type Recent = { booking_id: number; borrower: string; name: string; version: number; signed_at: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const text = $derived(data.text as Text);
	const recent = $derived((data.recent ?? []) as Recent[]);
</script>

<PageHeader title="Checkout agreement" subtitle={siteWords('Before a booking’s first item goes out, the borrower signs for what is on it. Change the gear and they sign again.', t)} />
<TextEditor {text} sections={data.sections as { heading: string; body: string }[]} form={form as never} />
<Card title="Signed lately" headingId="recent-h">
	{#if recent.length}
		<ul class="rows">
			{#each recent as r, i (i)}
				<li><a href="/admin/p/checkout-agreement/record?booking={r.booking_id}">{t.booking ?? 'Booking'} #{r.booking_id}</a> <span>{r.borrower}{r.name !== r.borrower ? ` (typed “${r.name}”)` : ''}</span> <span class="muted">version {r.version} • {whenText(r.signed_at)}</span></li>
			{/each}
		</ul>
	{:else}<EmptyState inline>Nobody has signed yet.</EmptyState>{/if}
</Card>

<style>
	.rows { list-style: none; margin: 0; padding: 0; }
	.rows li { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.rows li:last-child { border-bottom: 0; }
</style>
