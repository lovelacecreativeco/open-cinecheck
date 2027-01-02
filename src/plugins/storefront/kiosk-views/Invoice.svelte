<script lang="ts">

	import FormName from '$lib/components/FormName.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Steps from './Steps.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Details from './Details.svelte';
	import type { RentData } from '../kiosk.ts';
	import type { FormAnswer } from '$lib/form-answer';
	let { d, f, act, stepAt }: { d: Extract<RentData, { view: 'invoice' | 'details' }>; f: FormAnswer | null; act: string; stepAt: (step: string) => string } = $props();
	// Gear that went while the customer typed (another screen booked it): changed right in the details form, so what
	// they typed stays.
	const shortLines = $derived(d.view === 'details' ? d.lines.filter((l) => l.short) : []);
</script>

<Steps current={d.view} />
<h1>{d.view === 'invoice' ? 'Your invoice' : 'Your details'}</h1>
<p class="when">Pick up {d.chosen.from} from {d.times.pickup}. Bring it back {d.chosen.to} by {d.times.ret}.</p>
{#if f?._form === 'update' && f.message}<Notice tone={f.ok ? 'ok' : 'error'} focus>{f.message}</Notice>{/if}
{#if d.view === 'invoice'}
	<!-- Each line: the name and day rate with the amount beside them, then how many with Change and Remove. A
	     list, so on a phone nothing squeezes into columns and no money figure wraps. -->
	<section class="card part" aria-labelledby="lines-h">
	<h2 class="lines-h" id="lines-h">Your gear</h2>
	<ul class="lines" aria-labelledby="lines-h">
		{#each d.lines as l (l.key)}
			<li class="line">
				<div class="line-top">
					<p class="line-name"><strong>{l.name}</strong>{#if l.dayText}<span class="muted small">{l.dayText}</span>{/if}</p>
					{#if l.amountText}<p class="line-amount"><span class="visually-hidden">Rental:</span>{' '}{l.amountText}</p>{/if}
				</div>
				{#if l.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {l.name}</span></summary><ul>{#each l.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}
				{#if l.short}<p class="error-text">{l.freeText}: lower how many, or change the dates.</p>{/if}
				<form method="POST" action={act} class="line-form">
					<FormName action="update" of="update" />
					<input type="hidden" name="target" value={l.key} />
					<label for="q-{l.key}">How many<span class="visually-hidden">{` of ${l.name}`}</span></label>
					<input id="q-{l.key}" name="qty" type="number" inputmode="numeric" min="0" max="999" value={l.qty} />
					<button class="btn quiet" aria-label="Change how many of {l.name}">Change</button>
					<button class="btn danger bin" name="remove" value="1" aria-label="Remove {l.name} from my list" title="Remove"><Icon name="trash" /></button>
				</form>
			</li>
		{/each}
	</ul>
	<p><a href={stepAt('gear')}>Add more gear</a></p>
	</section>
{/if}
{#if d.price && d.priceWaiver}
	<section class="card part" aria-label="What you pay">
	<table class="money compare">
		<caption>What you pay for {d.price.days}</caption>
		<thead><tr><td></td><th scope="col">With the {d.waiver.label.toLowerCase()}</th><th scope="col">With your own insurance</th></tr></thead>
		<tbody>
			<tr><th scope="row">Rental</th><td>{d.priceWaiver.rental}</td><td>{d.price.rental}</td></tr>
			{#if d.waiver.pct > 0}<tr><th scope="row">{d.waiver.label} ({d.waiver.pct}%)</th><td>{d.priceWaiver.waiver || 'None'}</td><td>None</td></tr>{/if}
			{#if d.price.taxPct}<tr><th scope="row">Tax ({d.price.taxPct}%)</th><td>{d.priceWaiver.tax}</td><td>{d.price.tax}</td></tr>{/if}
			<tr class="strong"><th scope="row">Total</th><td>{d.priceWaiver.total}</td><td>{d.price.total}</td></tr>
			{#if d.depositPct}
				<tr class="strong"><th scope="row">Deposit when you book ({d.depositPct}%)</th><td>{d.priceWaiver.deposit}</td><td>{d.price.deposit}</td></tr>
				<tr><th scope="row">Balance later</th><td>{d.priceWaiver.later}</td><td>{d.price.later}</td></tr>
			{/if}
		</tbody>
	</table>
	</section>
{:else if !d.pricing}
	<p>Booking here isn’t open right now. Ask at the counter.</p>
{/if}
{#if shortLines.length}
	<Notice tone="warn" focus title="Someone just booked some of this gear.">{#each shortLines as l (l.key)}<p>{l.free && !d.counts ? `There aren’t that many of ${l.name} free now.` : l.free ? `Only ${l.free} of ${l.name} ${l.free === 1 ? 'is' : 'are'} free now.` : `None of ${l.name} is free now.`}</p>{/each}<p>Change how many below and press Change my list. What you typed stays.</p></Notice>
{/if}
{#if !d.canCheckout && !shortLines.length}
	<Notice tone="warn">{#if d.lines.some((l) => l.short)}Some gear isn’t free for these dates: change how many, or <a href={stepAt('dates')}>your dates</a>.{:else if d.price?.unpriced}Some of this gear has no price yet. Ask at the counter to book it.{:else}Your list is empty. <a href={stepAt('gear')}>Add gear</a>.{/if}</Notice>
{:else if d.view === 'invoice'}
	<p><a class="btn primary big" href={stepAt('details')}>Next: your details</a></p>
{:else if d.view === 'details'}
	<Details {d} {f} {act} {shortLines} />
{/if}

<style>
	/* A kiosk is a touch screen: every link is a whole finger's target. */
	:global(.kiosk) a:not(.btn) { display: inline-flex; align-items: center; min-height: max(44px, var(--target)); }
	/* A kiosk is a touch screen: every link (Change dates, Add more gear, Your list) is a whole finger's target. */
	.when { font-size: var(--text-md); }
	.big { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.inside { font-size: var(--text-sm); }
	.inside ul { margin: 0 0 var(--space-2); padding-left: var(--space-5); }
	.lines-h { font-size: var(--text-lg); margin: 0; }
	/* A card no wider than its columns need. */
	.part { max-width: 46rem; }
	.lines { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.line { border-bottom: 1px solid var(--line); padding: var(--space-3) 0; }
	.line-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); }
	.line-top p { margin: 0; }
	.line-name { min-width: 0; display: flex; flex-direction: column; }
	.line-amount { font-weight: var(--weight-bold); white-space: nowrap; font-variant-numeric: tabular-nums; }
	.line .error-text { margin: var(--space-1) 0 0; }
	.money { border-collapse: collapse; margin: 0; width: 100%; }
	.money caption { text-align: left; font-weight: var(--weight-bold); font-size: var(--text-lg); padding-bottom: var(--space-2); }
	.money th, .money td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: left; font-weight: var(--weight-regular); }
	/* A money figure never breaks across lines. */
	.money td { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.money th { font-size: inherit; color: var(--text); background: transparent; white-space: normal; }
	.money thead th { font-weight: var(--weight-semibold); }
	.money .strong th, .money .strong td { font-weight: var(--weight-bold); }
	.compare thead th { text-align: right; }
	@media (max-width: 30rem) {
		.money th, .money td { padding-inline: var(--space-2); }
		.money th:first-child { padding-left: 0; }
		.money td:last-child { padding-right: 0; }
	}
	.line-form { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin-top: var(--space-2); }
	.line-form input { width: 5rem; }
	.small { font-size: var(--text-sm); }
</style>
