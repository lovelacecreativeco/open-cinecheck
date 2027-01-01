<script lang="ts">
	import { whenText } from '$lib/format';
	import ScanBox from '$lib/components/ScanBox.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { lower } from '$lib/terms';
	import EarlierReturn from '$lib/components/EarlierReturn.svelte';
	let { data, form } = $props();
	const booking = $derived(lower(data.terms.booking));
	const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: data.timeZone });
</script>

<svelte:head><title>Scan • {data.program.name}</title></svelte:head>

<PageHeader title="Scan" subtitle={data.look ? 'Scan anything to open its page. Nothing is checked in.' : `Scan gear to check it in on whatever ${booking} has it, or scan anything else to open it.`} />
<Tabs variant="chips" label="What a scan does" tabs={[{ href: '/admin/scan', label: 'Check in', current: !data.look }, { href: '/admin/scan?look=1', label: 'Just look it up', current: data.look }]} />

{#if form?.notback}<Notice tone="error" focus>{form.notback.message}</Notice>{/if}
{#if data.undone && !form}<Notice tone="ok">{data.undone.model} ({data.undone.code}) is still out with {data.undone.borrower}. <a href="/admin/bookings/{data.undone.booking_id}">Open {booking} #{data.undone.booking_id}</a></Notice>{/if}
{#if !data.look}<EarlierReturn view={data.earlier} part="on" to="/admin/scan" done={data.recent.filter((r) => r.came && r.came === data.earlier?.on?.at).length} />{/if}
<div class="scan-grid">
	<section class="card main" aria-labelledby="scan-h">
		<h2 id="scan-h" class="sr-only">Scan</h2>
		{#key data.look}<ScanBox action={data.look ? '?/scan&look=1' : `?/scan${data.earlier?.on?.query ?? ''}`} id="code" label={data.look ? 'Scan a label to see what it is' : 'Scan a label'} hint="Or type a code, or a {booking} number like #12, and press Enter." button={data.look ? 'Look it up' : 'Scan'} result={form?.result} />{/key}
		{#if form?.bookingId}<p class="open-link"><a href="/admin/bookings/{form.bookingId}">Open {booking} <span class="mono">#{form.bookingId}</span></a></p>{/if}
		{#if !data.look}<EarlierReturn view={data.earlier} part="form" to="/admin/scan" />{/if}
		<p class="open-link"><a href="/admin/scan/commands">Command card: codes that do something when you scan them</a></p>
	</section>

	<section class="card" aria-labelledby="recent-h">
		<h2 id="recent-h">Checked in here today</h2>
		{#if data.recent.length}
			<ol class="recent">
				{#each data.recent as r (r.id)}
					<li>
						<span class="when mono">{time(r.at)}</span>
						<span class="what"><strong>{r.model}</strong> <span class="mono">{r.code}</span></span>
						<span class="from">from {r.borrower}<span class="rest"><a href="/admin/bookings/{r.booking_id}">#{r.booking_id}</a> • {r.still_out === 0 ? 'all back' : `${r.still_out} still out`}</span>{#if r.came}<br />Typed in {time(r.at)}, counts as back {whenText(r.came)}{/if}</span>
						{#if !r.moved_on && form?.notback?.id !== r.id}<form method="POST" action="?/notback" class="oops"><input type="hidden" name="assignment" value={r.id} /><button class="btn quiet small">Not back? Undo{' '}<span class="visually-hidden">{r.model} {r.code}</span></button></form>{/if}
					</li>
				{/each}
			</ol>
		{:else}
			<EmptyState plain title="Nothing scanned in yet">What you check in here shows up in this list, newest first, for the next 12 hours.</EmptyState>
		{/if}
	</section>
</div>

<style>
	.scan-grid { display: grid; gap: 0 var(--stack-gap); }
	@media (min-width: 64rem) { .scan-grid { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); align-items: start; } }
	/* The number and what is left stay on one line, so no dot hangs at the end of one. */
	.rest { display: inline-block; margin-left: var(--space-2); white-space: nowrap; }
	.recent { list-style: none; margin: 0; padding: 0; }
	.recent li { display: grid; grid-template-columns: auto 1fr; column-gap: var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--line); }
	.recent li:first-child { border-top: 0; }
	.when { color: var(--muted); font-size: var(--text-sm); grid-row: span 2; padding-top: 0.125rem; }
	.from { color: var(--muted); font-size: var(--text-sm); }
	.oops { grid-column: 2; margin-top: var(--space-1); }
	.open-link { margin: var(--space-3) 0 0; }
</style>
