<script lang="ts">
	import { at } from '$lib/addresses';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import GearTable from '../agreement-ui/GearTable.svelte';
	import SignForm from '../agreement-ui/SignForm.svelte';
	import { whenText } from '$lib/format';
	import { isNoEnd } from '$lib/no-end';
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	type Booking = { id: number; status: string; pickup_at: string; return_at: string; borrower: string; borrower_id: number };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const b = $derived(data.booking as Booking | undefined);
	const lines = $derived((data.lines ?? []) as { name: string; qty: number }[]);
	const text = $derived(data.text as { version: number; title: string } | undefined);
	const answer = $derived(form as { ok?: boolean; message?: string; changed?: boolean; errors?: Record<string, string>; kept?: never; phone?: { url: string; until: string; svg: string; here: boolean } } | null);
	const phone = $derived(answer?.phone ?? null);
	/** The line under the title: nothing about handing back a screen on their own phone, nothing at all beside the code. */
	const said = $derived.by(() => {
		if (!b || phone || data.done || data.state === 'signed') return undefined;
		const read = `${b.borrower}, read each part and tick it, then sign at the bottom.`;
		return data.own ? read : `${read} Staff hand you this screen; hand it back when you’re done.`;
	});
	// While the code stands here, look every few seconds whether they have signed. Without JavaScript there is a link.
	$effect(() => {
		if (!phone || data.state === 'signed') return;
		const t = setInterval(() => document.visibilityState === 'visible' && Date.now() < Date.parse(phone.until) && void invalidateAll(), 4000);
		return () => clearInterval(t);
	});
</script>

{#if data.missing || !b || !text}
	<PageHeader title="Sign the checkout agreement" back={{ href: '/admin/bookings', label: 'Bookings' }} />
	<EmptyState>That booking doesn’t exist.</EmptyState>
{:else}
	<PageHeader title={text.title} back={data.locked ? undefined : { href: at(data.back as string), label: (data.ref as string | undefined) ?? `Booking #${b.id}` }} subtitle={said} />
	{#if data.done}
		<Notice tone="ok" title="Signed. Thank you." focus>{data.own ? 'You can close this page. The staff see it on their screen.' : 'Hand the screen back to staff.'}</Notice>
	{:else if data.state === 'signed' && phone}
		<Notice tone="ok" title="Signed on their phone." focus><a href={at(data.back as string)}>Back to {(data.ref as string | undefined) ?? `booking #${b.id}`}</a></Notice>
	{:else if data.state === 'signed'}
		<Notice tone="ok" title="Already signed for this gear.">{#if data.own}You can close this page.{:else if data.locked}Hand the screen back to staff.{:else}Nothing more to sign. <a href={at(data.back as string)}>Back to {(data.ref as string | undefined) ?? `booking #${b.id}`}</a>.{/if}</Notice>
	{:else if !data.live}
		<Notice tone="info">This booking is closed, so there is nothing to sign.</Notice>
	{:else if !lines.length}
		<Notice tone="warn">There’s nothing on this booking yet. Staff add it first, then you sign for it.</Notice>
	{:else if phone}
		<Card title="Sign on their own phone" headingId="phone-h">
			<div class="phone">
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- a drawing this program made on the server, of an address of its own -->
				<div class="qr" role="img" aria-label="A code to scan with a phone’s camera: it opens this agreement">{@html phone.svg}</div>
				<div>
					<p>{b.borrower} scans this with their phone’s camera, reads the agreement and signs there.</p>
					<p>It works until {whenText(phone.until)}, for this booking only.</p>
					{#if phone.here}<p class="field-error">This address only opens on this computer. Set the app’s own address (ORIGIN) so a phone can reach it.</p>{/if}
					<p class="muted address">{phone.url}</p>
					<p aria-live="polite">Waiting for them to sign.</p>
					<p class="tools"><a class="btn" data-sveltekit-reload href={at(`/p/checkout-agreement/sign?booking=${b.id}&back=${encodeURIComponent(data.back as string)}`)}>Look whether they signed, or sign here</a></p>
				</div>
			</div>
		</Card>
	{:else}
		{#if data.after}<Notice tone="ok" title="Your {data.after} is signed." focus>One more: the agreement for the gear you’re taking. Then hand the screen back.</Notice>{/if}
		{#if data.state === 'stale'}<Notice tone="warn" title="The list changed since you signed.">Sign again for the list below.</Notice>{/if}
		{#if answer?.message && !answer.errors}<Notice tone={answer.changed ? 'warn' : 'error'} focus>{answer.message}</Notice>{/if}
		<Card title="What you’re signing for" headingId="gear-h">
			{#if data.table}<GearTable table={data.table as never} label="What you’re signing for" />
			{:else}<ul class="gear">{#each lines as l, i (i)}<li><b>{l.qty} ×</b> {l.name}</li>{/each}</ul>{/if}
			<p class="muted">{isNoEnd(b.return_at) ? 'It has no return date.' : `Due back ${whenText(b.return_at)}.`}</p>
		</Card>
		{#if data.termsChanged && !answer?.message}<Notice tone="warn" focus>{data.termsChanged}</Notice>{/if}
		{#if Number(data.termsCount) > 0}<p class="muted terms-note">The last {Number(data.termsCount) === 1 ? 'part is' : `${data.termsCount} parts are`} the program’s terms. They print on your signed copy, so tick {Number(data.termsCount) === 1 ? 'it' : 'each'} too.</p>{/if}
		{#key `${data.termsPrint}|${text.version}`}
			<SignForm sections={data.sections as never} version={text.version} nameOnFile={b.borrower} form={answer?.errors ? (answer as never) : null} button="Sign for this gear" open={!!data.own}>
				{#snippet fields()}
					<input type="hidden" name="booking" value={b.id} />
					<input type="hidden" name="print" value={data.print as string} />
					<input type="hidden" name="table_print" value={data.tablePrint as string} />
					<input type="hidden" name="terms_print" value={(data.termsPrint as string) ?? ''} />
					<input type="hidden" name="back" value={data.back as string} />
				{/snippet}
			</SignForm>
		{/key}
		{#if data.phoneToo}
			<form method="POST" action="?/phone" use:enhance={busy} class="terms-note">
				<input type="hidden" name="booking" value={b.id} />
				<button class="btn quiet">Sign on their own phone</button>
				{#if data.paper}<a class="btn quiet" href={at(data.paper as string)}>Sign on paper instead</a>{/if}
			</form>
		{/if}
	{/if}
{/if}

<style>
	.gear { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.gear li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.gear li:last-child { border-bottom: 0; }
	.terms-note { margin: var(--stack-gap) 0 0; }
	form.terms-note { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.phone { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--space-4); align-items: start; }
	/* White in the dark too: a camera reads dark on light. */
	.qr { width: min(100%, 16rem); background: #fff; padding: var(--space-2); border-radius: var(--radius-sm); }
	.qr :global(svg) { display: block; width: 100%; height: auto; }
	.address { overflow-wrap: anywhere; }
</style>
