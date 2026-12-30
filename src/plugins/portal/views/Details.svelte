<script lang="ts">
	// Name, phone, email address, records, and signing out everywhere.
	import FormName from '$lib/components/FormName.svelte';
	import Field from './Field.svelte';
	import Answer from './Answer.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { tab: 'details' }>; form: PortalAnswer } = $props();
	const { errs } = formAnswer(() => form);
</script>

{#if d.emailChanged}<Notice tone="ok" focus={!form}>Your new email address is saved. We use it from now on.</Notice>{/if}
<section aria-labelledby="det-h" class="card">
	<h2 id="det-h">Name and phone</h2>
	<ErrorSummary errors={errs('details')} labels={{ name: 'Your name', phone: 'Phone' }} />
	<Answer {form} of="details" />
	<form method="POST" action="?/act" novalidate>
		<FormName action="details" of="details" />
		<Field {form} of="details" name="name" label="Your name" type="text" auto="name" value={d.details.name} required />
		<Field {form} of="details" name="phone" label="Phone" type="tel" auto="tel" value={d.details.phone} optional />
		<button class="btn primary">Save</button>
	</form>
</section>
<section aria-labelledby="mail-h" class="card">
	<h2 id="mail-h">Email address</h2>
	<p>We use <strong>{d.details.email}</strong>. To change it, give the new one: we email a link to it, and it is used once you press the link.</p>
	<ErrorSummary errors={errs('email')} labels={{ new_email: 'New email address' }} />
	<Answer {form} of="email" />
	<form method="POST" action="?/act" novalidate>
		<FormName action="email" of="email" />
		<Field {form} of="email" name="new_email" label="New email address" type="email" auto="email" required />
		<button class="btn primary">Send a link to the new address</button>
	</form>
</section>
<section aria-labelledby="rec-h" class="card">
	<h2 id="rec-h">Your records</h2>
	<p>Download everything we keep about you and your rentals, as a file (JSON) you can open in a text editor.</p>
	<p><a class="btn quiet" href="/pub/portal/files/records/all" download>Download your records</a></p>
</section>
<section aria-labelledby="out-h" class="card">
	<h2 id="out-h">Sign out everywhere</h2>
	<p id="out-hint">Signs you out on every phone and computer, this one too. Use it if you signed in on a device that isn’t yours.</p>
	<form method="POST" action="?/act">
		<FormName action="signoutAll" of="signoutAll" />
		<button class="btn danger" aria-describedby="out-hint">Sign out everywhere</button>
	</form>
</section>
