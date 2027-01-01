<script lang="ts">
	// Signing in: an emailed link, no password.
	import FormName from '$lib/components/FormName.svelte';
	import Field from './Field.svelte';
	import Answer from './Answer.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { view: 'signin' }>; form: PortalAnswer } = $props();
	const { errs } = formAnswer(() => form);
</script>

<h1>Sign in to your account</h1>
{#if d.note}<Notice tone="info" focus={!form}>{d.note}</Notice>{/if}
{#if form?._form === 'signin' && form.sent}
	<Notice tone="ok" focus title="Check your email">
		<p>{form.message}</p>
	</Notice>
	<p><a href="/account/signin">Use a different email address</a></p>
{:else}
	<p class="lead">See your rentals, invoices and quotes, pay what you owe and book again. There is no password: we email you a link that signs you in.</p>
	<ErrorSummary errors={errs('signin')} labels={{ email: 'Email address' }} />
	{#if form?._form === 'signin' && !form.ok}<Answer {form} of="signin" />{/if}
	{#if !d.emailReady}
		<!-- No dead end: with email off the sign-in link can't be sent, so the form isn't offered;
		     the program's own contact lines say how to reach it. -->
		<Notice tone="warn" title="Signing in isn’t possible right now">
			<p>We can’t send email at the moment, and the sign-in link comes by email. {#if d.contact?.length}To see your rentals or pay, get in touch with us:{:else}To see your rentals or pay, get in touch with us the way you booked.{/if}</p>
			{#if d.contact?.length}<p class="contact">{#each d.contact as line, i (i)}{#if i}<br />{/if}{line}{/each}</p>{:else}<p><a href="/">Go to the home page</a></p>{/if}
		</Notice>
	{:else}
	<form method="POST" action="?/act" class="card narrow" novalidate>
		<FormName action="send" of="signin" />
		<Field {form} of="signin" name="email" label="Email address" type="email" hint="The address you gave us when you booked." auto="email" required />
		<div class="trap" aria-hidden="true">
			<label for="website">Leave this empty</label>
			<input id="website" name="website" type="text" tabindex="-1" autocomplete="off" />
		</div>
		<button class="btn primary">Email me a sign-in link</button>
		<p class="hint">The link works once, for {d.linkMinutes} minutes.</p>
	</form>
	{/if}
{/if}
