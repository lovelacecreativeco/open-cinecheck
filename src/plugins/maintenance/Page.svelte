<script lang="ts">
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId, type More } from '$lib/more';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const flags = $derived((data.flags ?? []) as Array<{ item_id: number; code: string; model: string; note: string }>);
	const result = $derived(form as { ok: boolean; message: string } | null);
</script>

<PageHeader title="Maintenance" subtitle="A flagged item can’t be checked out until its flag is cleared." />
{#if result?.message}<Notice tone={result.ok ? 'ok' : 'error'} focus>{result.message}</Notice>{/if}
<Card title="Flag an item" headingId="flag-h">
	<form method="POST" action="?/flag" class="row">
		<div class="field"><label for="code">Scan or type its code</label><input type="text" id="code" name="code" autocomplete="off" autocapitalize="characters" required /></div>
		<div class="field"><label for="note">What’s wrong</label><input type="text" id="note" name="note" /></div>
		<div class="field"><button class="btn">Flag it</button></div>
	</form>
</Card>
<Card title="Flagged now" headingId="list-h">
	{#if flags.length}
		<ul class="flags">
			{#each flags as f, i (f.item_id)}
				<li id={moreId(i, data.more as More)}>
					<span><span class="code">{f.code}</span> {f.model}{f.note ? ` • ${f.note}` : ''}</span>
					<form method="POST" action="?/clear"><input type="hidden" name="item" value={f.item_id} /><button class="btn quiet small" aria-label="Clear flag on {f.code}">Clear flag</button></form>
				</li>
			{/each}
		</ul>
		<ShowMore more={data.more as More} many="flagged items" />
	{:else}<EmptyState inline>Nothing is flagged.</EmptyState>{/if}
</Card>

<style>
	.flags { list-style: none; margin: 0; padding: 0; }
	.flags li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.flags li:last-child { border-bottom: 0; }
	@media (max-width: 40rem) { .flags li { flex-wrap: nowrap; } .flags form { flex: none; } }
</style>
