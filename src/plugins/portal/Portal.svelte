<script lang="ts">
	// The customer portal's pages: sign in (an emailed link), the link's own page (a button: opening it changes
	// nothing), and the account: rentals, invoices and quotes, insurance, details. Plain forms that work without
	// JavaScript; every answer to a post lands focused (an error summary linked to each field, or a notice); every
	// control has a real label; targets are 44 px; status is always said in words; the page fits 320 px.
	import './views/portal.css';
	import type { PortalAnswer, PortalData } from './index.ts';
	import Notice from '$lib/components/ui/Notice.svelte';
	import FormName from '$lib/components/FormName.svelte';
	import SignIn from './views/SignIn.svelte';
	import LinkPage from './views/LinkPage.svelte';
	import Rentals from './views/Rentals.svelte';
	import Waiting from './views/Waiting.svelte';
	import Money from './views/Money.svelte';
	import Insurance from './views/Insurance.svelte';
	import Details from './views/Details.svelte';
	let { data, form: answered }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as unknown as PortalData);
	const form = $derived((answered ?? null) as PortalAnswer);
</script>

<div class="portal">
	{#if d.view === 'signin'}<SignIn {d} {form} />
	{:else if d.view === 'link'}<LinkPage {d} {form} />
	{:else if d.view === 'account'}
		<header class="account-head">
			<p class="who">Signed in as <strong>{d.who.name}</strong></p>
			<form method="POST" action="?/act">
				<FormName action="signout" of="signout" />
				<button class="btn quiet">Sign out</button>
			</form>
		</header>
		<nav class="tabs" aria-label="Your account">
			<ul>
				{#each d.nav as n (n.href)}<li><a href={n.href} aria-current={n.current ? 'page' : undefined}>{n.label}</a></li>{/each}
			</ul>
		</nav>
		<h1 id="page-h" tabindex="-1">{d.title}</h1>
		{#if d.company}<p class="company"><span aria-hidden="true">ⓘ</span>{' '}You are a contact at {d.company}, so you also see the rentals and invoices of your colleagues there.</p>{/if}
		{#if d.hold && !(d.tab === '' && d.steps.length)}<Notice tone="warn" title={d.hold.until ? `Your account is on hold until ${d.hold.until}` : 'Your account is on hold'}>{d.hold.why ? `${d.hold.why} ` : ''}New rentals can’t be booked {d.hold.until ? 'until then' : 'until we lift it'}. What you have out now isn’t affected. To ask about it, reply to any email from us.</Notice>{/if}

		{#if d.tab === ''}<Rentals {d} {form} />
		{:else if d.tab === 'waiting'}<Waiting {d} {form} />
		{:else if d.tab === 'invoices'}<Money {d} {form} />
		{:else if d.tab === 'insurance'}<Insurance {d} {form} />
		{:else if d.tab === 'details'}<Details {d} {form} />
		{/if}
	{/if}
</div>
