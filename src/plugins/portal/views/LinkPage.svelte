<script lang="ts">
	// The emailed link’s own page. A button signs in: opening the page changes nothing.
	import FormName from '$lib/components/FormName.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { view: 'link' }>; form: PortalAnswer } = $props();
</script>

{#if d.state === 'ok'}
	<h1>{d.purpose === 'email' ? 'Use this email address' : 'Sign in'}</h1>
	{#if form?._form === 'use' && form.message && !form.errors && !form.ok}<Notice tone="error" focus>{form.message} <a href="/account/signin">Ask for a new link</a>.</Notice>{/if}
	<p class="lead" id="use-hint">{d.purpose === 'email' ? 'Press the button to start using this address for your account. You are signed in at the same time.' : 'Press the button to sign in. You stay signed in on this device for 30 days, or until you sign out.'}</p>
	<form method="POST" action="?/act">
		<FormName action="use" of="use" extra={{ token: d.token }} />
		<button class="btn primary" aria-describedby="use-hint">{d.purpose === 'email' ? 'Use this address' : 'Sign in'}</button>
	</form>
{:else}
	<h1>This link doesn’t work</h1>
	<Notice tone="warn" focus>{d.state === 'used' ? 'It has been used already: each link works once.' : d.state === 'expired' ? 'It has expired: each link works for 15 minutes.' : 'We can’t find it. Check you copied the whole link.'}</Notice>
	<p><a class="btn primary" href="/account/signin">Ask for a new link</a></p>
{/if}
