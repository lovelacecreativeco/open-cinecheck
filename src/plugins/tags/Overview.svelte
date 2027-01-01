<script lang="ts">
	// The Tags page: how much is tagged, the way to tag more, and what has none yet.
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId, type More } from '$lib/more';
	import { canTap, whyNot } from './nfc.ts';
	import { js } from '$lib/js-on.svelte';
	import type { Untagged } from './tagging.ts';
	let { data }: { data: Record<string, unknown> } = $props();
	const n = $derived(data.counts as { items: number; kits: number; taggedItems: number; taggedKits: number; rfidItems: number });
	const left = $derived(data.left as Untagged[]);
	const kind = $derived(data.kind as 'item' | 'kit');
	const device = $derived(!js.on ? '' : canTap() ? 'This phone can read and write tags.' : whyNot(navigator.userAgent, window.isSecureContext));
</script>

<PageHeader title="Tags" subtitle="A tag scans like a label. Put one on a case and on each piece you want to find without looking for its label.">
	{#snippet actions()}{#if data.many}<a class="btn" class:quiet={!n.rfidItems} href="/admin/p/tags/read"><Icon name="scan" />Read many at once</a>{/if} {#if data.may}<a class="btn" class:quiet={data.many && n.rfidItems > 0} href="/admin/p/tags/add"><Icon name="tap" />Tag gear</a>{/if}{/snippet}
</PageHeader>

{#if device || (!data.many && data.admin)}<p class="card device">{device}{#if !data.many && data.admin}{device ? ' ' : ''}Have an RFID reader that reads a whole case at once? <a href="/admin/settings/plugins/tags">Say which kind in the settings</a>.{/if}</p>{/if}

<Card title="No tag yet" headingId="left-h">
	<nav class="pick" aria-label="Which to show">
		<a class="btn quiet small" href="?show=kits" aria-current={kind === 'kit' ? 'true' : undefined}>Kits: {n.taggedKits} of {n.kits} tagged</a>
		<a class="btn quiet small" href="?show=items" aria-current={kind === 'item' ? 'true' : undefined}>Items: {n.taggedItems} of {n.items} tagged</a>
	</nav>
	{#if data.many && n.rfidItems < n.taggedItems}<p class="muted">{n.taggedItems - n.rfidItems === 1 ? '1 tagged item has' : `${n.taggedItems - n.rfidItems} tagged items have`} only an NFC tag. A reader can’t see that from a distance: check {n.taggedItems - n.rfidItems === 1 ? 'it' : 'them'} by eye.</p>{/if}
	{#if left.length}
		<ul class="left" class:many={left.length > 8}>
			{#each left as g, i (g.id)}
				<li id={moreId(i, data.more as More)}>
					<span class="what"><a href="/admin/{kind === 'kit' ? 'kits' : 'items'}/{g.id}">{g.name}</a> <span class="code">{g.code}</span>{#if g.where}{' '}<span class="muted">in {g.where}</span>{/if}</span>
					{#if data.may}<a class="btn quiet small" href="/admin/p/tags/add?{kind}={g.id}">Add a tag{' '}<span class="visually-hidden">to {g.name} {g.code}</span></a>{/if}
				</li>
			{/each}
		</ul>
		<ShowMore more={data.more as More} many={kind === 'kit' ? 'kits' : 'items'} />
	{:else}<EmptyState inline>{(kind === 'kit' ? n.kits : n.items) ? `Every ${kind} in service has a tag.` : `There are no ${kind === 'kit' ? 'kits' : 'items'} yet.`}</EmptyState>{/if}
</Card>

<style>
	.device { color: var(--muted); max-width: none; }
	.pick { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
	.pick [aria-current] { border-color: var(--accent-ink); font-weight: var(--weight-strong); }
	.left { list-style: none; margin: 0; padding: 0; }
	.left li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.left li:last-child { border-bottom: 0; }
	/* Two columns where there is room, read down and then across. */
	.many { columns: 25rem; column-gap: var(--space-6); }
	.many li { break-inside: avoid; }
	.many li:last-child { border-bottom: 1px solid transparent; }
	.many { clip-path: inset(-6px -6px 1px -6px); }
	.what { min-width: 0; overflow-wrap: anywhere; }
	.left .btn { flex: none; }
	.what a { display: inline-flex; align-items: center; min-height: var(--target); }
	.left li:has(.what a) { padding-block: var(--space-1); }
</style>
