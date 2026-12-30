<script lang="ts">
	// The page behind the emailed link that confirms an order.
	import Notice from '$lib/components/ui/Notice.svelte';
	import FormName from '$lib/components/FormName.svelte';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, form }: { d: Extract<ShopData, { view: 'confirm' }>; form: ShopAnswer } = $props();
</script>

{#if d.state === 'sent'}
	<h1>Check your email</h1>
	<Notice tone="info" focus>
		<p>We have sent a link to your email address, and have not booked anything yet. Open it within {d.hours} hours and press “Confirm my booking” to book it.</p>
	</Notice>
	<p>We do this so nobody can place orders under someone else’s name.{#if d.portal}{' '}If it’s your address, you can also <a href="/account/signin">sign in to your account</a> and order from there, without this step.{/if}</p>
{:else if d.state === 'asked'}
	<h1>Thanks: we have your request</h1>
	<Notice tone="info" focus>Nothing is booked yet. We’ll check it and get in touch.</Notice>
{:else if d.state === 'ready'}
	<h1>Confirm your booking</h1>
	<section class="card summary" aria-labelledby="held-h">
		<h2 id="held-h">Your booking</h2>
		<p>Pick up {d.from} from {d.times.pickup}. Bring it back {d.to} by {d.times.ret}.</p>
		<ul>{#each d.items as i, k (k)}<li>{i.qty} × {i.name}</li>{/each}</ul>
		<p>Insurance: {d.insurance}</p>
	</section>
	{#if form?._form === 'confirm' && !form.ok && form.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	<form method="POST" action="?/act">
		<FormName action="confirm" of="confirm" />
		<input type="hidden" name="token" value={d.token} />
		<p class="hint" id="confirm-hint">We check the gear is still free, then book it and show you the total and how to pay.</p>
		<button class="btn primary" aria-describedby="confirm-hint">Confirm my booking</button>
	</form>
{:else}
	<h1>This link doesn’t work</h1>
	<Notice tone="warn" focus>{d.state === 'used' ? 'This order has been confirmed already: look for the confirmation email.' : d.state === 'expired' ? 'This link has expired, so nothing was booked.' : 'We can’t find an order for this link.'} You can <a href="{d.shop.home}">place the order again</a>{#if d.shop.contact}, or call us: {d.shop.contact}{/if}.</Notice>
{/if}
