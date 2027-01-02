<script lang="ts">
	// Signing by hand: print the agreement for this booking, have it signed, then record where the paper is kept.
	import { at } from '$lib/addresses';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import { siteWords, type Terms } from '$lib/terms';
	import { page } from '$app/state';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	type Booking = { id: number; borrower: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const b = $derived(data.booking as Booking | undefined);
	const answer = $derived(form as { ok?: boolean; message?: string; errors?: Record<string, string>; reason?: string } | null);
	/** This page's sentences in the place's own words (checkout, rental). */
	const say = (text: string) => siteWords(text, (page.data as { terms?: Partial<Terms> }).terms ?? {});
	const ref = $derived((data.ref as string | undefined) ?? say(`Booking #${b?.id}`));
</script>

{#if data.missing || !b}
	<PageHeader title="Sign on paper" back={{ href: '/admin/bookings', label: say('Bookings') }} />
	<EmptyState>{say('That booking doesn’t exist.')}</EmptyState>
{:else}
	<PageHeader title="Sign on paper" back={{ href: `/admin/bookings/${b.id}`, label: ref }} subtitle="{b.borrower}: print the agreement, have it signed, then record it here." />
	{#if data.state === 'signed'}
		<Notice tone="ok" title="Already signed for this gear.">Nothing more to sign. <a href="/admin/bookings/{b.id}">Back to {ref}</a>.</Notice>
	{:else if !data.live}
		<Notice tone="info">{say('This booking is closed, so there is nothing to sign.')}</Notice>
	{:else if !data.any}
		<Notice tone="warn">{say('There’s nothing on this booking yet. Add it first, then print the agreement for it.')}</Notice>
	{:else}
		{#if answer?.message && !answer.errors}<Notice tone="error" focus>{answer.message}</Notice>{/if}
		<Card title="1. Print it" headingId="print-h">
			<p>It has the gear, every part of the agreement with a line for initials, and room to sign.</p>
			<p><PaperLink class="btn primary" href="{at(data.pdf as string)}&view=1" label="Agreement to sign" /></p>
			<p class="muted">Paper code <strong class="code">{data.code}</strong>. It is printed at the top. {say('When the gear on the booking changes the code changes too, and the paper has to be printed again.')}</p>
		</Card>
		<Card title="2. Record it once it’s signed" headingId="record-h">
			<form method="POST" action="?/paper" use:enhance={busy} class="record">
				<input type="hidden" name="booking" value={b.id} />
				<input type="hidden" name="code" value={data.code as string} />
				<ErrorSummary errors={answer?.errors ?? null} labels={{ reason: 'Where the paper copy is' }} />
				<Field id="reason" label="Where the paper copy is" hint="So someone can find it later. The activity log keeps who recorded it." error={answer?.errors?.reason}>
					{#snippet control(a)}<input name="reason" maxlength="200" required value={answer?.reason ?? ''} placeholder="Blue binder, front desk" {...a} />{/snippet}
				</Field>
				<button class="btn primary" type="submit">Record it as signed on paper</button>
			</form>
		</Card>
		<p class="muted"><a href={at(data.sign as string)}>Sign on the screen instead</a></p>
	{/if}
{/if}

<style>
	.record { display: grid; gap: var(--space-4); max-width: 40rem; }
	.record .btn { justify-self: start; }
</style>
