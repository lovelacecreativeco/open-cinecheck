<script lang="ts">
	// An order after it is placed: how it stands, what it costs, and paying.
	import MoneyRow from './MoneyRow.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { js } from '$lib/js-on.svelte';
	import type { ShopData } from '../pages.ts';
	let { d }: { d: Extract<ShopData, { view: 'order' }> } = $props();
</script>

{#snippet pay()}{#if d.pay}
	<p><a class="btn primary pay" href={d.pay.href}>{d.pay.text}</a></p>
	<p class="muted small">You choose how to pay on the next page.{#if d.mails}{' '}We email you a receipt.{/if}</p>
{/if}{/snippet}

{#if d.state === 'requested'}
	<h1>Thanks: we have your request</h1>
	<Notice tone="info" focus>Booking number {d.number}. {d.mails ? 'We’ll confirm it soon and email you the link to pay the deposit.' : 'We’ll get in touch to confirm it.'}</Notice>
{:else if d.state === 'let_go'}
	<h1>We let booking {d.number} go</h1>
	<Notice tone="warn" focus>The deposit wasn’t paid in time, so the gear is free for others again. Nothing was charged and nothing is owed. Still need it? <a href={d.shop.home}>Place the order again</a>.</Notice>
{:else if d.state === 'paid_late'}
	<h1>Your payment came after we let booking {d.number} go</h1>
	<Notice tone="warn" focus>The gear was free for others again by then. We have your money and will get in touch to book you in again or give it back.{#if d.shop.contact}{' '}Questions: {d.shop.contact}.{/if}</Notice>
{:else if d.state === 'cancelled'}
	<h1>Booking {d.number}</h1>
	<Notice tone="warn" focus>This booking was cancelled. Nothing more is owed for it.{#if d.shop.contact}{' '}Questions: {d.shop.contact}.{/if}</Notice>
{:else}
	<h1>{d.state === 'done' ? `Booking ${d.number}` : d.pay && !d.money?.paid ? `Thanks: booking ${d.number} is held for you` : 'Thanks: your booking is confirmed'}</h1>
	<Notice tone="ok" focus>{#if d.pay && !d.money?.paid}{d.pay.text} {d.payByText ? `by ${d.payByText} to keep it. After that it’s free for somebody else.` : 'to finish.'}{:else}Booking number {d.number}.{/if}{#if d.money?.allPaid}{' '}It is paid in full.{/if}</Notice>
{/if}
<section class="card" aria-labelledby="when-h">
	<h2 id="when-h">When</h2>
	<p>Pick up: {d.pickup}<br />Bring back: {d.ret}</p>
	<h2 id="what-h">What</h2>
	<ul aria-labelledby="what-h">{#each d.items as i, k (k)}<li>{i.qty} × {i.name}{#if i.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {i.name}</span></summary><ul>{#each i.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}</li>{/each}</ul>
	<p>Insurance: {d.insurance}</p>
</section>
{#if d.money}
<section class="card total" aria-label="What it costs">
	<table class="money">
		<caption>Your total{#if d.money.number}{' '}(invoice {d.money.number}){/if}</caption>
		<tbody>
			<MoneyRow label="Rental" value={d.money.rental} />
			{#if d.money.waiver}<MoneyRow label={d.money.waiverLabel} value={d.money.waiver} />{/if}
			{#if d.money.taxed}<MoneyRow label="Tax" value={d.money.tax} />{/if}
			<MoneyRow label="Total" value={d.money.total} strong />
			{#if d.money.deposit}<MoneyRow label="Deposit due now" value={d.money.deposit} strong /><MoneyRow label="Balance later" value={d.money.later} />{/if}
			{#if d.money.paid}<MoneyRow label="Paid so far" value={d.money.paid} /><MoneyRow label="Still to pay" value={d.money.owed} />{/if}
		</tbody>
	</table>
	{@render pay()}
</section>
{:else}{@render pay()}{/if}
{#if !d.pay && d.state === 'confirmed' && !d.money?.allPaid}
	<p>{d.mails ? 'We’ll email you the link to pay.' : 'We’ll get in touch about paying.'}{#if d.contact}{' '}Questions: {d.contact}.{/if}</p>
{/if}
<div class="card keep-it">
	<label for="own-address">{d.mails ? 'Keep this page’s address: it is the only way back here without the email.' : 'Keep this page’s address: it is the only way back here.'}</label>
	<div class="keep-row"><input id="own-address" type="text" readonly value={d.address} onfocus={(e) => e.currentTarget.select()} />{#if js.on}<button type="button" class="btn quiet" onclick={() => window.print()}>Print this page</button>{/if}</div>
</div>
