<script lang="ts">
	// The command card (src/lib/scan-commands.ts): each code large enough to scan from paper, with what it does.
	import { js } from '$lib/js-on.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Command card • {data.program.name}</title></svelte:head>

<div class="screen-only page-in">
	<PageHeader title="Command card" crumbs={[{ href: '/admin/scan', label: 'Scan' }]} subtitle="Print it and keep it beside the scanner. Scanning a code does what it says, in any box that takes labels.">
		{#snippet actions()}{#if js.on}<button type="button" class="btn" onclick={() => print()}><Icon name="print" />Print</button>{/if}{/snippet}
	</PageHeader>
</div>

<ul class="commands">
	{#each data.commands as c (c.code)}
		<li>
			<svg viewBox="-4 -4 {c.qr.n + 8} {c.qr.n + 8}" role="img" aria-label="QR code: {c.label}"><rect x="-4" y="-4" width={c.qr.n + 8} height={c.qr.n + 8} fill="white" /><path d={c.qr.path} fill="black" /></svg>
			<div><h2>{c.label}</h2><p>{c.says}</p><p class="mono muted">{c.code}</p></div>
		</li>
	{/each}
</ul>

<style>
	.commands { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr)); }
	li { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: var(--space-4); align-items: center; padding: var(--space-4); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); }
	svg { width: 7.5rem; height: 7.5rem; border-radius: var(--radius); }
	h2 { margin: 0 0 var(--space-1); font-size: var(--text-lg); }
	p { margin: 0; overflow-wrap: anywhere; }
	p + p { margin-top: var(--space-1); }
	@media (max-width: 24rem) { li { grid-template-columns: minmax(0, 1fr); } }
	@media print {
		.screen-only { display: none; }
		.commands { grid-template-columns: 1fr 1fr; }
		li { break-inside: avoid; border-color: black; }
	}
</style>
