<script lang="ts">
	// Booked: the number, what was booked, and paying by phone or at the counter.
	import MoneyRow from '../views/MoneyRow.svelte';
	import StartOver from './StartOver.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { RentData } from '../kiosk.ts';
	let { d, act, home }: { d: Extract<RentData, { view: 'done' }>; act: string; home: string } = $props();
	const o = $derived(d.order);
</script>

<h1>{o.state === 'requested' ? 'Thanks: we have your request' : 'Thanks: you’re booked'}</h1>
<Notice tone="ok" focus><p class="number">Booking number <strong>{o.number}</strong></p>{#if o.state === 'requested'}<p>Staff check it and confirm it soon.</p>{/if}</Notice>
<section class="card" aria-labelledby="when-h">
	<h2 id="when-h">When</h2>
	<p>Pick up: {o.pickup}<br />Bring back: {o.ret}</p>
	<h2 id="what-h">What</h2>
	<ul aria-labelledby="what-h">{#each o.items as i, k (k)}<li>{i.qty} × {i.name}{#if i.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {i.name}</span></summary><ul>{#each i.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}</li>{/each}</ul>
	<p>Insurance: {o.insurance}</p>
</section>
{#if o.money}
	<section class="card part" aria-label="What it costs">
	<table class="money">
		<caption>Your invoice{#if o.money.number}{' '}{o.money.number}{/if}</caption>
		<tbody>
			<MoneyRow label="Rental" value={o.money.rental} />
			{#if o.money.waiver}<MoneyRow label={o.money.waiverLabel} value={o.money.waiver} />{/if}
			{#if o.money.taxed}<MoneyRow label="Tax" value={o.money.tax} />{/if}
			<MoneyRow label="Total" value={o.money.total} strong />
			{#if o.money.deposit}<MoneyRow label="Deposit due now" value={o.money.deposit} strong /><MoneyRow label="Balance later" value={o.money.later} />{/if}
		</tbody>
	</table>
	</section>
{/if}
{#if d.payPhone}
	<section class="card pay" aria-labelledby="pay-h">
		<h2 id="pay-h">{d.payPhone.text} on your phone</h2>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- a drawing this program made on the server, of an address of its own -->
		<div class="qr" role="img" aria-label="A code to scan with your phone’s camera: it opens the page to pay">{@html d.payPhone.svg}</div>
		<p>Point your phone’s camera at the code and open the link. Or pay at the counter: tell staff booking number {o.number}.</p>
	</section>
{:else if o.state !== 'requested' && o.money && !o.money.allPaid}
	<section class="card pay" aria-labelledby="pay-h">
		<h2 id="pay-h">Pay at the counter</h2>
		<p>Tell staff your booking number, {o.number}. They take the {o.money.deposit ? 'deposit' : 'payment'} and your booking is ready.</p>
	</section>
{/if}
{#if d.emailed}<p class="muted">We emailed you the booking and the invoice.</p>{/if}
<StartOver {act} {home} done />

<style>
	/* A kiosk is a touch screen: every link (Change dates, Add more gear, Your list) is a whole finger's target. */
	.inside { font-size: var(--text-sm); }
	.inside ul { margin: 0 0 var(--space-2); padding-left: var(--space-5); }
	.part { max-width: 46rem; }
	.money { border-collapse: collapse; margin: 0; width: 100%; }
	.money caption { text-align: left; font-weight: var(--weight-bold); font-size: var(--text-lg); padding-bottom: var(--space-2); }
	/* The rows are MoneyRow's. */
	.money :global(:is(th, td)) { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: left; font-weight: var(--weight-regular); }
	/* A money figure never breaks across lines. */
	.money :global(td) { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.money :global(th) { font-size: inherit; color: var(--text); background: transparent; white-space: normal; }
	.money :global(.strong :is(th, td)) { font-weight: var(--weight-bold); }
	.number { font-size: var(--text-lg); margin: 0; }
	@media (max-width: 30rem) {
		.money :global(:is(th, td)) { padding-inline: var(--space-2); }
		.money :global(th:first-child) { padding-left: 0; }
		.money :global(td:last-child) { padding-right: 0; }
	}
	.qr { width: min(100%, 14rem); background: #fff; padding: var(--space-2); border-radius: var(--radius-sm); }
	.qr :global(svg) { display: block; width: 100%; height: auto; }
</style>
