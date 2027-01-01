<script lang="ts">
	// The cart: its dates, a line for each thing, and the total.
	import Photo from './Photo.svelte';
	import MoneyRow from './MoneyRow.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { described } from '$lib/text';
	import { formAnswer } from '$lib/form-answer';
	import FormName from '$lib/components/FormName.svelte';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, form }: { d: Extract<ShopData, { view: 'cart' | 'checkout' }>; form: ShopAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
</script>

{#snippet dateBox(k: 'from' | 'to', label: string)}
	{@const e = errs('dates')?.[k] ?? d.dateErrors?.[k]}
	<div class="field">
		<label for={k}>{label}</label>
		<input id={k} name={k} type="date" min={k === 'from' ? d.today : d.dateValues.from || d.today} value={val('dates', k, d.dateValues[k])} required aria-invalid={e ? 'true' : undefined} aria-describedby={described('cart-times', e && `${k}-error`)} />
		{#if e}<p class="error-text" id="{k}-error">{e}</p>{/if}
	</div>
{/snippet}

{#if d.lines.length}<p class="crumbs"><a href="{d.shop.home}{d.chosen ? `?from=${d.dateValues.from}&to=${d.dateValues.to}` : ''}">Add more gear</a></p>{/if}
<h1>Your cart</h1>
{#if d.added}<Notice tone="ok" focus>{d.added}</Notice>{/if}
{#if d.again}<Notice tone="ok" focus>{d.again}</Notice>{/if}
{#if form?.ok && form.message}<Notice tone="ok" focus>{form.message}</Notice>{/if}
{#if form && !form.ok && form.message && !form.errors}<Notice tone="error" focus>{form.message}</Notice>{/if}
{#if d.gone}<Notice tone="warn">{d.gone === 1 ? 'One thing' : `${d.gone} things`} in your cart left the shop, so {d.gone === 1 ? 'it is' : 'they are'} no longer listed.</Notice>{/if}
{#if !d.lines.length}
	<p>Your cart is empty. <a href={d.shop.home}>Choose some gear</a>.</p>
{:else}
	<ErrorSummary errors={errs('dates') ?? d.dateErrors} labels={{ from: 'Pick-up date', to: 'Return date' }} />
	<form method="POST" action="?/act" class="dates card" aria-labelledby="cart-dates-h">
		<FormName action="dates" of="dates" />
		<h2 id="cart-dates-h">Your dates</h2>
		{#if d.chosen}<p>From {d.chosen.from} to {d.chosen.to}.</p>{/if}
		<p class="hint" id="cart-times">Pick up from {d.times.pickup} on the first day and bring it back by {d.times.ret} on the last.</p>
		<div class="date-row">
			{@render dateBox('from', 'Pick-up date')}
			{@render dateBox('to', 'Return date')}
			<button class="btn quiet">Change dates</button>
		</div>
	</form>
	<h2 id="lines-h">In your cart</h2>
	<ul class="lines" aria-labelledby="lines-h">
		{#each d.lines as l (l.key)}
			{@const fid = `line-${l.key}`}
			{@const e = errs('update')?.[`qty-${l.key}`]}
			<li class="line" class:bare={!l.photo}>
				<Photo photo={l.photo} many={l.photos} />
				<div class="line-body">
					<h3><a href={l.href}>{l.name}</a></h3>
					{#if l.dayText}<p class="muted small">{l.dayText}</p>{/if}
					{#if l.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {l.name}</span></summary><ul>{#each l.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}
					{#if l.freeText}<p class="free" class:none={l.short}><span aria-hidden="true">{l.short ? '✕' : '✓'}</span> {l.freeText}{#if l.short}: lower how many, or change the dates.{/if}</p>{/if}
					{#if l.waitHref}<p class="small"><a href={l.waitHref}>Tell me when it is free<span class="visually-hidden">: {l.name}</span></a></p>{/if}
					<form method="POST" action="?/act" class="line-form">
						<FormName action="update" of="update" />
						<input type="hidden" name="target" value={l.key} />
						<div class="field qty">
							<label for="qty-{l.key}">How many{' '}<span class="visually-hidden">of {l.name}</span></label>
							<input id="qty-{l.key}" name="qty" type="number" inputmode="numeric" min="0" max="999" value={l.qty} aria-invalid={e || l.short ? 'true' : undefined} aria-describedby={e ? `qty-${l.key}-error` : undefined} />
							{#if e}<p class="error-text" id="qty-{l.key}-error">{e}</p>{/if}
						</div>
						<button class="btn quiet" id={fid} aria-label="Update {l.name}">Update</button>
						<button class="btn quiet" name="remove" value="1" aria-label="Remove {l.name}">Remove</button>
					</form>
				</div>
				{#if l.amountText}<p class="line-amount"><span class="visually-hidden">Rental for these dates:</span>{' '}{l.amountText}</p>{/if}
			</li>
		{/each}
	</ul>
	{#if d.price}
	<section class="card total" aria-label="What it costs">
		<table class="money" aria-describedby={d.waiver.pct > 0 || d.ownCert ? 'money-note' : undefined}>
			<caption>Your total for {d.price.days}</caption>
			<tbody>
				<MoneyRow label="Rental" value={d.price.rental} />
				{#if d.price.taxPct}<MoneyRow label={`Tax (${d.price.taxPct}%)`} value={d.price.tax} />{/if}
				<MoneyRow label="Total" value={d.price.total} strong />
				{#if d.depositPct}<MoneyRow label={`Deposit due when you book (${d.depositPct}%)`} value={d.price.deposit} /><MoneyRow label="Balance later" value={d.price.later} />{/if}
			</tbody>
		</table>
		{#if d.waiver.pct > 0}<p class="hint" id="money-note">At checkout, add the {d.waiver.label.toLowerCase()} ({d.waiver.pct}% of the rental{d.priceWaiver ? `, ${d.priceWaiver.waiver}` : ''}){d.ownCert ? ' or use your own certificate of insurance' : ''}.</p>{:else if d.ownCert}<p class="hint" id="money-note">At checkout, add your own certificate of insurance, or pay for any accidental damage yourself.</p>{/if}
		{#if d.canCheckout}<p><a class="btn primary" href="{d.shop.cart}/checkout">Continue to checkout</a></p>{/if}
	</section>
	{:else if d.dates && !d.pricing}
		<p>Booking online isn’t open right now. Call us to book{#if d.shop.contact}: {d.shop.contact}{/if}.</p>
	{/if}
	{#if d.canCheckout && !d.price}
		<p><a class="btn primary" href="{d.shop.cart}/checkout">Continue to checkout</a></p>
	{:else if d.dates && d.lines.some((l) => l.short)}
		<p>Change how many, or your dates, before you check out.</p>
	{:else if d.price?.unpriced}
		<p>We can’t price some of this gear online yet. Call us to book it.</p>
	{/if}
{/if}
